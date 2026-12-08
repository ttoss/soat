import createDebug from 'debug';

import { db } from '../db';
import type {
  GuardrailClassification,
  ResolverGuardrailContext,
} from './agentToolGuardrail';
import {
  classifyGuardrailCall,
  governingGuardrailVersion,
  governingResult,
} from './agentToolGuardrail';
import type { ApprovalResolverKinds } from './approvalResolverKinds';
import { emitGuardrailTripwireEvent } from './exceptionAutoFile';
import type { CollectedGuardrail } from './guardrailCollection';
import { collectApplicableGuardrails } from './guardrailCollection';
import type { GuardrailEvaluationRecord } from './guardrailEvaluationRecord';
import { enactAuditedGuardrailDecision } from './guardrailEvaluationRecord';
import type {
  ApprovalNodeSpec,
  NodeExecutionResult,
} from './orchestrationNodeTypes';
import type { OrchestrationNode } from './orchestrations';
import { toolReferences } from './resourceReferences';
import type { WorkAuthority } from './workAuthority';

const log = createDebug('naturali-engine:guardrails');

/**
 * The result of gating one `tool` node call:
 * - `execute` — proceed to dispatch the tool with `input`.
 * - `result` — the node is settled by the guardrail without dispatching: a
 *   routable `blocked` outcome (class D / tripwire) or a `requires_action`
 *   approval park (class C). The engine records it as the node's result.
 */
export type ToolNodeGateResult =
  | {
      kind: 'execute';
      input: Record<string, unknown>;
      // The guardrails that released the call; empty when none applied.
      guardrailIds: string[];
    }
  | { kind: 'result'; result: NodeExecutionResult };

const BLOCK_REASON: Record<'blocked' | 'tripwire', string> = {
  blocked: 'Blocked by a guardrail (class D).',
  tripwire:
    'A guardrail tripwire fired: a class-B guard failed and the action was aborted.',
};

/**
 * Collects the guardrails applying to a `tool` node: **project + tool** scope
 * only (a tool node has no agent in scope). Loads the referenced tool's
 * `guardrailIds` and the run project's `guardrailIds`, then resolves them to
 * documents. Returns the tool name alongside for the evaluation identity.
 */
const collectToolNodeGuardrails = async (args: {
  toolId: string;
  projectId: number;
}): Promise<{
  guardrails: CollectedGuardrail[];
  toolName: string;
  projectPublicId: string;
}> => {
  const [tool, project] = await Promise.all([
    toolReferences.find({
      id: args.toolId,
      projectId: args.projectId,
      reach: 'shares',
    }),
    db.Project.findOne({
      where: { id: args.projectId },
      attributes: ['publicId', 'guardrailIds'],
    }),
  ]);

  const guardrails = await collectApplicableGuardrails({
    projectId: args.projectId,
    projectGuardrailIds: project?.guardrailIds ?? null,
    // A shared tool's own guardrails name guardrails in its owner's project;
    // the run's project governs the call instead.
    toolGuardrailIds:
      tool?.projectId === args.projectId ? tool.guardrailIds : null,
  });

  return {
    guardrails,
    toolName: tool?.name ?? args.toolId,
    projectPublicId: project?.publicId ?? '',
  };
};

const blockedResult = (args: {
  node: OrchestrationNode;
  label: 'blocked' | 'tripwire';
}): NodeExecutionResult => {
  const reason = BLOCK_REASON[args.label];
  return {
    kind: 'routed',
    nodeId: args.node.id,
    label: args.label,
    artifact: { status: args.label, reason },
  };
};

const approvalResult = (args: {
  node: OrchestrationNode;
  toolId: string;
  effectiveArgs: Record<string, unknown>;
  reasoning: string | null;
  evidence: object | null;
  predictedImpact: string | null;
  expiresInSeconds: number;
  resolverKinds: ApprovalResolverKinds;
  policyVersion: string | null;
  guardrailEvaluationRecords: GuardrailEvaluationRecord[];
}): NodeExecutionResult => {
  const approvalSpec: ApprovalNodeSpec = {
    toolId: args.toolId,
    arguments: args.effectiveArgs,
    reasoning: args.reasoning,
    evidence: args.evidence,
    predictedImpact: args.predictedImpact,
    expiresInSeconds: args.expiresInSeconds,
    resolverKinds: args.resolverKinds,
    policyVersion: args.policyVersion,
    guardrailEvaluationRecords: args.guardrailEvaluationRecords,
  };
  return {
    kind: 'requires_action',
    type: 'approval',
    nodeId: args.node.id,
    prompt: args.node.instructions ?? 'Approval required for tool call.',
    context: args.effectiveArgs,
    approvalSpec,
  };
};

// Maps a classified decision to a node result: park for approval (C), a
// routable blocked outcome (D / tripwire — a tripwire also emits the event the
// exceptions module turns into a guardrail_tripwire exception), or proceed.
const enactToolNodeDecision = (args: {
  classification: GuardrailClassification;
  node: OrchestrationNode;
  toolId: string;
  toolName: string;
  projectId: number;
  projectPublicId: string;
  orchestrationRunId: string | null;
}): ToolNodeGateResult => {
  const { decision, cleanArgs, effectiveArgs, justification, evaluated } =
    args.classification;

  if (decision === 'route_to_approval') {
    return {
      kind: 'result',
      result: approvalResult({
        node: args.node,
        toolId: args.toolId,
        effectiveArgs,
        reasoning: justification.reasoning,
        evidence: justification.evidence,
        predictedImpact: justification.predictedImpact,
        expiresInSeconds: args.classification.approvalExpiresInSeconds,
        resolverKinds: args.classification.approvalResolverKinds,
        policyVersion: governingGuardrailVersion({ evaluated, decision }),
        guardrailEvaluationRecords: args.classification.records,
      }),
    };
  }

  if (decision === 'blocked' || decision === 'tripwire') {
    const tripped =
      decision === 'tripwire'
        ? governingResult(evaluated, decision)
        : undefined;
    if (tripped) {
      void emitGuardrailTripwireEvent({
        projectId: args.projectId,
        projectPublicId: args.projectPublicId,
        guardrail: tripped,
        toolId: args.toolId,
        toolName: args.toolName,
        action: args.node.operationId ?? args.toolName,
        orchestrationRunId: args.orchestrationRunId,
        nodeId: args.node.id,
      });
    }
    return {
      kind: 'result',
      result: blockedResult({ node: args.node, label: decision }),
    };
  }

  return {
    kind: 'execute',
    input: cleanArgs,
    guardrailIds: evaluated.map((entry) => {
      return entry.result.guardrailId;
    }),
  };
};

/**
 * Gates one orchestration `tool` node call through the shared guardrail
 * classify core and maps the decision to a node result. A zero-overhead
 * passthrough (`execute`) when no guardrail applies. Enacts the strictest
 * decision: `blocked`/`tripwire` → a routable `blocked` node outcome (Q3);
 * `route_to_approval` → a `requires_action` approval that parks the run (Q4);
 * `execute` → proceed with the cleaned args. Audit records are persisted
 * fire-and-forget. The evaluation identity carries `agentId`/`generationId` as
 * `null` — a tool node has no agent in scope (Q1/Q2).
 */
export const runToolNodeGate = async (args: {
  node: OrchestrationNode;
  inputs: Record<string, unknown>;
  projectId: number;
  authority: WorkAuthority | null;
  orchestrationRunId?: string | null;
  nodeAttempt?: number | null;
}): Promise<ToolNodeGateResult> => {
  const toolId = args.node.toolId;
  if (!toolId) return { kind: 'execute', input: args.inputs, guardrailIds: [] };

  const { guardrails, toolName, projectPublicId } =
    await collectToolNodeGuardrails({ toolId, projectId: args.projectId });
  if (guardrails.length === 0) {
    return { kind: 'execute', input: args.inputs, guardrailIds: [] };
  }

  const context: ResolverGuardrailContext = {
    agentId: null,
    generationId: null,
    projectId: args.projectId,
    projectPublicId,
    sessionId: null,
    authority: args.authority,
    callerContext: {},
    orchestrationRunId: args.orchestrationRunId ?? null,
    run: { nodeAttempt: args.nodeAttempt ?? null },
    baseGuardrails: [],
    provenance: null,
  };

  const classification = await classifyGuardrailCall({
    modelArgs: args.inputs,
    guardrails,
    toolId,
    toolName,
    action: args.node.operationId ?? toolName,
    presetParameters: null,
    context,
  });

  log(
    'runToolNodeGate: node=%s tool=%s decision=%s',
    args.node.id,
    toolId,
    classification.decision
  );

  const enact = () => {
    return enactToolNodeDecision({
      classification,
      node: args.node,
      toolId,
      toolName,
      projectId: args.projectId,
      projectPublicId,
      orchestrationRunId: args.orchestrationRunId ?? null,
    });
  };
  // A `route_to_approval` decision takes effect when the run settles and files
  // its item, so its records ride on the approval spec and are audited there.
  if (classification.decision === 'route_to_approval') return enact();
  return enactAuditedGuardrailDecision({
    projectId: args.projectId,
    toolId,
    records: classification.records,
    enact,
  });
};
