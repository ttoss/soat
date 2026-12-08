import type { Tool } from 'ai';
import { jsonSchema } from 'ai';
import createDebug from 'debug';

import {
  computeToolCallDedupKey,
  DEFAULT_TOOL_APPROVAL_EXPIRES_IN_SECONDS,
  injectApprovalJustificationSchema,
  inlineProposalToolId,
  resolvedActionName,
  stripApprovalJustification,
} from './agentToolApproval';
import {
  type ApprovalResolverKinds,
  declaredResolverKinds,
  intersectResolverKinds,
} from './approvalResolverKinds';
import { emitApproval } from './approvals';
import { emitGuardrailTripwireEvent } from './exceptionAutoFile';
import {
  type GenerationProvenance,
  persistGenerationProvenance,
} from './generationProvenance';
import type { CollectedGuardrail } from './guardrailCollection';
import { collectApplicableGuardrails } from './guardrailCollection';
import {
  buildContextSnapshot,
  buildGuardrailRuntimeContext,
  type GuardrailCallIdentity,
  type NaturaliEngineRunContext,
  proposedCall,
  referencedRuntimePaths,
  resolveEffectiveContext,
  runtimeForGuardrail,
} from './guardrailContext';
import {
  type ComposedGuardrailDecision,
  evaluateGuardrail,
  type GuardrailDecision,
  type GuardrailEvaluationResult,
  strictestDecision,
} from './guardrailEvaluation';
import {
  buildEvaluationRecord,
  enactAuditedGuardrailDecision,
  type GuardrailEvaluationRecord,
} from './guardrailEvaluationRecord';
import { isPlainObject } from './plainObject';
import { markedToolResult } from './toolCallOutcome';
import { toolCallRunsAs } from './toolCallRunsAs';
import { gatePresetsOf, mergePresetParameters } from './toolPresetParameters';
import type { WorkAuthority } from './workAuthority';

const log = createDebug('naturali-engine:guardrails');

const toIso = (value: unknown): string => {
  return value instanceof Date ? value.toISOString() : String(value);
};

/**
 * The per-generation context the guardrail interceptor needs, built at the
 * generation entry point (where agent / generation / project / session and the
 * caller's `guardrail_context` are all known). `baseGuardrails` are the project-
 * and agent-scope guardrails, collected once; the tool-scope ones are collected
 * per tool in the gate. Threaded into the resolver alongside the M1 approval
 * context, never assembled inside the resolver.
 */
export type ResolverGuardrailContext = {
  // Null on the orchestration tool-node path: a tool node has no agent or
  // generation in scope (it is gated at project + tool scope only). The agent
  // path always sets both.
  agentId: string | null;
  generationId: string | null;
  projectId: number;
  projectPublicId: string;
  sessionId?: string | null;
  authority: WorkAuthority | null;
  callerContext: Record<string, unknown>;
  orchestrationRunId?: string | null;
  run?: NaturaliEngineRunContext | null;
  baseGuardrails: CollectedGuardrail[];
  /**
   * The turn's tally, which `runtime.generations.*` reads; `null` outside a
   * generation, where those keys are unresolvable.
   */
  provenance: GenerationProvenance | null;
};

/**
 * Builds the resolver guardrail context. Collects the project- and agent-scope
 * guardrails once. Always returns a context (never `undefined`): tool-scope
 * guardrails are discovered per tool, so the gate can't be skipped up front —
 * but the per-tool gate is a cheap passthrough when nothing applies.
 */
export const buildResolverGuardrailContext = async (args: {
  agentId: string;
  generationId: string;
  projectId: number;
  projectPublicId: string;
  projectGuardrailIds?: string[] | null;
  agentGuardrailIds?: string[] | null;
  sessionId?: string | null;
  authority: WorkAuthority | null;
  guardrailContext?: Record<string, unknown> | null;
  orchestrationRunId?: string | null;
  run?: NaturaliEngineRunContext | null;
  provenance: GenerationProvenance;
}): Promise<ResolverGuardrailContext> => {
  const baseGuardrails = await collectApplicableGuardrails({
    projectId: args.projectId,
    projectGuardrailIds: args.projectGuardrailIds,
    agentGuardrailIds: args.agentGuardrailIds,
  });

  return {
    agentId: args.agentId,
    generationId: args.generationId,
    projectId: args.projectId,
    projectPublicId: args.projectPublicId,
    sessionId: args.sessionId ?? null,
    authority: args.authority,
    callerContext: isPlainObject(args.guardrailContext)
      ? args.guardrailContext
      : {},
    orchestrationRunId: args.orchestrationRunId ?? null,
    run: args.run ?? null,
    baseGuardrails,
    provenance: args.provenance,
  };
};

// Whether any applying guardrail can route to approval, which is what triggers
// injecting the model-visible justification fields.
const canRouteToApproval = (guardrails: CollectedGuardrail[]): boolean => {
  return guardrails.some((guardrail) => {
    const { document } = guardrail;
    if (typeof document.class !== 'string') return true; // expression → unknown
    if (document.class === 'C') return true;
    if (document.class === 'B' && document.escalate === true) return true;
    return false;
  });
};

export type EvaluatedGuardrail = {
  result: GuardrailEvaluationResult;
  record: GuardrailEvaluationRecord;
};

/**
 * Evaluates every applying guardrail against one call, each with its own
 * effective `context.*` (caller context combined with its context tool per
 * `context_mode`) over shared `args.*` and `runtime.*`. Returns the composed
 * (strictest) decision plus per-guardrail records for the audit trail.
 */
const evaluateAll = async (args: {
  guardrails: CollectedGuardrail[];
  effectiveArgs: Record<string, unknown>;
  identity: GuardrailCallIdentity;
  context: ResolverGuardrailContext;
}): Promise<{
  composed: ComposedGuardrailDecision;
  evaluated: EvaluatedGuardrail[];
}> => {
  const now = new Date();
  const sharedRuntime = await buildGuardrailRuntimeContext({
    identity: args.identity,
    referencedRuntimePaths: referencedRuntimePaths(args.guardrails),
    now,
  });

  const call = proposedCall({
    identity: args.identity,
    effectiveArgs: args.effectiveArgs,
  });

  const evaluated: EvaluatedGuardrail[] = [];
  for (const guardrail of args.guardrails) {
    const { context: effectiveContext, source } = await resolveEffectiveContext(
      {
        guardrail,
        callerContext: args.context.callerContext,
        call,
        projectId: args.context.projectId,
        authority: args.context.authority,
      }
    );
    const evaluationContext = {
      args: args.effectiveArgs,
      context: effectiveContext,
      runtime: await runtimeForGuardrail({
        shared: sharedRuntime,
        guardrail,
        identity: args.identity,
        now,
      }),
    };
    const result = evaluateGuardrail({ guardrail, context: evaluationContext });
    const record = buildEvaluationRecord({
      result,
      contextSource: source,
      contextSnapshot: buildContextSnapshot({ guardrail, evaluationContext }),
      toolName: args.identity.toolName,
      action: args.identity.action,
      agentId: args.context.agentId,
      orchestrationRunId: args.context.orchestrationRunId,
      generationId: args.context.generationId,
    });
    evaluated.push({ result, record });
  }

  const decision = evaluated.reduce<GuardrailDecision>((acc, entry) => {
    return strictestDecision(acc, entry.result.decision);
  }, 'execute');

  return {
    composed: {
      decision,
      evaluations: evaluated.map((entry) => {
        return entry.result;
      }),
    },
    evaluated,
  };
};

// The guardrail whose decision matched the composed (strictest) outcome — its
// version stamps the approval item / provenance. First match wins, matching the
// left-to-right (project → agent → tool) collection order.
export const governingResult = (
  evaluated: EvaluatedGuardrail[],
  decision: GuardrailDecision
): GuardrailEvaluationResult | undefined => {
  return evaluated.find((entry) => {
    return entry.result.decision === decision;
  })?.result;
};

/** `${guardrailId}@${version}` of the guardrail that produced the composed
 * decision, or null. Stamps tripwire-exception provenance for both paths. */
export const governingGuardrailVersion = (args: {
  evaluated: EvaluatedGuardrail[];
  decision: GuardrailDecision;
}): string | null => {
  const governing = governingResult(args.evaluated, args.decision);
  return governing ? `${governing.guardrailId}@${governing.version}` : null;
};

/**
 * Wraps one resolved tool's `execute` with the guardrail interceptor. At call
 * time it composes every applying guardrail's decision over the live context and
 * enacts the strictest: `execute` runs the tool; `blocked` (class D) returns a
 * refusal; `route_to_approval` (class C, or an escalating class-B guard failure)
 * files an approval item and returns `pending_approval` (M1 return-pending);
 * `tripwire` (a class-B guard failure) aborts. Every evaluation is written to
 * the audit trail fire-and-forget, never blocking dispatch.
 */
// Justification the model may attach to a proposed call, split off the executed
// arguments and frozen onto the approval item.
export type Justification = {
  reasoning: string | null;
  evidence: object | null;
  predictedImpact: string | null;
};

/**
 * The route_to_approval branch: files the item (M1 return-pending / dedup),
 * writes the audit records linked to it, and returns the `pending_approval` tool
 * result. Split out so the wrapped execute stays within its complexity budget.
 */
// From the governing guardrail's `expires_in`, or the platform default. The
// governing one is whose decision matched the composed `route_to_approval`.
export const governingApprovalExpiresIn = (args: {
  guardrails: CollectedGuardrail[];
  evaluated: EvaluatedGuardrail[];
  decision: GuardrailDecision;
}): number => {
  if (args.decision !== 'route_to_approval') {
    return DEFAULT_TOOL_APPROVAL_EXPIRES_IN_SECONDS;
  }
  const governing = governingResult(args.evaluated, 'route_to_approval');
  const guardrail = args.guardrails.find((collected) => {
    return collected.guardrailId === governing?.guardrailId;
  });
  const expiresIn = guardrail?.document.expires_in;
  return typeof expiresIn === 'number'
    ? expiresIn
    : DEFAULT_TOOL_APPROVAL_EXPIRES_IN_SECONDS;
};

/**
 * The kinds every guardrail routing the call to approval admits as resolver;
 * an empty list when they share none.
 */
const routedResolverKinds = (args: {
  guardrails: CollectedGuardrail[];
  evaluated: EvaluatedGuardrail[];
}): ApprovalResolverKinds => {
  return intersectResolverKinds(
    args.evaluated
      .filter((entry) => {
        return entry.result.decision === 'route_to_approval';
      })
      .map((entry) => {
        const guardrail = args.guardrails.find((collected) => {
          return collected.guardrailId === entry.result.guardrailId;
        });
        return declaredResolverKinds(guardrail?.document.resolver_kinds);
      })
  );
};

const routeToApproval = async (args: {
  gate: {
    toolId: string | null;
    toolName: string;
    action: string;
    context: ResolverGuardrailContext;
  };
  effectiveArgs: Record<string, unknown>;
  justification: Justification;
  expiresInSeconds: number;
  resolverKinds: ApprovalResolverKinds;
  evaluated: EvaluatedGuardrail[];
  records: GuardrailEvaluationRecord[];
}): Promise<Record<string, unknown>> => {
  const { gate } = args;
  // Stored before the item exists: the continuation it resumes into inherits
  // what this turn had read, and the turn may still be running then.
  if (gate.context.generationId && gate.context.provenance) {
    await persistGenerationProvenance({
      generationId: gate.context.generationId,
      provenance: gate.context.provenance,
    });
  }
  const governing = governingResult(args.evaluated, 'route_to_approval');
  const proposalToolId =
    gate.toolId ?? inlineProposalToolId({ toolName: gate.toolName });
  const emit = async () => {
    return emitApproval({
      projectId: gate.context.projectId,
      origin: 'tool_call',
      proposedAction: {
        toolId: proposalToolId,
        action: gate.action,
        arguments: args.effectiveArgs,
      },
      reasoning: args.justification.reasoning,
      evidence: args.justification.evidence,
      predictedImpact: args.justification.predictedImpact,
      expiresInSeconds: args.expiresInSeconds,
      resolverKinds: args.resolverKinds,
      dedupKey: computeToolCallDedupKey({
        projectId: gate.context.projectId,
        // Non-null on the agent path (the only caller of routeToApproval); the
        // coercion keeps the dedup key identical for real agent calls.
        agentId: gate.context.agentId ?? '',
        toolId: proposalToolId,
        action: gate.action,
        arguments: args.effectiveArgs,
        runsAs: await toolCallRunsAs(gate.context.generationId),
      }),
      generationId: gate.context.generationId,
      agentId: gate.context.agentId,
      sessionId: gate.context.sessionId ?? null,
      policyVersion: governing
        ? `${governing.guardrailId}@${governing.version}`
        : null,
    });
  };
  const item = await enactAuditedGuardrailDecision({
    projectId: gate.context.projectId,
    toolId: gate.toolId,
    records: args.records,
    enact: emit,
    approvalIdOf: (filed) => {
      return filed.id;
    },
  });

  return {
    status: 'pending_approval',
    approval_id: item.id,
    expires_at: toIso(item.expires_at),
  };
};

const BLOCK_RESULTS: Record<'blocked' | 'tripwire', Record<string, string>> = {
  blocked: { status: 'blocked', reason: 'Blocked by a guardrail (class D).' },
  tripwire: {
    status: 'tripwire',
    reason:
      'A guardrail tripwire fired: a class-B guard failed and the action was aborted.',
  },
};

/**
 * The outcome of composing every applying guardrail over one proposed call and
 * enacting the strictest decision. `cleanArgs` is the model args with the
 * approval-justification fields stripped — what actually executes (or is
 * released to a client). `result` is the tool result to surface for a
 * non-`execute` decision (`route_to_approval` → `pending_approval`; `blocked` /
 * `tripwire` → the refusal object); it is absent when `decision === 'execute'`.
 */
export type GuardrailGateOutcome = {
  decision: GuardrailDecision;
  cleanArgs: Record<string, unknown>;
  result?: Record<string, unknown>;
};

/**
 * The composed outcome of evaluating every applying guardrail over one proposed
 * call, WITHOUT enacting any side effect. This is the pure classify half of the
 * classify → route core: the strictest `decision`, the stripped `cleanArgs`,
 * the `effectiveArgs` that would execute (presets + clean), the split-off
 * `justification`, and the per-guardrail audit records (not yet persisted).
 * `evaluateAndRoute` (agent path) and the orchestration tool-node gate both
 * start here, then diverge on how they enact a non-`execute` decision (emit an
 * inline approval vs. park the run).
 */
export type GuardrailClassification = {
  decision: GuardrailDecision;
  cleanArgs: Record<string, unknown>;
  effectiveArgs: Record<string, unknown>;
  justification: Justification;
  // The approval window (seconds) to use if this routes to approval: the
  // governing guardrail's `expires_in`, or the platform default. Always a valid
  // number so callers need no fallback of their own.
  approvalExpiresInSeconds: number;
  // Who may resolve the approval if this routes to one; null admits every kind.
  approvalResolverKinds: ApprovalResolverKinds;
  evaluated: EvaluatedGuardrail[];
  records: GuardrailEvaluationRecord[];
};

/**
 * The pure classify step: strip the justification, compose every applying
 * guardrail's decision over the live context, and return the strictest decision
 * plus everything a caller needs to enact it. No side effects — the caller
 * decides whether/how to persist audit records and route a non-`execute`
 * decision.
 */
export const classifyGuardrailCall = async (args: {
  modelArgs: unknown;
  guardrails: CollectedGuardrail[];
  toolId: string | null;
  toolName: string;
  action: string;
  presetParameters?: Record<string, unknown> | null;
  context: ResolverGuardrailContext;
}): Promise<GuardrailClassification> => {
  const modelArgs = isPlainObject(args.modelArgs) ? args.modelArgs : {};
  const { cleanArgs, reasoning, evidence, predictedImpact } =
    stripApprovalJustification(modelArgs);
  // The arguments the call will actually carry — presets pinned over the
  // model's, exactly as dispatch merges them. A guard that classified the
  // model's discarded value would be gating a call that never happens.
  const effectiveArgs = mergePresetParameters({
    presetParameters: args.presetParameters,
    input: cleanArgs,
  });

  const identity: GuardrailCallIdentity = {
    projectId: args.context.projectId,
    projectPublicId: args.context.projectPublicId,
    agentId: args.context.agentId,
    toolId: args.toolId,
    toolName: args.toolName,
    action: args.action,
    orchestrationRunId: args.context.orchestrationRunId,
    run: args.context.run,
    generation: args.context.provenance?.step() ?? null,
  };

  const { composed, evaluated } = await evaluateAll({
    guardrails: args.guardrails,
    effectiveArgs,
    identity,
    context: args.context,
  });
  const approvalResolverKinds =
    composed.decision === 'route_to_approval'
      ? routedResolverKinds({ guardrails: args.guardrails, evaluated })
      : null;
  // An approval no principal kind may resolve is never filed.
  const decision =
    approvalResolverKinds?.length === 0 ? 'blocked' : composed.decision;
  log(
    'guardrail gate: action=%s decision=%s guardrails=%d',
    args.action,
    decision,
    args.guardrails.length
  );
  const records = evaluated.map((entry) => {
    return entry.record;
  });

  return {
    decision,
    cleanArgs,
    effectiveArgs,
    justification: { reasoning, evidence, predictedImpact },
    approvalExpiresInSeconds: governingApprovalExpiresIn({
      guardrails: args.guardrails,
      evaluated,
      decision,
    }),
    approvalResolverKinds,
    evaluated,
    records,
  };
};

/**
 * The shared classify → route core: strip the justification, compose every
 * applying guardrail's decision over the live context, and enact the strictest.
 * Both the server-side `execute` wrapper ({@link buildGuardedExecute}) and the
 * client-tool gate ({@link buildClientToolGate}) run through this — the only
 * difference is what they do with an `execute` decision (run the tool vs. release
 * the call to the client). Every evaluation is written to the audit trail
 * fire-and-forget, never blocking dispatch.
 */
export const evaluateAndRoute = async (args: {
  modelArgs: unknown;
  guardrails: CollectedGuardrail[];
  toolId: string | null;
  toolName: string;
  action: string;
  presetParameters?: Record<string, unknown> | null;
  context: ResolverGuardrailContext;
}): Promise<GuardrailGateOutcome> => {
  const {
    decision,
    cleanArgs,
    effectiveArgs,
    justification,
    approvalExpiresInSeconds,
    approvalResolverKinds,
    evaluated,
    records,
  } = await classifyGuardrailCall(args);

  if (decision === 'route_to_approval') {
    const result = await routeToApproval({
      gate: {
        toolId: args.toolId,
        toolName: args.toolName,
        action: args.action,
        context: args.context,
      },
      effectiveArgs,
      justification,
      expiresInSeconds: approvalExpiresInSeconds,
      resolverKinds: approvalResolverKinds,
      evaluated,
      records,
    });
    return { decision, cleanArgs, result };
  }

  return enactAuditedGuardrailDecision({
    projectId: args.context.projectId,
    toolId: args.toolId,
    records,
    enact: () => {
      if (decision === 'execute') {
        return { decision, cleanArgs };
      }
      const tripped =
        decision === 'tripwire'
          ? governingResult(evaluated, decision)
          : undefined;
      if (tripped) {
        void emitGuardrailTripwireEvent({
          projectId: args.context.projectId,
          projectPublicId: args.context.projectPublicId,
          guardrail: tripped,
          toolId: args.toolId,
          toolName: args.toolName,
          action: args.action,
          orchestrationRunId: args.context.orchestrationRunId,
          agentId: args.context.agentId,
          generationId: args.context.generationId,
        });
      }
      return { decision, cleanArgs, result: BLOCK_RESULTS[decision] };
    },
  });
};

const buildGuardedExecute = (args: {
  originalExecute: NonNullable<Tool['execute']>;
  guardrails: CollectedGuardrail[];
  toolId: string | null;
  toolName: string;
  action: string;
  presetParameters?: Record<string, unknown> | null;
  context: ResolverGuardrailContext;
}): NonNullable<Tool['execute']> => {
  return async (...executeArgs) => {
    const outcome = await evaluateAndRoute({
      modelArgs: executeArgs[0],
      guardrails: args.guardrails,
      toolId: args.toolId,
      toolName: args.toolName,
      action: args.action,
      presetParameters: args.presetParameters,
      context: args.context,
    });

    if (outcome.decision === 'execute') {
      const [, ...rest] = executeArgs;
      return args.originalExecute(outcome.cleanArgs, ...rest);
    }
    // `result` is always set for non-`execute` decisions.
    return markedToolResult({
      result: outcome.result ?? BLOCK_RESULTS.blocked,
      status:
        outcome.decision === 'route_to_approval'
          ? 'pending_approval'
          : outcome.decision,
    });
  };
};

/**
 * The gate a client tool carries to the `requires_action` handoff. Client tools
 * have no server-side `execute`, so they can't be gated by wrapping one; instead
 * the resolver attaches this closure under {@link CLIENT_TOOL_GATE}, and the
 * handoff runs it over each proposed call to decide whether the call is released
 * to the client (`execute`) or held back with a synthesized tool result
 * (`route_to_approval` / `blocked` / `tripwire`). See
 * [guardrails.md — Client Tools].
 */
export type ClientToolGate = (call: {
  input: unknown;
}) => Promise<GuardrailGateOutcome>;

/** Symbol key under which a resolved client tool carries its guardrail gate. */
export const CLIENT_TOOL_GATE: unique symbol = Symbol(
  'naturali-engine.clientToolGate'
);

export type GatedClientTool = Tool & { [CLIENT_TOOL_GATE]?: ClientToolGate };

const buildClientToolGate = (args: {
  guardrails: CollectedGuardrail[];
  toolId: string | null;
  toolName: string;
  action: string;
  presetParameters?: Record<string, unknown> | null;
  context: ResolverGuardrailContext;
}): ClientToolGate => {
  return (call) => {
    return evaluateAndRoute({
      modelArgs: call.input,
      guardrails: args.guardrails,
      toolId: args.toolId,
      toolName: args.toolName,
      action: args.action,
      presetParameters: args.presetParameters,
      context: args.context,
    });
  };
};

/** A binding's own tool-scope guardrails; the project/agent base is the gate's. */
export const collectToolScopedGuardrails = async (args: {
  projectId: number;
  toolGuardrailIds: string[] | null;
}): Promise<CollectedGuardrail[]> => {
  return args.toolGuardrailIds?.length
    ? collectApplicableGuardrails({
        projectId: args.projectId,
        toolGuardrailIds: args.toolGuardrailIds,
      })
    : [];
};

/**
 * Applies the guardrail interceptor to every resolved tool produced by one
 * binding (one for most types; many for `mcp` / `builtin`). A tool is gated only
 * when at least one guardrail applies to it (project/agent base ∪ its own tool
 * scope) — otherwise it passes through untouched, so guardrail interception is
 * zero-overhead for tools nothing gates. Server tools are gated by wrapping
 * their `execute`; client tools (no `execute`) instead carry a
 * {@link CLIENT_TOOL_GATE} closure the `requires_action` handoff runs — they
 * stay execute-less, so they remain client tools downstream.
 */
export const gateResolvedToolsWithGuardrails = (args: {
  tools: Record<string, Tool>;
  toolId: string | null;
  toolType: string;
  toolName: string;
  guardrails: CollectedGuardrail[];
  presetParameters?: Record<string, unknown> | null;
  rawParameters?: Record<string, unknown>;
  context: ResolverGuardrailContext;
}): Record<string, Tool> => {
  const applicable = args.guardrails;
  if (applicable.length === 0) return args.tools;

  // The schema the justification fields are injected into, when this gate can
  // file an approval and the tool owns a local schema to carry them.
  const injectable = canRouteToApproval(applicable)
    ? args.rawParameters
    : undefined;
  const gated: Record<string, Tool> = {};

  for (const [key, resolvedTool] of Object.entries(args.tools)) {
    const action = resolvedActionName({
      type: args.toolType,
      toolName: args.toolName,
      key,
    });
    const presetParameters = gatePresetsOf({
      tool: resolvedTool,
      bindingPresets: args.presetParameters,
    });
    // The (optionally justification-injected) base tool, shared by both the
    // server-execute and client-handoff paths.
    const base: Tool = injectable
      ? {
          ...resolvedTool,
          inputSchema: jsonSchema(
            injectApprovalJustificationSchema(injectable)
          ),
        }
      : resolvedTool;

    // Client tool (no server-side `execute`): it can't be gated by wrapping
    // `execute`, so attach the gate the requires_action handoff runs instead.
    // The tool still has no `execute`, so it stays a client tool downstream.
    if (!resolvedTool.execute) {
      const clientTool: GatedClientTool = {
        ...base,
        [CLIENT_TOOL_GATE]: buildClientToolGate({
          guardrails: applicable,
          toolId: args.toolId,
          toolName: args.toolName,
          action,
          presetParameters,
          context: args.context,
        }),
      };
      gated[key] = clientTool;
      continue;
    }

    gated[key] = {
      ...base,
      execute: buildGuardedExecute({
        originalExecute: resolvedTool.execute,
        guardrails: applicable,
        toolId: args.toolId,
        toolName: args.toolName,
        action,
        presetParameters,
        context: args.context,
      }),
    };
  }

  return gated;
};
