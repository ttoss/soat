import createDebug from 'debug';
import { db } from 'src/db';

import { notFound } from '../errors';
import { paginatedList } from './pagination';
import { registerResourceFieldMap } from './policyCompiler';
import { resourceWorkAuthority } from './resourceWork';
import { rowSrn } from './srnNames';
import {
  INTERNAL_FAILURE,
  type StoredError,
  toStoredError,
} from './storedError';
import {
  parseWorkAuthority,
  storedAuthority,
  type WorkAuthority,
} from './workAuthority';

const log = createDebug('naturali-engine:triggers');

registerResourceFieldMap({
  resourceType: 'trigger_firing',
  parentType: 'trigger',
  publicIdColumn: { column: 'publicId' },
});

type TriggerFiringInstance = InstanceType<(typeof db)['TriggerFiring']> & {
  trigger?: InstanceType<(typeof db)['Trigger']>;
  project?: InstanceType<(typeof db)['Project']>;
};

export const mapTriggerFiring = (instance: TriggerFiringInstance) => {
  return {
    id: instance.publicId,
    srn: rowSrn({
      type: 'trigger_firing',
      row: instance,
      parent: { type: 'trigger', row: instance.trigger },
    }),
    trigger_id: instance.trigger?.publicId,
    project_id: instance.project?.publicId,
    source: instance.source,
    status: instance.status,
    input: instance.input,
    result: instance.result,
    error: instance.error,
    idempotency_key: instance.idempotencyKey,
    attempts: instance.attempts,
    acted_as:
      instance.actedAsPrincipalType && instance.actedAsPrincipalId
        ? {
            principal_type: instance.actedAsPrincipalType,
            principal_id: instance.actedAsPrincipalId,
            acts_for: parseWorkAuthority(instance.authority)?.actsFor ?? null,
          }
        : null,
    started_at: instance.startedAt,
    completed_at: instance.completedAt,
    created_at: instance.createdAt,
    updated_at: instance.updatedAt,
  };
};

const firingIncludes = () => {
  return [
    { model: db.Trigger, as: 'trigger' },
    { model: db.Project, as: 'project' },
  ];
};

/**
 * Creates a firing record in the `queued` state with the effective input
 * snapshot. The dispatcher transitions it to `running` and then a terminal
 * state. Returns the raw instance so the dispatcher can finalize it.
 */
export const createFiringRecord = async (args: {
  triggerId: number;
  projectId: number;
  source: string;
  input: Record<string, unknown> | null;
  /** See `TriggerFiring.idempotencyKey`. */
  idempotencyKey?: string | null;
  /** Set only by the event path; see `TriggerFiring.causationChain`. */
  causationChain?: readonly string[] | null;
  /**
   * How long the writer claims the firing for. Taken at insert because the
   * writer attempts the dispatch immediately, so a concurrent sweep must not
   * pick the same row up for a second, parallel run.
   */
  leaseExpiresAt?: Date | null;
  /** What the firing runs under; null records a firing refused before it had one. */
  authority: WorkAuthority | null;
}): Promise<InstanceType<(typeof db)['TriggerFiring']>> => {
  const firing = await db.TriggerFiring.create({
    authority: await storedAuthority({
      authority: args.authority,
      projectId: args.projectId,
    }),
    triggerId: args.triggerId,
    projectId: args.projectId,
    source: args.source,
    status: 'queued',
    input: args.input,
    result: null,
    error: null,
    idempotencyKey: args.idempotencyKey ?? null,
    causationChain: args.causationChain ? [...args.causationChain] : null,
    attempts: 0,
    leaseExpiresAt: args.leaseExpiresAt ?? null,
    startedAt: null,
    completedAt: null,
  });
  log('createFiringRecord: id=%s source=%s', firing.publicId, args.source);
  return firing;
};

export const finalizeFiringCompleted = async (args: {
  firing: InstanceType<(typeof db)['TriggerFiring']>;
  result: Record<string, unknown>;
}) => {
  args.firing.status = 'completed';
  args.firing.result = args.result;
  args.firing.completedAt = new Date();
  // Released explicitly: a sweep may have taken the lease with a conditional
  // UPDATE this instance never saw, and a terminal firing is never redelivered.
  args.firing.leaseExpiresAt = null;
  await args.firing.save();
};

export const finalizeFiringFailed = async (args: {
  firing: InstanceType<(typeof db)['TriggerFiring']>;
  error: StoredError;
}) => {
  args.firing.status = 'failed';
  args.firing.error = args.error;
  args.firing.completedAt = new Date();
  args.firing.leaseExpiresAt = null;
  await args.firing.save();
};

/**
 * Re-reads a firing the caller already holds, with the associations
 * `mapTriggerFiring` needs to resolve the trigger/project public ids.
 *
 * A `reload` rather than a lookup by id, because the caller has the instance:
 * there is no "not found" case to branch on — Sequelize throws if the row is
 * gone, and the one caller re-reads a row it just wrote inside a `try` that
 * falls back to the in-memory instance. A lookup returning `null` only added a
 * branch no entry point can reach.
 */
export const reloadFiring = async (args: {
  firing: InstanceType<(typeof db)['TriggerFiring']>;
}) => {
  await args.firing.reload({ include: firingIncludes() });
  return mapTriggerFiring(args.firing);
};

/**
 * Firings of one trigger, scoped by the trigger's public id through the join it
 * already needs for `mapTriggerFiring`.
 *
 * It deliberately does not re-resolve the trigger first: the only caller is the
 * route, which resolves it through `getTrigger` to authorize against its project
 * — so a second lookup here restated the "trigger not found" rule in a branch no
 * request could reach. An unknown id simply yields an empty page.
 */
export const listTriggerFirings = async (args: {
  triggerPublicId: string;
  /** The compiled read policy: only the firings evaluation allows. */
  policyWhere?: Record<string, unknown>;
  limit?: number;
  cursor?: string;
}) => {
  return paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: { triggerPublicId: args.triggerPublicId },
    where: args.policyWhere,
    order: [['createdAt', 'DESC']],
    query: ({ where, limit, order }) => {
      return db.TriggerFiring.findAll({
        where,
        include: [
          {
            model: db.Trigger,
            as: 'trigger',
            where: { publicId: args.triggerPublicId },
            required: true,
          },
          { model: db.Project, as: 'project' },
        ],
        order,
        limit,
      });
    },
    map: (row) => {
      return mapTriggerFiring(row);
    },
  });
};

export const getTriggerFiring = async (args: { id: string }) => {
  const firing = await db.TriggerFiring.findOne({
    where: { publicId: args.id },
    include: firingIncludes(),
  });
  if (!firing) {
    throw notFound({ noun: 'Trigger firing', id: args.id });
  }
  return mapTriggerFiring(firing);
};

/**
 * The authority a firing runs under: the trigger's `policy_ids`, acting as the
 * trigger for nobody when nobody called it; held to the caller's authority,
 * acting as the caller, when someone did.
 */
export const firingWorkAuthority = async (args: {
  triggerPublicId: string;
  projectId: number;
  startedBy: WorkAuthority | null;
}): Promise<WorkAuthority> => {
  log('firingWorkAuthority: trigger=%s', args.triggerPublicId);
  const authority = await resourceWorkAuthority({
    carrier: 'triggers',
    id: args.triggerPublicId,
    projectId: args.projectId,
    startedBy: args.startedBy,
    starts: [],
  });
  // A firing begins a chain no firing's work may fire from.
  return { ...authority, trigger: args.triggerPublicId };
};

/** An unprompted firing's authority, or null when the project holds no such trigger. */
export const triggerAuthorityIn = async (args: {
  triggerPublicId: string;
  projectId: number;
}): Promise<WorkAuthority | null> => {
  const trigger = await db.Trigger.findOne({
    attributes: ['id'],
    where: { publicId: args.triggerPublicId, projectId: args.projectId },
  });
  return trigger ? firingWorkAuthority({ ...args, startedBy: null }) : null;
};

/**
 * Records a firing nobody called that was refused before it reached its
 * target, as a terminal `failed` firing: no caller would see the refusal, so
 * it goes where an operator reads a trigger's history. Every unattended
 * refusal (`schedule`, `event`) is written here.
 */
export const recordRefusedFiring = async (args: {
  trigger: InstanceType<(typeof db)['Trigger']>;
  source: 'schedule' | 'event';
  input: Record<string, unknown> | null;
  error: unknown;
}): Promise<void> => {
  log(
    'recordRefusedFiring: trigger=%s source=%s',
    args.trigger.publicId,
    args.source
  );
  const firing = await createFiringRecord({
    triggerId: args.trigger.id as number,
    projectId: args.trigger.projectId as number,
    source: args.source,
    input: args.input,
    authority: null,
  });
  await finalizeFiringFailed({
    firing,
    error: toStoredError({
      error: args.error,
      opaque: INTERNAL_FAILURE,
      label: 'trigger firing',
    }),
  });
};
