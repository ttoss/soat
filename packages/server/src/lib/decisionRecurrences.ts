import { Op } from '@ttoss/postgresdb';
import createDebug from 'debug';

import { db } from '../db';
import { approvalAnswerOf } from './approvalQuestion';
import type { DecisionStatus } from './decisionRecord';
import { emptyPage, type Page, pageOf } from './pagination';
import { type ProjectScope, projectScopeWhere } from './projectScope';

const log = createDebug('naturali-engine:decisions');

/**
 * Decisions grouped by `dedup_key`: the same proposal answered or left again
 * and again. Read-only, a report of what was recorded; its rejection reasons
 * side by side are what a guardrail that stops the proposal upstream encodes.
 */

const DEFAULT_MIN_COUNT = 2;

type DecisionRow = InstanceType<(typeof db)['Decision']>;

export type DecisionRecurrenceChainItem = {
  id: string;
  status: string;
  approved: boolean | null;
  reason: string | null;
  created_at: Date;
};

export type DecisionRecurrenceGroup = {
  dedup_key: string;
  agent_id: string | null;
  tool_id: string | null;
  count: number;
  /** Oldest first: the `previous_decision_id` chain in the order it accrued. */
  chain: DecisionRecurrenceChainItem[];
  reasons: string[];
};

const normalizeMinCount = (raw?: number): number => {
  if (raw === undefined || !Number.isFinite(raw)) return DEFAULT_MIN_COUNT;
  return Math.max(1, Math.floor(raw));
};

const isRejection = (row: DecisionRow): boolean => {
  return approvalAnswerOf(row.answers)?.approved === false;
};

const groupOf = (args: {
  dedupKey: string;
  chain: DecisionRow[];
}): DecisionRecurrenceGroup => {
  const { dedupKey, chain } = args;
  const latest = chain[chain.length - 1];
  const items = chain.map((row) => {
    const answer = approvalAnswerOf(row.answers);
    return {
      id: row.publicId,
      status: row.status,
      approved: answer ? answer.approved : null,
      reason: answer?.reason ?? null,
      created_at: row.createdAt,
    };
  });
  return {
    dedup_key: dedupKey,
    agent_id: latest.sourceAgentId ?? null,
    tool_id: latest.proposedAction?.toolId ?? null,
    count: chain.length,
    chain: items,
    reasons: items
      .map((item) => {
        return item.reason;
      })
      .filter((reason): reason is string => {
        return typeof reason === 'string' && reason.trim() !== '';
      }),
  };
};

const byRecurrence = (
  a: DecisionRecurrenceGroup,
  b: DecisionRecurrenceGroup
): number => {
  if (b.count !== a.count) return b.count - a.count;
  const aLast = a.chain[a.chain.length - 1].created_at.getTime();
  const bLast = b.chain[b.chain.length - 1].created_at.getTime();
  if (bLast !== aLast) return bLast - aLast;
  return a.dedup_key < b.dedup_key ? -1 : 1;
};

/**
 * The recurring groups (at least `minCount` decisions), most recurrent first.
 * Without `statuses`, only rejected approvals count; with them, every decision
 * in those statuses does.
 */
export const listDecisionRecurrences = async (args: {
  projectIds: ProjectScope;
  statuses?: readonly DecisionStatus[];
  minCount?: number;
  limit?: number;
  cursor?: string;
}): Promise<Page<DecisionRecurrenceGroup>> => {
  const minCount = normalizeMinCount(args.minCount);
  const rejectionsOnly = !args.statuses?.length;
  log(
    'listDecisionRecurrences: statuses=%o minCount=%d',
    args.statuses,
    minCount
  );
  if (args.projectIds?.length === 0) return emptyPage(args);

  // In memory rather than GROUP BY: the status filter keeps the set small,
  // and this is a review surface, not a hot path.
  const rows = await db.Decision.findAll({
    where: {
      ...projectScopeWhere({ projectIds: args.projectIds }),
      status: rejectionsOnly ? ['completed'] : args.statuses,
      dedupKey: { [Op.ne]: null },
    },
    order: [['createdAt', 'ASC']],
  });

  const byKey = new Map<string, DecisionRow[]>();
  for (const row of rows) {
    if (rejectionsOnly && !isRejection(row)) continue;
    const key = row.dedupKey as string;
    byKey.set(key, [...(byKey.get(key) ?? []), row]);
  }

  const groups = [...byKey.entries()]
    .filter(([, chain]) => {
      return chain.length >= minCount;
    })
    .map(([dedupKey, chain]) => {
      return groupOf({ dedupKey, chain });
    })
    .sort(byRecurrence);

  return pageOf({
    items: groups,
    limit: args.limit,
    cursor: args.cursor,
    filters: {
      projectIds: args.projectIds,
      statuses: args.statuses,
      minCount,
    },
  });
};
