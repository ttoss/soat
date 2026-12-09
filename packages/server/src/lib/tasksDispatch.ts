import { db } from '../db';
import { DomainError, notFound } from '../errors';
import { createGeneration } from './agentGeneration';
import type { GenerationResult } from './agentGenerationTypes';
import { toolCallTimeoutMs } from './externalToolCall';
import type { GenerationInputMessage } from './generationInputMessages';
import { startOrchestrationRun } from './orchestrationEngine';
import { executeToolNode } from './orchestrationNodeExecutors';
import { mapRunWithIncludes } from './orchestrationRunHelpers';
import type { MappedOrchestrationRun } from './orchestrations';
import { forWork, type WorkAuthority } from './workAuthority';
import type { WorkflowDispatch } from './workflowsValidation';

// Unlike a failed generation, a failed/cancelled/expired run resolves normally
// with its partial state, so `runDispatch` must check these explicitly or a
// failed dispatch looks identical to a successful one. Exported so the
// reconciler classifies by this exact set — a second copy could drift and route
// `on_complete` where a live dispatch routed `on_failure`.
export const NON_SUCCESS_TERMINAL_STATUSES: ReadonlySet<
  MappedOrchestrationRun['status']
> = new Set(['failed', 'cancelled', 'expired']);

/**
 * The statuses a task-dispatched run is settled in: the only ones its task
 * routes on. Any other status, `awaiting_input` included, is a run still
 * owed an outcome, so a status added later waits rather than routes. Shared
 * with the reconciler, so a recovered outcome and a live one agree.
 */
export const RUN_SETTLED_STATUSES: ReadonlySet<
  MappedOrchestrationRun['status']
> = new Set(['completed', ...NON_SUCCESS_TERMINAL_STATUSES]);

// A run parked on outside input (an approval, a `human` node, a receiving
// webhook) can wait for days; the in-process awaiter stops there and the
// reconciler routes the task once the run settles.
const RUN_PARKED_STATUSES: ReadonlySet<MappedOrchestrationRun['status']> =
  new Set(['awaiting_input']);

const sleep = (ms: number): Promise<void> => {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
};

const pollIntervalMs = (): number => {
  const envMs = Number(process.env.ORCHESTRATION_DISPATCH_POLL_INTERVAL_MS);
  return Number.isFinite(envMs) && envMs > 0 ? envMs : 250;
};

/**
 * Awaits a task-dispatched orchestration run until it settles or parks on
 * outside input, without ever blocking in-process for the wait itself. The run
 * is started in durable, scheduler-driven mode (`startOrchestrationRun` without
 * `wait`), so a `poll`/`delay` node's wait is offloaded to
 * `orchestrationScheduler.ts` (`persistScheduledWait` → `sleeping` → the
 * scheduler wakes it); this loop only checks whether that durable machinery has
 * reached a resting point yet, never holding a `setTimeout` open for the wait's
 * duration.
 */
const waitForOrchestrationRunRest = async (args: {
  orchestrationRunId: string;
}): Promise<MappedOrchestrationRun> => {
  for (;;) {
    const row = await db.OrchestrationRun.findOne({
      where: { publicId: args.orchestrationRunId },
      attributes: ['id', 'status'],
    });
    if (!row) {
      throw notFound({
        noun: 'Run',
        id: args.orchestrationRunId,
        code: 'ORCHESTRATION_RUN_NOT_FOUND',
      });
    }
    const status = row.status as MappedOrchestrationRun['status'];
    if (RUN_SETTLED_STATUSES.has(status) || RUN_PARKED_STATUSES.has(status)) {
      return mapRunWithIncludes(row.id as number);
    }
    await sleep(pollIntervalMs());
  }
};

export type DispatchResult = {
  result: unknown;
  generationId: string | null;
  orchestrationRunId: string | null;
  /**
   * Set only by a `tool` dispatch, which produces neither a generation nor a
   * run. It is that kind's provenance: every automation move must record a
   * machine-readable cause, and for a tool call the tool is it.
   */
  toolId: string | null;
};

/**
 * What a dispatch came to: a settled result to route now, or an orchestration
 * run parked on outside input, whose task the reconciler routes once the run
 * settles (`tasksReconciliation.ts`).
 */
export type DispatchOutcome =
  | { kind: 'settled'; dispatched: DispatchResult }
  | { kind: 'handed_off'; orchestrationRunId: string };

type DispatchStarted = (ids: {
  generationId: string | null;
  orchestrationRunId: string | null;
}) => Promise<void> | void;

/**
 * Shapes a dispatch `input_mapping` result into agent messages: an explicit
 * `messages` array is passed through, a `prompt` string becomes a single user
 * message, and any other non-empty object is JSON-encoded as one user message.
 */
const buildAgentMessages = (
  inputs: Record<string, unknown>
): GenerationInputMessage[] => {
  if (Array.isArray(inputs.messages)) {
    return inputs.messages as GenerationInputMessage[];
  }
  if (typeof inputs.prompt === 'string' && inputs.prompt.length > 0) {
    return [{ role: 'user', content: inputs.prompt }];
  }
  return [{ role: 'user', content: JSON.stringify(inputs) }];
};

/**
 * Runs an `agent` dispatch and exposes the generation's output.
 *
 * An agent dispatch is as request-less as an orchestration one: nothing awaits
 * it, so it runs under the task's stored authority, driving the task. A task
 * holding none runs no tool.
 */
export const runAgentDispatch = async (args: {
  agentId: string;
  projectId: number;
  taskPublicId: string;
  inputs: Record<string, unknown>;
  authority: WorkAuthority | null;
  toolContext?: Record<string, string>;
  knowledgeConfig?: object;
  onDispatchStarted?: DispatchStarted;
}): Promise<DispatchResult> => {
  const authority = args.authority
    ? forWork({ authority: args.authority, work: args.taskPublicId })
    : null;

  const gen = (await createGeneration({
    agentId: args.agentId,
    projectIds: [args.projectId],
    messages: buildAgentMessages(args.inputs),
    authority,
    toolContext: args.toolContext,
    knowledgeConfig: args.knowledgeConfig,
    stream: false,
    onRecorded: args.onDispatchStarted
      ? ({ generationId }) => {
          return args.onDispatchStarted!({
            generationId,
            orchestrationRunId: null,
          });
        }
      : undefined,
  })) as GenerationResult;

  // `output.model` alone does not identify its provider, so the serving one is
  // kept beside it: a gateway in front of this runtime maps the model back to
  // the name it publishes only once it knows who served it.
  return {
    result: {
      ...(gen.output ?? {}),
      ...(gen.aiProviderId === undefined
        ? {}
        : { ai_provider_id: gen.aiProviderId }),
    },
    generationId: gen.id,
    orchestrationRunId: null,
    toolId: null,
  };
};

/**
 * Runs a `tool` dispatch: one tool call, settled within the dispatch.
 *
 * Delegates to the orchestration engine's `tool` node executor rather than
 * calling `callTool` directly, so a workflow-dispatched call is adjudicated by
 * the same guardrail gate and recorded in the same activity feed as the
 * identical call from an orchestration graph; calling `callTool` here would
 * have created a second, ungoverned path to every tool in the project.
 *
 * Only an `artifact` outcome is a completed dispatch. A guardrail that blocks
 * the call or routes it to human approval produces a result a task dispatch has
 * nowhere to put — there is no run to park and resume — so it fails the
 * dispatch, which `on_failure` can route. An approval-gated tool belongs behind
 * an orchestration dispatch, whose engine can park on it.
 */
export const runToolDispatch = async (args: {
  toolId: string;
  operationId?: string;
  inputMapping?: Record<string, unknown>;
  taskContext: Record<string, unknown>;
  projectId: number;
  taskPublicId: string;
  authority: WorkAuthority | null;
  // A `tool` dispatch carries the same bag its `agent`/`orchestration` siblings
  // do; without it a tool naming a `{{context:}}` header or preset cannot be
  // dispatched from a workflow at all.
  toolContext?: Record<string, string>;
  // Forwarded to an `http` tool as the `Idempotency-Key` request header.
  idempotencyKey?: string;
  abortSignal?: AbortSignal;
}): Promise<DispatchResult> => {
  const authority = args.authority
    ? forWork({ authority: args.authority, work: args.taskPublicId })
    : null;

  const outcome = await executeToolNode({
    node: {
      // Names the dispatching task, so a guardrail reading the node id and an
      // activity entry both point back at what actually made the call.
      id: `task:${args.taskPublicId}`,
      type: 'tool',
      toolId: args.toolId,
      operationId: args.operationId,
      inputMapping: args.inputMapping,
    },
    state: args.taskContext,
    projectId: args.projectId,
    authority,
    toolContext: args.toolContext,
    idempotencyKey: args.idempotencyKey,
    abortSignal: args.abortSignal,
  });

  if (outcome.kind !== 'artifact') {
    throw new DomainError(
      'TOOL_DISPATCH_FAILED',
      `Tool dispatch did not complete: the call was settled as '${outcome.kind}' before returning a result.`,
      { tool_id: args.toolId, outcome: outcome.kind }
    );
  }

  return {
    result: outcome.artifact,
    generationId: null,
    orchestrationRunId: null,
    toolId: args.toolId,
  };
};

const runOrchestrationDispatch = async (args: {
  orchestrationId: string;
  projectId: number;
  inputs: Record<string, unknown>;
  authority: WorkAuthority | null;
  toolContext?: Record<string, string>;
  onDispatchStarted?: DispatchStarted;
}): Promise<DispatchOutcome> => {
  // Durable mode, never `wait: true`: the in-process `inlineWaits` path would
  // sleep a poll/delay node's whole interval here instead of parking
  // `sleeping` for the scheduler.
  const started = await startOrchestrationRun({
    orchestrationPublicId: args.orchestrationId,
    projectIds: [args.projectId],
    input: args.inputs,
    authority: args.authority,
    toolContext: args.toolContext,
    onRunCreated: args.onDispatchStarted
      ? ({ orchestrationRunId }) => {
          return args.onDispatchStarted!({
            generationId: null,
            orchestrationRunId,
          });
        }
      : undefined,
  });
  const run = await waitForOrchestrationRunRest({
    orchestrationRunId: started.id,
  });
  if (!RUN_SETTLED_STATUSES.has(run.status)) {
    return { kind: 'handed_off', orchestrationRunId: run.id };
  }

  if (NON_SUCCESS_TERMINAL_STATUSES.has(run.status)) {
    const runError =
      run.error && typeof run.error === 'object' && 'message' in run.error
        ? String((run.error as { message?: unknown }).message)
        : `Orchestration run ended with status '${run.status}'`;
    // Meta keys are written snake_case to match failedDispatchIds and the
    // external REST contract, mirroring recordGenerationFailure's
    // generation_id shape for the agent-dispatch failure path.
    throw new DomainError('ORCHESTRATION_DISPATCH_FAILED', runError, {
      orchestration_run_id: run.id,
      run_status: run.status,
    });
  }

  return {
    kind: 'settled',
    dispatched: {
      result: run.state ?? {},
      generationId: null,
      orchestrationRunId: run.id,
      toolId: null,
    },
  };
};

// Settles with the dispatch's exposed `{result}` and provenance ids: a
// generation's output, a run's final state (matching sub-orchestration
// semantics), or a tool call's return value. An orchestration run parked on
// outside input is handed off instead.
export const runDispatch = async (args: {
  dispatch: WorkflowDispatch;
  projectId: number;
  taskPublicId: string;
  inputs: Record<string, unknown>;
  /**
   * The `{task}` JSON Logic context the dispatch's `input_mapping` was resolved
   * against. `inputs` is that resolution and is what the agent and orchestration
   * kinds consume; a `tool` dispatch needs the unresolved pair instead, because
   * its executor owns the mapping step (and applying it twice would resolve the
   * already-resolved arguments a second time).
   */
  taskContext: Record<string, unknown>;
  // The identity the dispatch runs as, for every kind; see `dispatchOnEnter`.
  authority: WorkAuthority | null;
  /**
   * The task's caller context, forwarded as `X-Naturali-Engine-Context-*` headers on the
   * tool calls this dispatch makes. For an orchestration dispatch it is
   * handed to the run, which carries it to every agent node — and to every child
   * run a `loop` or `sub_orchestration` node starts.
   */
  toolContext?: Record<string, string>;
  /**
   * An `agent` dispatch's per-call `knowledge_config`, read under `authority`
   * as any caller-named config is.
   */
  knowledgeConfig?: object;
  // Called as soon as a dispatch id is known but before the (blocking) wait
  // completes: at run creation for an orchestration, once its record exists
  // for an agent's generation, so the id can be persisted while it is in flight.
  onDispatchStarted?: DispatchStarted;
  /** The attempt's key, which a `tool` dispatch sends as `Idempotency-Key`. */
  idempotencyKey: string;
}): Promise<DispatchOutcome> => {
  if (args.dispatch.kind === 'agent') {
    const dispatched = await runAgentDispatch({
      agentId: args.dispatch.agentId!,
      projectId: args.projectId,
      taskPublicId: args.taskPublicId,
      inputs: args.inputs,
      authority: args.authority,
      toolContext: args.toolContext,
      knowledgeConfig: args.knowledgeConfig,
      onDispatchStarted: args.onDispatchStarted,
    });
    return { kind: 'settled', dispatched };
  }

  if (args.dispatch.kind === 'tool') {
    const dispatched = await runToolDispatch({
      toolId: args.dispatch.toolId!,
      operationId: args.dispatch.operationId,
      inputMapping: args.dispatch.inputMapping,
      taskContext: args.taskContext,
      projectId: args.projectId,
      taskPublicId: args.taskPublicId,
      authority: args.authority,
      toolContext: args.toolContext,
      idempotencyKey: args.idempotencyKey,
      // Bounded, so a call older than the bound plus the reconcile grace has
      // no live awaiter and the reconciler may settle it.
      abortSignal: AbortSignal.timeout(toolCallTimeoutMs()),
    });
    return { kind: 'settled', dispatched };
  }

  return runOrchestrationDispatch({
    orchestrationId: args.dispatch.orchestrationId!,
    projectId: args.projectId,
    inputs: args.inputs,
    authority: args.authority,
    toolContext: args.toolContext,
    onDispatchStarted: args.onDispatchStarted,
  });
};

/**
 * Extracts the failed generation/run id a dispatch error carries in its meta.
 * `createGeneration` wraps terminal failures in a `DomainError` whose meta holds
 * the `generation_id` (see `recordGenerationFailure`), written snake_case
 * to match the external REST contract. This lets the
 * on_failure-driven transition link the causing record, mirroring the
 * on_complete path's `id: generationId ?? orchestrationRunId` provenance.
 */
export const failedDispatchIds = (
  error: unknown
): { generationId: string | null; orchestrationRunId: string | null } => {
  const meta = error instanceof DomainError ? (error.meta ?? {}) : {};
  const generationId =
    typeof meta.generation_id === 'string' ? meta.generation_id : null;
  const orchestrationRunId =
    typeof meta.orchestration_run_id === 'string'
      ? meta.orchestration_run_id
      : null;
  return { generationId, orchestrationRunId };
};
