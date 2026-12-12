import { Op } from '@ttoss/postgresdb';
import createDebug from 'debug';

import { db } from '../db';
import type { Transaction } from './dbTransaction';
import { answersByName } from './deciderQuestions';
import type { DecisionOutcome } from './decisionBackends';
import { emitResourceEvent } from './eventBus';
import type { ListOrderItem, ListWhere } from './pagination';
import { makeResourceAccessor } from './resourceAccessor';
import { rowSrn } from './srnNames';
import type { StoredError } from './storedError';

const log = createDebug('naturali-engine:decisions');

/**
 * A decision's row and every write that moves its status. Each write is
 * conditional on the status it leaves, so a decision settles exactly once
 * whichever writer — the evaluation, the lease sweep, a person, the expiry
 * sweep — gets there first; this module is the only writer of `answers`.
 */

export const DECISION_STATUSES = [
  'queued',
  'running',
  'pending',
  'completed',
  'failed',
  'expired',
] as const;

export type DecisionStatus = (typeof DECISION_STATUSES)[number];

export const UNSETTLED_STATUSES: DecisionStatus[] = ['queued', 'running'];

/**
 * How long the evaluating process owns an unsettled decision. Past it, the
 * sweep in `decisionsScheduler.ts` settles the decision as interrupted.
 */
export const DECISION_LEASE_MS = 15 * 60 * 1000;

export type DecisionRow = InstanceType<(typeof db)['Decision']> & {
  project: { publicId: string };
};

const decisionIncludes = () => {
  return [{ model: db.Project, as: 'project' }];
};

export const decisions = makeResourceAccessor<DecisionRow>({
  model: () => {
    return db.Decision;
  },
  includes: decisionIncludes,
  label: 'Decision',
});

/** One page of decisions, each with what {@link mapDecision} reads. */
export const findDecisionRows = (args: {
  where?: ListWhere;
  limit?: number;
  order: ListOrderItem[];
}): Promise<DecisionRow[]> => {
  return db.Decision.findAll({
    where: args.where,
    include: decisionIncludes(),
    order: args.order,
    limit: args.limit,
  }) as Promise<DecisionRow[]>;
};

const answererOfRow = (row: DecisionRow) => {
  if (!row.answererType) return null;
  return row.answererId
    ? { type: row.answererType, id: row.answererId }
    : { type: row.answererType };
};

/** The wire shape of a frozen proposed action. */
export type WireProposedAction = {
  tool_id: string;
  action?: string;
  arguments: object;
} | null;

const proposedActionOf = (row: DecisionRow): WireProposedAction => {
  const proposed = row.proposedAction;
  if (!proposed) return null;
  return {
    tool_id: proposed.toolId,
    ...(proposed.action !== undefined ? { action: proposed.action } : {}),
    arguments: proposed.arguments,
  };
};

const sourceOf = (row: DecisionRow) => {
  if (!row.sourceType || !row.sourceId) return null;
  return {
    type: row.sourceType,
    id: row.sourceId,
    ...(row.sourceNode ? { node: row.sourceNode } : {}),
    ...(row.sourceTransition ? { transition: row.sourceTransition } : {}),
  };
};

export const mapDecision = (row: DecisionRow) => {
  return {
    id: row.publicId,
    srn: rowSrn({ type: 'decision', row }),
    project_id: row.project.publicId,
    decider_id: row.deciderId,
    decider_version: row.deciderVersion,
    questions: row.questions,
    answerer: answererOfRow(row),
    status: row.status,
    input: row.input ?? null,
    answers: row.answers,
    answers_by_name: answersByName(row.answers),
    answered_by: row.answeredBy,
    escalated_from: row.escalatedFrom,
    expires_at: row.expiresAt,
    error: row.error,
    generation_id: row.generationId,
    metadata: row.metadata ?? undefined,
    proposed_action: proposedActionOf(row),
    reasoning: row.reasoning ?? null,
    evidence: row.evidence ?? null,
    predicted_impact: row.predictedImpact ?? null,
    dedup_key: row.dedupKey ?? null,
    previous_decision_id: row.previousDecisionId ?? null,
    policy_version: row.policyVersion ?? null,
    source: sourceOf(row),
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
};

export type MappedDecision = ReturnType<typeof mapDecision>;

const EVENT_OF_STATUS = {
  pending: 'decisions.pending',
  completed: 'decisions.completed',
  failed: 'decisions.failed',
  expired: 'decisions.expired',
} as const;

const isAnnouncedStatus = (
  status: string
): status is keyof typeof EVENT_OF_STATUS => {
  return status in EVENT_OF_STATUS;
};

/**
 * Called once a decision settles, whoever settled it: how the work that waits
 * on it (a held tool call, a parked run or transition) resumes.
 */
export type DecisionSettledHandler = (args: {
  row: DecisionRow;
  /** The answering request's `tool_context`, held only for this call. */
  toolContext?: Record<string, string>;
}) => Promise<void>;

const settledHandlers: DecisionSettledHandler[] = [];

export const registerDecisionSettledHandler = (
  handler: DecisionSettledHandler
): void => {
  settledHandlers.push(handler);
};

/**
 * Fires the event of the decision's status, carrying the decision as read
 * now, then resumes what waits on a settled one. Every write that moves a
 * status calls it, so no settlement skips the resume.
 */
export const announceDecision = async (args: {
  decisionDbId: number;
  toolContext?: Record<string, string>;
}): Promise<void> => {
  const row = await decisions.reload({ id: args.decisionDbId });
  /* istanbul ignore next -- every caller announces a status it just wrote. */
  if (!isAnnouncedStatus(row.status)) return;
  emitResourceEvent({
    type: EVENT_OF_STATUS[row.status],
    projectId: row.projectId,
    projectPublicId: row.project.publicId,
    resourceType: 'decision',
    resourceId: row.publicId,
    data: mapDecision(row),
  });
  if (row.status !== 'completed' && row.status !== 'expired') return;
  for (const handler of settledHandlers) {
    await handler({ row, toolContext: args.toolContext });
  }
};

/** What a machine left when it escalated: its answers, or why it gave none. */
export type EscalatedFrom = {
  answerer: { type: string; id?: string } | null;
  answers: unknown;
  error: StoredError | null;
  generation_id: string | null;
};

type SettledWrite =
  | {
      status: 'completed';
      outcome: Extract<DecisionOutcome, { status: 'completed' }>;
    }
  | { status: 'failed'; error: StoredError }
  | {
      status: 'pending';
      escalatedFrom: EscalatedFrom;
      expiresInSeconds: number;
    };

const columnsOf = (write: SettledWrite, now: Date) => {
  switch (write.status) {
    case 'completed':
      return {
        status: 'completed',
        answers: write.outcome.answers,
        generationId: write.outcome.generationId,
        answeredBy: write.outcome.answeredBy,
        leaseExpiresAt: null,
      };
    case 'failed':
      return { status: 'failed', error: write.error, leaseExpiresAt: null };
    case 'pending':
      return {
        status: 'pending',
        escalatedFrom: write.escalatedFrom,
        expiresAt: new Date(now.getTime() + write.expiresInSeconds * 1000),
        leaseExpiresAt: null,
      };
  }
};

/**
 * Writes a machine's settlement while the decision is still unsettled. A
 * second writer — the sweep that interrupted it, or a redelivery — finds
 * nothing to update, so a recorded answer is never overwritten.
 */
export const settleUnsettled = async (args: {
  decisionDbId: number;
  write: SettledWrite;
  /** Only rows whose lease ran out before it, for the lease sweep. */
  leaseExpiredBefore?: Date;
}): Promise<boolean> => {
  const now = new Date();
  const [updated] = await db.Decision.update(columnsOf(args.write, now), {
    where: {
      id: args.decisionDbId,
      status: UNSETTLED_STATUSES,
      ...(args.leaseExpiredBefore
        ? { leaseExpiresAt: { [Op.lt]: args.leaseExpiredBefore } }
        : {}),
    },
  });
  log(
    'settleUnsettled: id=%d status=%s written=%s',
    args.decisionDbId,
    args.write.status,
    updated > 0
  );
  return updated > 0;
};

/** Answers a `pending` decision not yet past `expires_at`. */
export const answerPending = async (args: {
  decisionDbId: number;
  answers: unknown[];
  answeredBy: object;
  now: Date;
}): Promise<boolean> => {
  const [updated] = await db.Decision.update(
    { status: 'completed', answers: args.answers, answeredBy: args.answeredBy },
    {
      where: {
        id: args.decisionDbId,
        status: 'pending',
        expiresAt: { [Op.gt]: args.now },
      },
    }
  );
  log('answerPending: id=%d written=%s', args.decisionDbId, updated > 0);
  return updated > 0;
};

/** Settles a `pending` decision past `expires_at` as `expired`. */
export const expirePending = async (args: {
  where: Record<string, unknown>;
  now: Date;
}): Promise<boolean> => {
  const [updated] = await db.Decision.update(
    { status: 'expired' },
    {
      where: {
        ...args.where,
        status: 'pending',
        expiresAt: { [Op.lte]: args.now },
      },
    }
  );
  return updated > 0;
};

/**
 * Settles as `expired` the `pending` decisions of a decider being deleted,
 * whose questions go with it. Returns their ids, to announce once committed.
 */
export const expireDeciderPending = async (args: {
  deciderPublicId: string;
  transaction: Transaction;
}): Promise<number[]> => {
  const rows = await db.Decision.findAll({
    where: { deciderId: args.deciderPublicId, status: 'pending' },
    attributes: ['id'],
    transaction: args.transaction,
  });
  if (rows.length === 0) return [];
  const ids = rows.map((row) => {
    return row.id as number;
  });
  await db.Decision.update(
    { status: 'expired' },
    { where: { id: ids, status: 'pending' }, transaction: args.transaction }
  );
  log(
    'expireDeciderPending: decider=%s expired=%d',
    args.deciderPublicId,
    ids.length
  );
  return ids;
};
