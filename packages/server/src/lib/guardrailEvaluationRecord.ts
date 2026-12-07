import {
  generatePublicId,
  PUBLIC_ID_PREFIXES,
} from '@naturali/engine-postgresdb';
import type { AuditFinalOutcome, AuditIntent } from '@ttoss/audit';
import createDebug from 'debug';

import { db } from '../db';
import {
  beginSystemAudited,
  completeSystemAudited,
  type SystemAuditEntry,
} from './auditor';
import { resolveProjectPublicId } from './eventBus';
import type { GuardrailContextSource } from './guardrailContext';
import type {
  GuardrailDecision,
  GuardrailEvaluationResult,
} from './guardrailEvaluation';
import { loggableError } from './loggableError';

const log = createDebug('naturali-engine:guardrails');

// No principal authorizes an evaluation — it is a platform decision — so
// entries carry this action with null principal columns, as
// `quotas:MonitorBreach` does.
const GUARDRAIL_EVALUATION_AUDIT_ACTION = 'guardrails:Evaluate';

/**
 * A guardrail evaluation is audit-worthy only when it *changed the call's
 * outcome*: routed it to approval, blocked it, or tripped a tripwire. A plain
 * `execute` is the identity (the call proceeds untouched) and is high-volume
 * operational telemetry — it stays solely in the dedicated
 * `guardrail_evaluations` table and is deliberately kept out of the
 * mutation-focused audit log, which a per-call `execute` firehose would flood.
 */
const isAuditWorthyDecision = (decision: GuardrailDecision): boolean => {
  return decision !== 'execute';
};

/**
 * The `guardrail_evaluation` record — the shape both persisted at dispatch time
 * and returned by the dry-run endpoint. Mirrors the
 * documented JSON (guardrails.md — Evaluation Audit Record); snake_case is
 * applied by the lib mapper on the way out.
 */
export type GuardrailEvaluationRecord = {
  kind: 'guardrail_evaluation';
  guardrailId: string;
  guardrailVersion: number | null;
  scope: string;
  tool: string | null;
  action: string | null;
  class: string;
  decision: GuardrailDecision;
  guardResult: boolean | null;
  contextSource: GuardrailContextSource;
  contextSnapshot: Record<string, unknown>;
  agentId: string | null;
  orchestrationRunId: string | null;
  generationId: string | null;
};

/**
 * The wire projection of an evaluation record, matching the `GuardrailEvaluation`
 * schema in `openapi/v1/guardrails.yaml`. `context_snapshot` is an opaque,
 * author-owned bag — copied as a value, so its inner keys keep the casing the
 * guardrail's `var` paths are written against.
 */
export const mapGuardrailEvaluation = (record: GuardrailEvaluationRecord) => {
  return {
    kind: record.kind,
    guardrail_id: record.guardrailId,
    guardrail_version: record.guardrailVersion,
    scope: record.scope,
    tool: record.tool,
    action: record.action,
    class: record.class,
    decision: record.decision,
    guard_result: record.guardResult,
    context_source: record.contextSource,
    context_snapshot: record.contextSnapshot,
    agent_id: record.agentId,
    orchestration_run_id: record.orchestrationRunId,
    generation_id: record.generationId,
  };
};

/**
 * Assembles one evaluation record from an engine result plus the call context.
 * `version` 0 (a dangling reference) is surfaced as `null` — there is no real
 * governing version. Pure — no DB, so the dry-run path reuses it verbatim.
 */
export const buildEvaluationRecord = (args: {
  result: GuardrailEvaluationResult;
  contextSource: GuardrailContextSource;
  contextSnapshot: Record<string, unknown>;
  toolName?: string | null;
  action?: string | null;
  agentId?: string | null;
  orchestrationRunId?: string | null;
  generationId?: string | null;
}): GuardrailEvaluationRecord => {
  return {
    kind: 'guardrail_evaluation',
    guardrailId: args.result.guardrailId,
    guardrailVersion: args.result.version === 0 ? null : args.result.version,
    scope: args.result.scope,
    tool: args.toolName ?? null,
    action: args.action ?? null,
    class: args.result.class,
    decision: args.result.decision,
    guardResult: args.result.guardResult,
    contextSource: args.contextSource,
    contextSnapshot: args.contextSnapshot,
    agentId: args.agentId ?? null,
    orchestrationRunId: args.orchestrationRunId ?? null,
    generationId: args.generationId ?? null,
  };
};

/**
 * Stores one row per evaluation record in `guardrail_evaluations`. Never
 * throws: the row is telemetry and must not fail the call it describes. The
 * `approvalId` links a class-C record to the item it filed.
 */
const persistGuardrailEvaluationRows = async (args: {
  projectId: number;
  toolId?: string | null;
  records: GuardrailEvaluationRecord[];
  approvalId?: string | null;
}): Promise<void> => {
  try {
    await db.GuardrailEvaluation.bulkCreate(
      args.records.map((record) => {
        return {
          // bulkCreate skips the model's beforeValidate publicId hook, so mint
          // the id here.
          publicId: generatePublicId(PUBLIC_ID_PREFIXES.guardrailEvaluation),
          projectId: args.projectId,
          guardrailId: record.guardrailId,
          guardrailVersion: record.guardrailVersion,
          scope: record.scope,
          toolId: args.toolId ?? null,
          toolName: record.tool,
          action: record.action,
          resolvedClass: record.class,
          decision: record.decision,
          guardResult: record.guardResult,
          contextSource: record.contextSource,
          contextSnapshot: record.contextSnapshot,
          agentId: record.agentId,
          orchestrationRunId: record.orchestrationRunId,
          generationId: record.generationId,
          approvalId: args.approvalId ?? null,
        };
      })
    );
    log(
      'persistGuardrailEvaluationRows: projectId=%d wrote=%d',
      args.projectId,
      args.records.length
    );
  } catch (error) {
    log(
      'persistGuardrailEvaluationRows: failed projectId=%d %o',
      args.projectId,
      loggableError(error)
    );
  }
};

const auditEntryOf = (args: {
  projectId: number;
  projectPublicId: string;
  record: GuardrailEvaluationRecord;
  approvalId: string | null;
}): SystemAuditEntry => {
  const { record } = args;
  return {
    projectId: args.projectId,
    projectPublicId: args.projectPublicId,
    action: GUARDRAIL_EVALUATION_AUDIT_ACTION,
    resourceType: 'guardrail',
    resourceId: record.guardrailId,
    detail: {
      ...record,
      // Only the routed record filed an approval item; the others did not.
      approvalId:
        record.decision === 'route_to_approval' ? args.approvalId : null,
    },
  };
};

/** Begins every intent, or none: one that fails closes the others as failed. */
const beginAll = async (
  entries: SystemAuditEntry[]
): Promise<AuditIntent[]> => {
  const settled = await Promise.allSettled(entries.map(beginSystemAudited));
  const failed = settled.find((outcome) => {
    return outcome.status === 'rejected';
  });
  const intents = settled.flatMap((outcome) => {
    return outcome.status === 'fulfilled' ? [outcome.value] : [];
  });
  if (failed) {
    await Promise.all(
      intents.map((intent) => {
        return intent.complete({ outcome: 'failure' });
      })
    );
    throw failed.reason;
  }
  return intents;
};

const completeAll = async (args: {
  intents: AuditIntent[];
  entries: SystemAuditEntry[];
  outcome: AuditFinalOutcome;
}): Promise<void> => {
  await Promise.all(
    args.intents.map((intent, index) => {
      return completeSystemAudited({
        intent,
        entry: args.entries[index],
        outcome: args.outcome,
      });
    })
  );
};

/**
 * Runs `enact`, the effect of a guardrail decision (filing the approval item,
 * refusing the call, firing the tripwire), between the audit intent and result
 * of each decision-changing record. When an intent cannot be stored the
 * decision is not enacted and `AUDIT_UNAVAILABLE` is thrown. Every record is
 * then stored in `guardrail_evaluations`, `approvalIdOf` linking it to the
 * item the decision filed.
 */
export const enactAuditedGuardrailDecision = async <T>(args: {
  projectId: number;
  toolId?: string | null;
  records: GuardrailEvaluationRecord[];
  enact: () => T | Promise<T>;
  approvalIdOf?: (result: T) => string | null;
}): Promise<T> => {
  const worthy = args.records.filter((record) => {
    return isAuditWorthyDecision(record.decision);
  });
  const projectPublicId =
    worthy.length > 0
      ? await resolveProjectPublicId({ projectId: args.projectId })
      : '';
  const entries = (approvalId: string | null) => {
    return worthy.map((record) => {
      return auditEntryOf({
        projectId: args.projectId,
        projectPublicId,
        record,
        approvalId,
      });
    });
  };
  const intents = await beginAll(entries(null));

  let result: T;
  try {
    result = await args.enact();
  } catch (error) {
    await completeAll({ intents, entries: entries(null), outcome: 'failure' });
    throw error;
  }
  const approvalId = args.approvalIdOf?.(result) ?? null;
  await completeAll({
    intents,
    entries: entries(approvalId),
    outcome: 'success',
  });
  void persistGuardrailEvaluationRows({
    projectId: args.projectId,
    toolId: args.toolId,
    records: args.records,
    approvalId,
  });
  return result;
};
