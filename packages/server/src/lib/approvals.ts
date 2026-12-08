import { Op } from '@ttoss/postgresdb';
import createDebug from 'debug';
import { db } from 'src/db';

import { DomainError, notFound } from '../errors';
import {
  type ApprovalStatus,
  assertValidApprovalFilters,
} from './approvalFilters';
import {
  type ApprovalResolverKinds,
  assertResolverAdmitted,
  declaredResolverKinds,
} from './approvalResolverKinds';
import { emitResourceEvent, resolveProjectPublicId } from './eventBus';
import { compileJsonSchema, describeSchemaErrors } from './jsonSchemaValidator';
import { loggableError } from './loggableError';
import type { NaturaliEngineEventTypeFor } from './naturaliEngineEvents';
import { emptyPage, type Page, pageOf, paginatedList } from './pagination';
import { isPlainObject } from './plainObject';
import {
  principalColumns,
  type RequestPrincipal,
  servedPrincipal,
} from './principals';
import { type ProjectScope, projectScopeWhere } from './projectScope';
import { toolReferences } from './resourceReferences';
import { rowSrn } from './srnNames';
import { timeRangeWhere } from './timeRange';
import { sanitizeCallerToolContext } from './toolContext';
import { isUniqueViolation } from './uniqueViolation';

const log = createDebug('naturali-engine:approvals');

/**
 * Event type names emitted by the approvals module. Webhook subscriptions match
 * these by exact name or the `approvals.*` prefix.
 */
export const APPROVAL_EVENT_TYPES = {
  created: 'approvals.created',
  approved: 'approvals.approved',
  rejected: 'approvals.rejected',
  expired: 'approvals.expired',
} as const;

type ApprovalInstance = InstanceType<(typeof db)['ApprovalItem']> & {
  project?: InstanceType<(typeof db)['Project']> | null;
  orchestrationRun?: InstanceType<(typeof db)['OrchestrationRun']> | null;
};

// Built lazily inside each query: `db.*` models are only populated after the
// database initializes, so referencing them at module load time would be
// undefined.
const buildIncludes = () => {
  return [
    { model: db.Project, as: 'project' },
    { model: db.OrchestrationRun, as: 'orchestrationRun' },
  ];
};

/** The internal shape of an approval's frozen proposal — `toolId` is camelCase, stored as-is. */
export type ProposedAction = {
  toolId: string;
  action?: string;
  arguments: object;
} | null;

/** The wire shape of a proposed action (`tool_id`, per approvals.yaml). */
export type WireProposedAction = {
  tool_id: string;
  action?: string;
  arguments: object;
} | null;

const toWireProposedAction = (
  proposed: ProposedAction | undefined
): WireProposedAction => {
  if (!proposed) return null;
  return {
    tool_id: proposed.toolId,
    ...(proposed.action !== undefined ? { action: proposed.action } : {}),
    arguments: proposed.arguments,
  };
};

/**
 * Maps a persisted approval item to the plain, publicId-only shape returned by
 * the API. The internal `id` and `orchestrationRunId` columns are never
 * exposed — provenance is surfaced via public IDs only.
 */
export const mapApproval = (instance: ApprovalInstance) => {
  return {
    id: instance.publicId,
    srn: rowSrn({ type: 'approval', row: instance }),
    project_id: instance.project?.publicId,
    origin: instance.origin,
    status: instance.status,
    proposed_action: toWireProposedAction(
      instance.proposedAction as ProposedAction | undefined
    ),
    reasoning: instance.reasoning,
    evidence: instance.evidence,
    predicted_impact: instance.predictedImpact,
    expires_at: instance.expiresAt,
    dedup_key: instance.dedupKey,
    orchestration_run_id: instance.orchestrationRun?.publicId ?? null,
    node_id: instance.nodeId,
    generation_id: instance.generationId,
    session_id: instance.sessionId,
    agent_id: instance.agentId,
    task_id: instance.taskId,
    task_transition: instance.taskTransition,
    policy_version: instance.policyVersion,
    previous_item_id: instance.previousItemId,
    resolver_kinds: declaredResolverKinds(instance.resolverKinds),
    ...servedPrincipal({
      row: instance,
      prefix: 'resolvedBy',
      wire: 'resolved_by_',
    }),
    resolution_reason: instance.resolutionReason,
    edited_arguments: instance.editedArguments,
    created_at: instance.createdAt,
    updated_at: instance.updatedAt,
  };
};

export type MappedApproval = ReturnType<typeof mapApproval>;

/**
 * The producer-agnostic decision artifact (§6 of the PRD). The `approval`
 * orchestration node consumes it as its node result; a tool-call continuation
 * generation consumes it as the tool result. Identical shape for both — no
 * consumer branches on origin.
 */
export type DecisionOutput = {
  decision: 'approved' | 'rejected' | 'expired';
  approvalId: string;
  resolvedByPrincipalType: string | null;
  resolvedByPrincipalId: string | null;
  editedArgs: object | null;
  reason: string | null;
  result: object | null;
};

const buildDecisionOutput = (item: MappedApproval): DecisionOutput => {
  return {
    decision: item.status as 'approved' | 'rejected' | 'expired',
    approvalId: item.id,
    resolvedByPrincipalType: item.resolved_by_principal_type,
    resolvedByPrincipalId: item.resolved_by_principal_id,
    editedArgs: item.edited_arguments ?? null,
    // On approval the executed tool output belongs here. Actual execution of
    // the (frozen or edited) action at resolution time is wired in with the
    // producer that consumes it; until then the decision carries no result.
    result: null,
    reason: item.resolution_reason,
  };
};

/**
 * A producer's resumption callback (§1 of the PRD). Producers register how to
 * resume their suspended execution context when an item resolves; the approvals
 * module invokes it on approve/reject/expiry without importing the producer, so
 * the dependency points one way (producer → approvals).
 */
export type ApprovalResumeHandler = (args: {
  item: MappedApproval;
  decision: DecisionOutput;
  /**
   * The approver's `tool_context` bag, for the execution the resolution
   * resumes. Held only for this call, never on the item.
   */
  toolContext?: Record<string, string>;
}) => Promise<void>;

const resumeHandlers: ApprovalResumeHandler[] = [];

export const registerApprovalResumeHandler = (
  handler: ApprovalResumeHandler
): void => {
  resumeHandlers.push(handler);
};

/**
 * Invokes every registered resumption handler for a resolved item. Handlers are
 * isolated: one throwing is logged and swallowed so a producer-side failure
 * never corrupts the resolution response (the decision is already persisted; a
 * parked run can be recovered via the run's resume endpoint). Each handler
 * decides for itself whether the item concerns it (by `origin`/provenance).
 */
const notifyResume = async (
  item: MappedApproval,
  decision: DecisionOutput,
  toolContext?: Record<string, string>
): Promise<void> => {
  for (const handler of resumeHandlers) {
    try {
      await handler({ item, decision, toolContext });
    } catch (error) {
      log(
        'notifyResume: handler failed id=%s %o',
        item.id,
        loggableError(error)
      );
    }
  }
};

const emitApprovalEvent = async (args: {
  type: NaturaliEngineEventTypeFor<'approval'>;
  item: MappedApproval;
  projectId: number;
}): Promise<void> => {
  const projectPublicId = await resolveProjectPublicId({
    projectId: args.projectId,
  });
  emitResourceEvent({
    type: args.type,
    projectId: args.projectId,
    projectPublicId,
    resourceType: 'approval',
    resourceId: args.item.id,
    data: args.item,
  });
};

// Returns the still-pending item matching a dedup key in a project, or null.
// The partial unique index on `dedup_key WHERE status = 'pending'` guarantees at
// most one, so this is the fast path (and the race-resolution look-up) for §3.
const findPendingByDedupKey = async (args: {
  projectId: number;
  dedupKey: string;
}): Promise<ApprovalInstance | null> => {
  return db.ApprovalItem.findOne({
    where: {
      projectId: args.projectId,
      dedupKey: args.dedupKey,
      status: 'pending',
    },
    include: buildIncludes(),
  });
};

// A re-proposal after a rejection is admitted, not suppressed, and linked to
// the prior item so approvers see the recurrence.
const findLatestRejectedByDedupKey = async (args: {
  projectId: number;
  dedupKey: string;
}): Promise<ApprovalInstance | null> => {
  return db.ApprovalItem.findOne({
    where: {
      projectId: args.projectId,
      dedupKey: args.dedupKey,
      status: 'rejected',
    },
    order: [['createdAt', 'DESC']],
  });
};

// Auto-linked only when the caller has a `dedupKey` and supplied no
// `previousItemId` of its own.
const resolvePreviousItemId = async (
  args: EmitApprovalArgs
): Promise<string | null> => {
  if (args.previousItemId != null) return args.previousItemId;
  if (!args.dedupKey) return null;
  const priorRejected = await findLatestRejectedByDedupKey({
    projectId: args.projectId,
    dedupKey: args.dedupKey,
  });
  if (!priorRejected) return null;
  log(
    'emitApproval: threading previous rejected id=%s',
    priorRejected.publicId
  );
  return priorRejected.publicId;
};

const findApprovalOrThrow = async (id: string): Promise<ApprovalInstance> => {
  const item = await db.ApprovalItem.findOne({
    where: { publicId: id },
    include: buildIncludes(),
  });
  if (!item) {
    throw notFound({ noun: 'Approval', id, code: 'APPROVAL_NOT_FOUND' });
  }
  return item;
};

type EmitApprovalArgs = {
  projectId: number;
  origin?: 'node' | 'tool_call' | 'task_transition';
  proposedAction: ProposedAction;
  reasoning?: string | null;
  evidence?: object | null;
  predictedImpact?: string | null;
  expiresInSeconds: number;
  dedupKey?: string | null;
  orchestrationRunId?: number | null;
  nodeId?: string | null;
  generationId?: string | null;
  sessionId?: string | null;
  agentId?: string | null;
  taskId?: string | null;
  taskTransition?: string | null;
  /** A parked task transition's idempotency claim. */
  idempotencyKey?: string | null;
  idempotencyDigest?: string | null;
  /** The payload a parked task transition applies when it fires. */
  taskPayload?: Record<string, unknown> | null;
  policyVersion?: string | null;
  previousItemId?: string | null;
  /** Frozen from the declaration that files the item; null admits every kind. */
  resolverKinds: ApprovalResolverKinds;
};

// Inserts the row, or — on a dedup unique-constraint race — resolves the pending
// winner a concurrent emit created. Optional fields pass through as-is:
// `undefined` falls back to each column's default or null (allowNull).
const insertApprovalItem = async (
  args: EmitApprovalArgs
): Promise<{ instance: ApprovalInstance } | { winner: MappedApproval }> => {
  const expiresAt = new Date(Date.now() + args.expiresInSeconds * 1000);
  try {
    const instance = await db.ApprovalItem.create({
      projectId: args.projectId,
      origin: args.origin,
      proposedAction: args.proposedAction,
      reasoning: args.reasoning,
      evidence: args.evidence,
      predictedImpact: args.predictedImpact,
      expiresAt,
      dedupKey: args.dedupKey,
      orchestrationRunId: args.orchestrationRunId,
      nodeId: args.nodeId,
      generationId: args.generationId,
      sessionId: args.sessionId,
      agentId: args.agentId,
      taskId: args.taskId,
      taskTransition: args.taskTransition,
      idempotencyKey: args.idempotencyKey ?? null,
      idempotencyDigest: args.idempotencyDigest ?? null,
      taskPayload: args.taskPayload ?? null,
      policyVersion: args.policyVersion,
      previousItemId: args.previousItemId,
      resolverKinds: args.resolverKinds,
    });
    return { instance };
  } catch (error) {
    // A concurrent emit won the partial unique index on
    // `dedup_key WHERE status = 'pending'`. Return that winner rather than
    // surfacing the constraint error — the retrying agent gets the existing item.
    if (args.dedupKey && isUniqueViolation(error)) {
      const winner = await findPendingByDedupKey({
        projectId: args.projectId,
        dedupKey: args.dedupKey,
      });
      if (winner) {
        log('emitApproval: dedup race resolved id=%s', winner.publicId);
        return { winner: mapApproval(winner) };
      }
    }
    throw error;
  }
};

/**
 * Creates an approval item, freezing the proposed action and its evidence at
 * emit time, and emits `approvals.created`. This is the sole way items enter
 * the queue — there is no public create endpoint (§10). Producers (the
 * `approval` node, tool-call interception, an approval-gated task transition)
 * call this and then park their own execution context.
 */
export const emitApproval = async (
  args: EmitApprovalArgs
): Promise<MappedApproval> => {
  log(
    'emitApproval: projectId=%d origin=%s toolId=%s expiresIn=%ds',
    args.projectId,
    args.origin ?? 'node',
    args.proposedAction?.toolId ?? '(none)',
    args.expiresInSeconds
  );

  // Dedup (§3 Phase 2): while a matching proposal is still pending, a
  // re-proposal returns the existing item instead of filing a second.
  if (args.dedupKey) {
    const existing = await findPendingByDedupKey({
      projectId: args.projectId,
      dedupKey: args.dedupKey,
    });
    if (existing) {
      log('emitApproval: dedup hit id=%s', existing.publicId);
      return mapApproval(existing);
    }
  }

  const previousItemId = await resolvePreviousItemId(args);
  const created = await insertApprovalItem({ ...args, previousItemId });
  // Dedup race backstop returned the pending winner directly (already mapped).
  if ('winner' in created) return created.winner;

  const withRefs = await db.ApprovalItem.findOne({
    where: { id: created.instance.id },
    include: buildIncludes(),
  });
  const item = mapApproval(withRefs!);
  log('emitApproval: created id=%s', item.id);
  await emitApprovalEvent({
    type: APPROVAL_EVENT_TYPES.created,
    item,
    projectId: args.projectId,
  });
  return item;
};

export const listApprovals = async (args: {
  projectIds: ProjectScope;
  statuses?: readonly ApprovalStatus[];
  origin?: string;
  expiresFrom?: Date;
  expiresTo?: Date;
  limit?: number;
  cursor?: string;
}): Promise<Page<MappedApproval>> => {
  assertValidApprovalFilters(args);

  const where: Record<string, unknown> = projectScopeWhere({
    projectIds: args.projectIds,
  });
  if (args.statuses?.length) where.status = args.statuses;
  if (args.origin) where.origin = args.origin;
  const expiresAt = timeRangeWhere({
    from: args.expiresFrom,
    to: args.expiresTo,
  });
  if (expiresAt) where.expiresAt = expiresAt;

  return paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: {
      projectIds: args.projectIds,
      statuses: args.statuses,
      origin: args.origin,
      expiresFrom: args.expiresFrom,
      expiresTo: args.expiresTo,
    },
    where,
    order: [['createdAt', 'DESC']],
    query: ({ where: pageWhere, limit, order }) => {
      return db.ApprovalItem.findAll({
        where: pageWhere,
        include: buildIncludes(),
        order,
        limit,
      });
    },
    map: mapApproval,
  });
};

// Exact-`dedup_key` grouping only. Semantic clustering of paraphrased
// corrections stays out of this deliberately deterministic module.

/** Default status a recurrence group is built from — recurring *rejections*. */
const RECURRENCE_DEFAULT_STATUSES: readonly ApprovalStatus[] = ['rejected'];
/** A group must have at least this many items to count as a recurrence. */
const RECURRENCE_DEFAULT_MIN_COUNT = 2;

export type ApprovalRecurrenceChainItem = {
  id: string;
  status: ApprovalInstance['status'];
  resolution_reason: string | null;
  created_at: Date;
};

export type ApprovalRecurrenceGroup = {
  dedup_key: string;
  agent_id: string | null;
  tool_id: string | null;
  count: number;
  // Oldest → newest, i.e. the `previous_item_id` chain in the order it accrued.
  chain: ApprovalRecurrenceChainItem[];
  // The chain's resolution reasons in order — reading them side by side is the
  // curation step (the guardrail-graduation prompt), no lifecycle required.
  reasons: string[];
};

// Missing/garbage → the default; anything valid is floored to an integer ≥ 1.
const normalizeMinCount = (raw?: number): number => {
  if (raw === undefined || !Number.isFinite(raw)) {
    return RECURRENCE_DEFAULT_MIN_COUNT;
  }
  return Math.max(1, Math.floor(raw));
};

const mapRecurrenceGroup = (args: {
  dedupKey: string;
  chain: ApprovalInstance[];
}): ApprovalRecurrenceGroup => {
  const { dedupKey, chain } = args;
  // All items in a group share the `dedup_key`, which encodes agent + tool +
  // args, so any item carries the group's agent/tool; take the most recent.
  const latest = chain[chain.length - 1];
  return {
    dedup_key: dedupKey,
    agent_id: latest.agentId,
    tool_id: latest.proposedAction?.toolId ?? null,
    count: chain.length,
    chain: chain.map((item) => {
      return {
        id: item.publicId,
        status: item.status,
        resolution_reason: item.resolutionReason,
        created_at: item.createdAt,
      };
    }),
    reasons: chain
      .map((item) => {
        return item.resolutionReason;
      })
      .filter((reason): reason is string => {
        return typeof reason === 'string' && reason.trim() !== '';
      }),
  };
};

/**
 * Groups approval items by `dedup_key` and returns the recurring ones (count ≥
 * `minCount`), most-recurrent first. Read-only by construction: it reports what
 * the queue already recorded — no cluster statuses, no "mark handled". Its
 * output is the demand signal for the deferred learned-rules module and the
 * prompt to encode a guardrail `deny` that stops the recurrence upstream.
 */
export const listApprovalRecurrences = async (args: {
  projectIds: ProjectScope;
  statuses?: readonly ApprovalStatus[];
  minCount?: number;
  limit?: number;
  cursor?: string;
}): Promise<Page<ApprovalRecurrenceGroup>> => {
  const statuses = args.statuses?.length
    ? args.statuses
    : RECURRENCE_DEFAULT_STATUSES;

  const minCount = normalizeMinCount(args.minCount);

  log(
    'listApprovalRecurrences: projectIds=%o statuses=%o minCount=%d',
    args.projectIds,
    statuses,
    minCount
  );

  if (args.projectIds?.length === 0) {
    return emptyPage(args);
  }

  // In memory rather than a GROUP BY + HAVING, whose aggregate-alias ordering
  // is brittle across pages. The status filter keeps the scanned set small —
  // this is a governance-review surface, not a hot path.
  const items = await db.ApprovalItem.findAll({
    where: {
      ...projectScopeWhere({ projectIds: args.projectIds }),
      status: statuses,
      dedupKey: { [Op.ne]: null },
    },
    order: [['createdAt', 'ASC']],
  });

  const byKey = new Map<string, ApprovalInstance[]>();
  for (const item of items) {
    // `dedupKey` is guaranteed present by the `Op.ne: null` filter above.
    const key = item.dedupKey!;
    const chain = byKey.get(key) ?? [];
    chain.push(item);
    byKey.set(key, chain);
  }

  const groups = [...byKey.entries()]
    .filter(([, chain]) => {
      return chain.length >= minCount;
    })
    .map(([dedupKey, chain]) => {
      return mapRecurrenceGroup({ dedupKey, chain });
    })
    // Most-recurrent first; ties broken by most-recent activity so a freshly
    // recurring pattern surfaces above a stale one with the same count, then
    // by key so pages over the same set never overlap.
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      const aLast = a.chain[a.chain.length - 1].created_at.getTime();
      const bLast = b.chain[b.chain.length - 1].created_at.getTime();
      if (bLast !== aLast) return bLast - aLast;
      return a.dedup_key < b.dedup_key ? -1 : 1;
    });

  return pageOf({
    items: groups,
    limit: args.limit,
    cursor: args.cursor,
    filters: { projectIds: args.projectIds, statuses, minCount },
  });
};

export const getApproval = async (args: {
  id: string;
}): Promise<MappedApproval> => {
  const item = await findApprovalOrThrow(args.id);
  return mapApproval(item);
};

/**
 * Server-side expiry gate. Atomically flips a still-`pending` item whose
 * `expiresAt` has passed to `expired` and emits `approvals.expired`. The
 * guarded `UPDATE` (status still `pending`) makes this safe to call from both
 * the sweeper and the resolution path — whichever wins, the item expires
 * exactly once and can never execute late.
 *
 * Returns the mapped item when this call performed the expiry, else `null`
 * (already resolved by a competing caller).
 */
export const expireApprovalIfDue = async (args: {
  id: string;
  now?: Date;
}): Promise<MappedApproval | null> => {
  const now = args.now ?? new Date();
  const [claimed] = await db.ApprovalItem.update(
    { status: 'expired' },
    {
      where: {
        publicId: args.id,
        status: 'pending',
        expiresAt: { [Op.lte]: now },
      },
    }
  );
  if (claimed === 0) return null;

  const item = await findApprovalOrThrow(args.id);
  const mapped = mapApproval(item);
  log('expireApprovalIfDue: expired id=%s', mapped.id);
  await emitApprovalEvent({
    type: APPROVAL_EVENT_TYPES.expired,
    item: mapped,
    projectId: item.projectId,
  });
  await notifyResume(mapped, buildDecisionOutput(mapped));
  return mapped;
};

/**
 * Emits `approvals.expired` for an item the sweeper has already flipped to
 * `expired` via its atomic claim. Kept separate from {@link expireApprovalIfDue}
 * (which claims *and* emits) so the sweeper's guarded-UPDATE claim stays the
 * single point that decides the winner across overlapping ticks and workers.
 */
export const announceApprovalExpired = async (args: {
  id: string;
}): Promise<void> => {
  const item = await findApprovalOrThrow(args.id);
  const mapped = mapApproval(item);
  log('announceApprovalExpired: id=%s', mapped.id);
  await emitApprovalEvent({
    type: APPROVAL_EVENT_TYPES.expired,
    item: mapped,
    projectId: item.projectId,
  });
  await notifyResume(mapped, buildDecisionOutput(mapped));
};

const assertResolvable = (item: ApprovalInstance): void => {
  if (item.status !== 'pending') {
    throw new DomainError(
      'APPROVAL_ALREADY_RESOLVED',
      `Approval '${item.publicId}' is already ${item.status}.`
    );
  }
};

/**
 * Closes the sweep-vs-resolve race: if the item is already past `expiresAt`,
 * expire it and throw `APPROVAL_EXPIRED` so it can never execute late.
 */
const assertNotExpiredOrExpire = async (
  item: ApprovalInstance,
  verb: string
): Promise<void> => {
  if (item.expiresAt.getTime() <= Date.now()) {
    await expireApprovalIfDue({ id: item.publicId });
    throw new DomainError(
      'APPROVAL_EXPIRED',
      `Approval '${item.publicId}' has expired and cannot be ${verb}.`
    );
  }
};

const assertValidEditedArgs = (args: {
  editedArguments?: object | null;
  proposedAction: ProposedAction | undefined;
}): void => {
  const { editedArguments } = args;
  if (editedArguments === undefined || editedArguments === null) return;
  // Without a proposed action nothing runs with the arguments, so storing
  // them would record an edit that had no effect.
  if (!args.proposedAction) {
    throw new DomainError(
      'APPROVAL_INVALID_EDIT',
      'This approval proposes no action, so it takes no edited arguments.'
    );
  }
  if (typeof editedArguments !== 'object' || Array.isArray(editedArguments)) {
    throw new DomainError(
      'APPROVAL_INVALID_EDIT',
      'edited arguments must be a JSON object.'
    );
  }
};

/**
 * Checks an edit against the tool's own `parameters` schema.
 *
 * The proposed arguments were composed by a model against that schema; an edit
 * replaces them wholesale and nothing downstream re-reads it — `callTool` uses
 * `parameters` only to coerce preset values. So without this an approver could
 * approve arguments the tool's author declared impossible, and the failure
 * would surface at the target instead of at the edit.
 *
 * Scoped to the approval's own project, and silent where there is nothing to
 * check against: a proposal naming a tool that no longer exists, a tool that
 * declares no schema, or a schema ajv cannot compile. A native tool has no row;
 * the route checks its edit through `nativeProposalEditError`.
 */
const assertEditMatchesToolSchema = async (args: {
  editedArguments?: object | null;
  proposedAction: ProposedAction | undefined;
  projectId: number;
}): Promise<void> => {
  const toolId = args.proposedAction?.toolId;
  if (args.editedArguments == null || !toolId) return;

  const tool = await toolReferences.find({
    id: toolId,
    projectId: args.projectId,
    reach: 'project',
  });
  if (!isPlainObject(tool?.parameters)) return;

  const validate = compileJsonSchema(tool.parameters);
  if (!validate || validate(args.editedArguments)) return;

  throw new DomainError(
    'APPROVAL_INVALID_EDIT',
    `edited arguments do not satisfy the tool's parameters schema: ${describeSchemaErrors(validate.errors)}`
  );
};

/**
 * Writes a decision only while the item is still `pending` and unexpired, so
 * of concurrent decisions exactly one resumes the producer; a loser gets the
 * error its re-read state calls for. Every resolution crosses the item's
 * `resolver_kinds` here.
 */
const claimResolution = async (args: {
  item: ApprovalInstance;
  verb: string;
  resolvedBy: RequestPrincipal;
  fields: {
    status: 'approved' | 'rejected';
    editedArguments?: object | null;
    resolutionReason?: string;
  };
}): Promise<void> => {
  assertResolverAdmitted({
    approvalId: args.item.publicId,
    resolverKinds: declaredResolverKinds(args.item.resolverKinds),
    resolvedBy: args.resolvedBy,
  });
  const now = new Date();
  const fields = {
    ...args.fields,
    ...principalColumns({ prefix: 'resolvedBy', principal: args.resolvedBy }),
  };
  const [claimed] = await db.ApprovalItem.update(fields, {
    where: {
      id: args.item.id,
      status: 'pending',
      expiresAt: { [Op.gt]: now },
    },
  });
  if (claimed === 1) return;

  const current = await findApprovalOrThrow(args.item.publicId);
  assertResolvable(current);
  // Still pending, so the guard refused it for its deadline.
  await expireApprovalIfDue({ id: current.publicId, now });
  throw new DomainError(
    'APPROVAL_EXPIRED',
    `Approval '${current.publicId}' has expired and cannot be ${args.verb}.`
  );
};

/**
 * Re-fetches the resolved item with all provenance includes, emits the given
 * lifecycle event, and returns the mapped item plus its decision output.
 */
const finalizeResolution = async (args: {
  id: string;
  projectId: number;
  eventType: NaturaliEngineEventTypeFor<'approval'>;
  toolContext?: Record<string, string>;
}): Promise<{ item: MappedApproval; decision: DecisionOutput }> => {
  const refreshed = await findApprovalOrThrow(args.id);
  const mapped = mapApproval(refreshed);
  const decision = buildDecisionOutput(mapped);
  await emitApprovalEvent({
    type: args.eventType,
    item: mapped,
    projectId: args.projectId,
  });
  await notifyResume(mapped, decision, args.toolContext);
  return { item: mapped, decision };
};

/**
 * Approves an item, optionally replacing the proposed arguments
 * (edit-then-approve). Re-checks expiry at decision time to close the
 * sweep-vs-approve race: an item past `expiresAt` is expired and rejected with
 * `APPROVAL_EXPIRED` rather than executed. Edited arguments must be a JSON
 * object and must satisfy the tool's own `parameters` schema.
 *
 * Whether the approver may compose this call at all is the route's to answer —
 * it is the layer that holds the caller's identity.
 */
export const approveApproval = async (args: {
  id: string;
  editedArguments?: object | null;
  resolvedBy: RequestPrincipal;
  toolContext?: Record<string, string>;
}): Promise<{ item: MappedApproval; decision: DecisionOutput }> => {
  log(
    'approveApproval: id=%s edited=%s',
    args.id,
    args.editedArguments != null
  );
  const item = await findApprovalOrThrow(args.id);
  assertResolvable(item);
  await assertNotExpiredOrExpire(item, 'approved');
  assertValidEditedArgs({
    editedArguments: args.editedArguments,
    proposedAction: item.proposedAction as ProposedAction | undefined,
  });
  // The approved action runs outside any generation, so nothing would stamp
  // the server's identity over a forged `session_id`; strip it here.
  const toolContext = sanitizeCallerToolContext(args.toolContext);
  await assertEditMatchesToolSchema({
    editedArguments: args.editedArguments,
    proposedAction: item.proposedAction as ProposedAction | undefined,
    projectId: item.projectId,
  });

  await claimResolution({
    item,
    verb: 'approved',
    resolvedBy: args.resolvedBy,
    fields: {
      status: 'approved',
      editedArguments: args.editedArguments ?? null,
    },
  });

  return finalizeResolution({
    id: args.id,
    projectId: item.projectId,
    eventType: APPROVAL_EVENT_TYPES.approved,
    toolContext,
  });
};

/**
 * Rejects an item. A reason is required and preserved on the item — it (and any
 * edit diff) is the raw material of the learned-rules feedback loop.
 */
export const rejectApproval = async (args: {
  id: string;
  reason: string;
  resolvedBy: RequestPrincipal;
}): Promise<{ item: MappedApproval; decision: DecisionOutput }> => {
  log('rejectApproval: id=%s', args.id);
  if (!args.reason || args.reason.trim() === '') {
    throw new DomainError(
      'APPROVAL_REASON_REQUIRED',
      'A reason is required when rejecting an approval.'
    );
  }

  const item = await findApprovalOrThrow(args.id);
  assertResolvable(item);
  await assertNotExpiredOrExpire(item, 'rejected');

  await claimResolution({
    item,
    verb: 'rejected',
    resolvedBy: args.resolvedBy,
    fields: {
      status: 'rejected',
      resolutionReason: args.reason,
    },
  });

  return finalizeResolution({
    id: args.id,
    projectId: item.projectId,
    eventType: APPROVAL_EVENT_TYPES.rejected,
  });
};
