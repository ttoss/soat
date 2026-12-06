import createDebug from 'debug';
import { db } from 'src/db';

import { DomainError, notFound } from '../errors';
import { emitResourceEvent, resolveProjectPublicId } from './eventBus';
import type { NaturaliEngineEventTypeFor } from './naturaliEngineEvents';
import { type Page, paginatedList } from './pagination';
import { isPlainObject } from './plainObject';
import {
  principalColumns,
  type RequestPrincipal,
  servedPrincipal,
} from './principals';
import { type ProjectScope, projectScopeWhere } from './projectScope';
import { camelToSnakeKey, convertKeys } from './resource-inputs/normalizers';
import { makeResourceAccessor } from './resourceAccessor';
import { rowSrn } from './srnNames';
import { isUniqueViolation } from './uniqueViolation';

const log = createDebug('naturali-engine:exceptions');

/**
 * Event type names emitted by the exceptions module. Webhook subscriptions
 * match these by exact name or the `exceptions.*` prefix.
 */
export const EXCEPTION_EVENT_TYPES = {
  created: 'exceptions.created',
} as const;

export const EXCEPTION_STATUSES = ['open', 'acknowledged', 'resolved'] as const;

type ExceptionStatus = (typeof EXCEPTION_STATUSES)[number];

export const EXCEPTION_SEVERITIES = ['info', 'warning', 'critical'] as const;
export type ExceptionSeverity = (typeof EXCEPTION_SEVERITIES)[number];

export const EXCEPTION_KINDS = [
  'run_failed',
  'guardrail_tripwire',
  'approval_expired',
  'quota_unpriced',
  'event_trigger_loop',
  'chain_limit',
  'mcp_definition_drift',
  'manual',
] as const;
export type ExceptionKind = (typeof EXCEPTION_KINDS)[number];

/**
 * Default severity per kind, applied when a producer files without an explicit
 * severity. Keyed to actionability rather than raw "badness": a run that failed
 * after exhausting retries needs intervention (`critical`); a guardrail tripwire
 * is the guard working as designed and also feeds learned rules (`warning`); a
 * lapsed approval is a fail-safe missed SLA (`warning`); a cost cap that cannot
 * be evaluated is a control silently protecting nothing — it needs a config fix,
 * not an incident response (`warning`); an event trigger that refused to extend
 * a causal chain, and a continuation chain that spent its generation budget, are
 * loops running unattended — the guard worked, and the wiring still needs a
 * human (`warning`); an MCP action withheld because its definition drifted
 * from its pin is the guard working, and still needs a review (`warning`).
 */
const DEFAULT_SEVERITY_BY_KIND: Record<ExceptionKind, ExceptionSeverity> = {
  run_failed: 'critical',
  guardrail_tripwire: 'warning',
  approval_expired: 'warning',
  quota_unpriced: 'warning',
  event_trigger_loop: 'warning',
  chain_limit: 'warning',
  mcp_definition_drift: 'warning',
  manual: 'warning',
};

type ExceptionInstance = InstanceType<(typeof db)['ExceptionItem']> & {
  project?: InstanceType<(typeof db)['Project']> | null;
};

// Built lazily inside each query: `db.*` models are only populated after the
// database initializes.
const buildIncludes = () => {
  return [{ model: db.Project, as: 'project' }];
};

const exceptionItems = makeResourceAccessor<ExceptionInstance>({
  model: () => {
    return db.ExceptionItem;
  },
  includes: buildIncludes,
  label: 'Exception',
  errorCode: 'EXCEPTION_NOT_FOUND',
});

/**
 * Converts `detail`'s own top-level keys from camelCase to snake_case
 * without recursing into nested values. Producers (fileApprovalExpiredException,
 * fileGuardrailTripwireException, quotaEvents, guardrailEvaluationRecord's
 * `route_to_approval` detail) build `detail` entirely from server-owned
 * fields (`approvalId`, `toolId`, `toolName`, `guardrailVersion`, `quotaId`,
 * ...), so the top level is always safe to rename. A *nested* bag like
 * `contextSnapshot` (spread in verbatim from a guardrail evaluation record)
 * is itself an author-authored value one level down — its own inner keys
 * must never be touched, which is exactly what a shallow (non-recursive)
 * conversion guarantees.
 */
const mapExceptionDetail = (
  detail: unknown
): Record<string, unknown> | null => {
  if (!isPlainObject(detail)) return (detail as null) ?? null;
  return convertKeys(detail, camelToSnakeKey);
};

/**
 * Maps a persisted exception item to the plain, publicId-only API shape. The
 * internal `id` and the `*ByUserId` FK columns are never exposed — resolver
 * identity is surfaced via public IDs only.
 */
export const mapException = (instance: ExceptionInstance) => {
  return {
    id: instance.publicId,
    srn: rowSrn({ type: 'exception', row: instance }),
    project_id: instance.project?.publicId,
    status: instance.status,
    severity: instance.severity,
    kind: instance.kind,
    title: instance.title,
    detail: mapExceptionDetail(instance.detail),
    occurrence_count: instance.occurrenceCount,
    last_seen_at: instance.lastSeenAt,
    orchestration_run_id: instance.orchestrationRunId,
    node_id: instance.nodeId,
    agent_id: instance.agentId,
    actor_id: instance.actorId,
    guardrail_version: instance.guardrailVersion,
    ...servedPrincipal({
      row: instance,
      prefix: 'acknowledgedBy',
      wire: 'acknowledged_by_',
    }),
    ...servedPrincipal({
      row: instance,
      prefix: 'resolvedBy',
      wire: 'resolved_by_',
    }),
    resolution_note: instance.resolutionNote,
    created_at: instance.createdAt,
    updated_at: instance.updatedAt,
  };
};

export type MappedException = ReturnType<typeof mapException>;

const emitExceptionEvent = async (args: {
  type: NaturaliEngineEventTypeFor<'exception'>;
  item: MappedException;
  projectId: number;
}): Promise<void> => {
  const projectPublicId = await resolveProjectPublicId({
    projectId: args.projectId,
  });
  emitResourceEvent({
    type: args.type,
    projectId: args.projectId,
    projectPublicId,
    resourceType: 'exception',
    resourceId: args.item.id,
    data: args.item,
  });
};

// Returns the still-open item matching a dedup key in a project, or null. The
// partial unique index on `dedup_key WHERE status = 'open'` guarantees at most
// one, so this is both the fast path and the race-resolution lookup.
const findOpenByDedupKey = async (args: {
  projectId: number;
  dedupKey: string;
}): Promise<ExceptionInstance | null> => {
  return db.ExceptionItem.findOne({
    where: {
      projectId: args.projectId,
      dedupKey: args.dedupKey,
      status: 'open',
    },
    include: buildIncludes(),
  });
};

const findExceptionOrThrow = async (id: string): Promise<ExceptionInstance> => {
  const item = await db.ExceptionItem.findOne({
    where: { publicId: id },
    include: buildIncludes(),
  });
  if (!item) {
    throw notFound({ noun: 'Exception', id, code: 'EXCEPTION_NOT_FOUND' });
  }
  return item;
};

const reload = async (
  instance: ExceptionInstance
): Promise<MappedException> => {
  return mapException(await exceptionItems.reload(instance));
};

export type FileExceptionArgs = {
  projectId: number;
  kind: ExceptionKind;
  title: string;
  detail?: object | null;
  severity?: ExceptionSeverity;
  dedupKey?: string | null;
  orchestrationRunId?: string | null;
  nodeId?: string | null;
  agentId?: string | null;
  actorId?: string | null;
  guardrailVersion?: string | null;
};

// Every producer's key is per actor: the actor joins it here, never at a site.
const actorDedupKey = (args: FileExceptionArgs): string | null | undefined => {
  if (!args.dedupKey || !args.actorId) return args.dedupKey;
  return `${args.dedupKey}:actor:${args.actorId}`;
};

// The item as this file's own write left it, never re-read: a concurrent file
// landing after it must not change what this one answers.
const mapOwnWrite = (args: {
  written: ExceptionInstance;
  project: ExceptionInstance['project'];
}): MappedException => {
  args.written.project = args.project;
  return mapException(args.written);
};

// Folds a recurrence into the existing open item in one statement, so
// concurrent recurrences each count. No event — callers only want a fresh
// signal on the first occurrence.
const recordRecurrence = async (
  existing: ExceptionInstance
): Promise<MappedException> => {
  const [, [written]] = await db.ExceptionItem.update(
    {
      occurrenceCount: db.sequelize.literal('occurrence_count + 1'),
      lastSeenAt: new Date(),
    },
    { where: { id: existing.id }, returning: true }
  );
  log(
    'fileException: dedup hit id=%s occurrences=%d',
    written.publicId,
    written.occurrenceCount
  );
  return mapOwnWrite({ written, project: existing.project });
};

const insertException = async (
  args: FileExceptionArgs
): Promise<{ instance: ExceptionInstance } | { winner: MappedException }> => {
  try {
    // Nullable columns left `undefined` persist as null (Sequelize skips them),
    // so no `?? null` fan-out is needed here.
    const instance = await db.ExceptionItem.create({
      projectId: args.projectId,
      kind: args.kind,
      severity: args.severity ?? DEFAULT_SEVERITY_BY_KIND[args.kind],
      title: args.title,
      detail: args.detail,
      dedupKey: args.dedupKey,
      lastSeenAt: new Date(),
      orchestrationRunId: args.orchestrationRunId,
      nodeId: args.nodeId,
      agentId: args.agentId,
      actorId: args.actorId,
      guardrailVersion: args.guardrailVersion,
    });
    return { instance };
  } catch (error) {
    // A concurrent file won the partial unique index; fold into that winner.
    if (args.dedupKey && isUniqueViolation(error)) {
      const winner = await findOpenByDedupKey({
        projectId: args.projectId,
        dedupKey: args.dedupKey,
      });
      if (winner) return { winner: await recordRecurrence(winner) };
    }
    throw error;
  }
};

/**
 * Files an exception — the sole way items enter the queue; there is no public
 * create endpoint (auto-filed by producers, or `manual`). Repeated identical
 * failures (same `dedupKey`) fold into one open item with an incrementing
 * `occurrenceCount` instead of filing duplicates, and only the first occurrence
 * emits `exceptions.created`.
 */
export const fileException = async (
  filed: FileExceptionArgs
): Promise<MappedException> => {
  const args = { ...filed, dedupKey: actorDedupKey(filed) };
  log(
    'fileException: projectId=%d kind=%s dedupKey=%s',
    args.projectId,
    args.kind,
    args.dedupKey ?? '(none)'
  );

  if (args.dedupKey) {
    const existing = await findOpenByDedupKey({
      projectId: args.projectId,
      dedupKey: args.dedupKey,
    });
    if (existing) return recordRecurrence(existing);
  }

  const created = await insertException(args);
  if ('winner' in created) return created.winner;

  const item = mapOwnWrite({
    written: created.instance,
    project: await db.Project.findByPk(args.projectId, { rejectOnEmpty: true }),
  });
  log('fileException: created id=%s', item.id);
  await emitExceptionEvent({
    type: EXCEPTION_EVENT_TYPES.created,
    item,
    projectId: args.projectId,
  });
  return item;
};

export const listExceptions = async (args: {
  projectIds: ProjectScope;
  statuses?: readonly ExceptionStatus[];
  severity?: ExceptionSeverity;
  kind?: ExceptionKind;
  actorId?: string;
  limit?: number;
  cursor?: string;
}): Promise<Page<MappedException>> => {
  const where: Record<string, unknown> = projectScopeWhere({
    projectIds: args.projectIds,
  });
  if (args.statuses?.length) where.status = args.statuses;
  if (args.severity) where.severity = args.severity;
  if (args.kind) where.kind = args.kind;
  // The column holds the public id verbatim: an unknown actor matches nothing.
  if (args.actorId !== undefined) where.actorId = args.actorId;

  return paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: {
      projectIds: args.projectIds,
      statuses: args.statuses,
      severity: args.severity,
      kind: args.kind,
      actorId: args.actorId,
    },
    where,
    order: [['createdAt', 'DESC']],
    query: ({ where: pageWhere, limit, order }) => {
      return db.ExceptionItem.findAll({
        where: pageWhere,
        include: buildIncludes(),
        order,
        limit,
      });
    },
    map: mapException,
  });
};

export const getException = async (args: {
  id: string;
}): Promise<MappedException> => {
  const item = await findExceptionOrThrow(args.id);
  return mapException(item);
};

// A resolved exception is terminal — acknowledging or resolving it again is a
// no-op error, mirroring the approvals "already resolved" contract.
const assertNotResolved = (item: ExceptionInstance): void => {
  if (item.status === 'resolved') {
    throw new DomainError(
      'EXCEPTION_ALREADY_RESOLVED',
      `Exception '${item.publicId}' is already resolved.`
    );
  }
};

/**
 * Moves an item to `acknowledged` ("someone is on it"), recording who. A no-op
 * that returns the item unchanged when it is already acknowledged; rejected when
 * already resolved.
 */
export const acknowledgeException = async (args: {
  id: string;
  acknowledgedBy: RequestPrincipal;
}): Promise<MappedException> => {
  log('acknowledgeException: id=%s', args.id);
  const item = await findExceptionOrThrow(args.id);
  assertNotResolved(item);
  if (item.status !== 'acknowledged') {
    item.status = 'acknowledged';
    item.set(
      principalColumns({
        prefix: 'acknowledgedBy',
        principal: args.acknowledgedBy,
      })
    );
    await item.save();
  }
  return reload(item);
};

/**
 * Moves an item to `resolved` ("fixed"), recording who and an optional note.
 * Rejected when already resolved.
 */
export const resolveException = async (args: {
  id: string;
  resolvedBy: RequestPrincipal;
  note?: string | null;
}): Promise<MappedException> => {
  log('resolveException: id=%s', args.id);
  const item = await findExceptionOrThrow(args.id);
  assertNotResolved(item);
  item.status = 'resolved';
  item.set(
    principalColumns({ prefix: 'resolvedBy', principal: args.resolvedBy })
  );
  item.resolutionNote = args.note ?? null;
  await item.save();
  return reload(item);
};

// The event-driven auto-filing producers live in `exceptionAutoFile.ts`, split
// out to stay under this file's `max-lines` limit.
