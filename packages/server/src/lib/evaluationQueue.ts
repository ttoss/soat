/**
 * The eval item queue (the evaluations module doc).
 *
 * An async run enqueues one `EvalRunTask` per dataset item; the worker claims
 * them in batches with `SELECT … FOR UPDATE SKIP LOCKED`, executes each, and
 * acks by deleting the row. Same claim/lease/redelivery mechanics as the
 * orchestration queue, over this module's own table — see `EvalRunTask` for why
 * the two do not share one.
 *
 * At-least-once delivery needs no extra bookkeeping: writing a result is
 * idempotent on the unique `(eval_run_id, dataset_item_id)` index.
 */
import {
  generatePublicId,
  PUBLIC_ID_PREFIXES,
} from '@naturali/engine-postgresdb';
import { Op } from '@ttoss/postgresdb';
import createDebug from 'debug';

import { db } from '../db';

const log = createDebug('naturali-engine:evaluations');

const EVAL_RUN_TASK_TABLE = 'eval_run_tasks';

const DEFAULT_LEASE_TTL_MS = 300_000;

/**
 * How long a claimed item task is held before it is redelivered. Generous by
 * default (5 min): an item is a real agent generation, which can legitimately
 * take minutes, and a lease shorter than the work it protects turns every slow
 * item into a duplicate execution.
 */
export const evalTaskLeaseTtlMs = (): number => {
  const configured = Number(process.env.EVAL_TASK_LEASE_TTL_MS);
  return Number.isFinite(configured) && configured > 0
    ? configured
    : DEFAULT_LEASE_TTL_MS;
};

export type EvalRunTaskInstance = InstanceType<typeof db.EvalRunTask>;

/** The `available_at` of a task held until its run's probes hold. */
const HELD_UNTIL = new Date('9999-12-31T00:00:00.000Z');

/**
 * Enqueues one task per item for a run. Idempotent on the unique
 * `(eval_run_id, dataset_item_id)` index — `ignoreDuplicates` makes a retried
 * enqueue a no-op instead of a constraint error, so a run cannot fan one item
 * out to two workers.
 */
export const enqueueEvalItemTasks = async (args: {
  evalRunId: number;
  datasetItemIds: number[];
  /**
   * `held`: only the first task is due, and the rest wait for
   * {@link releaseHeldEvalItemTasks} — a run with probes grades them on its
   * first task before any other item may start. `due`: every task is due.
   */
  start: 'held' | 'due';
}): Promise<void> => {
  log(
    'enqueueEvalItemTasks: evalRunId=%d items=%d start=%s',
    args.evalRunId,
    args.datasetItemIds.length,
    args.start
  );
  const now = new Date();

  await db.EvalRunTask.bulkCreate(
    args.datasetItemIds.map((datasetItemId, index) => {
      return {
        // `bulkCreate` skips the per-instance `beforeValidate` hook, so the
        // public id has to be supplied here.
        publicId: generatePublicId(PUBLIC_ID_PREFIXES.evalRunTask),
        evalRunId: args.evalRunId,
        datasetItemId,
        availableAt: args.start === 'held' && index > 0 ? HELD_UNTIL : now,
        attempts: 0,
      };
    }),
    { ignoreDuplicates: true }
  );
};

/**
 * Makes a run's held tasks due, once its probes held. A held task counts as
 * pending, so the run cannot settle while they wait.
 */
export const releaseHeldEvalItemTasks = async (args: {
  evalRunId: number;
}): Promise<void> => {
  const [released] = await db.EvalRunTask.update(
    { availableAt: new Date() },
    { where: { evalRunId: args.evalRunId, availableAt: HELD_UNTIL } }
  );
  log(
    'releaseHeldEvalItemTasks: evalRunId=%d released=%d',
    args.evalRunId,
    released
  );
};

type CandidateRow = { id: number };

/**
 * Claims up to `limit` due tasks in one transaction: locks the due set with
 * `FOR UPDATE SKIP LOCKED` (so concurrent workers partition it rather than
 * contend), then marks the locked rows claimed with a fresh lease and an
 * incremented attempt count.
 *
 * A task is due when `available_at <= now` and it is either unclaimed or its
 * previous lease has expired — the latter being the redelivery path — and its
 * project is not paused: a paused project's items wait, unclaimed, for the
 * resume, so its runs continue where they stopped. Raw SQL names the physical
 * snake_case columns; the models are `underscored`.
 */
export const claimEvalItemTasks = async (args: {
  limit: number;
  now?: Date;
}): Promise<EvalRunTaskInstance[]> => {
  const now = args.now ?? new Date();
  const leaseExpiresAt = new Date(now.getTime() + evalTaskLeaseTtlMs());
  const sequelize = db.sequelize;

  const claimedIds = await sequelize.transaction(async (transaction) => {
    const [rows] = await sequelize.query(
      `SELECT t."id"
         FROM "${EVAL_RUN_TASK_TABLE}" t
         JOIN "eval_runs" r ON r."id" = t."eval_run_id"
         JOIN "evals" e ON e."id" = r."eval_id"
         JOIN "projects" p ON p."id" = e."project_id"
        WHERE t."available_at" <= :now
          AND (t."claimed_at" IS NULL OR t."lease_expires_at" < :now)
          AND p."paused_at" IS NULL
        ORDER BY t."available_at" ASC
        LIMIT :limit
        FOR UPDATE OF t SKIP LOCKED`,
      { replacements: { now, limit: args.limit }, transaction }
    );

    const ids = (rows as CandidateRow[]).map((row) => {
      return row.id;
    });
    if (ids.length === 0) return [];

    await db.EvalRunTask.update(
      {
        claimedAt: now,
        leaseExpiresAt,
        attempts: sequelize.literal('"attempts" + 1'),
      },
      { where: { id: { [Op.in]: ids } }, transaction }
    );

    return ids;
  });

  if (claimedIds.length === 0) return [];

  const tasks = await db.EvalRunTask.findAll({
    where: { id: { [Op.in]: claimedIds } },
  });
  log('claimEvalItemTasks: claimed %d task(s)', tasks.length);
  return tasks;
};

/**
 * Acknowledges a task as done by deleting it. An un-acked task whose lease
 * expires is redelivered.
 */
export const ackEvalItemTask = async (args: { id: number }): Promise<void> => {
  log('ackEvalItemTask: id=%d', args.id);
  await db.EvalRunTask.destroy({ where: { id: args.id } });
};

/** How many tasks a run still has outstanding — 0 means it is ready to finalize. */
export const countPendingEvalItemTasks = async (args: {
  evalRunId: number;
}): Promise<number> => {
  return db.EvalRunTask.count({ where: { evalRunId: args.evalRunId } });
};

/**
 * Drops every outstanding task for a run. Used by cancel: a cancelled run must
 * stop consuming provider budget on the next tick, and its already-written
 * results stay exactly as they are.
 */
export const discardEvalItemTasks = async (args: {
  evalRunId: number;
}): Promise<number> => {
  const removed = await db.EvalRunTask.destroy({
    where: { evalRunId: args.evalRunId },
  });
  log('discardEvalItemTasks: evalRunId=%d removed=%d', args.evalRunId, removed);
  return removed;
};
