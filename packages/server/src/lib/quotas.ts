import createDebug from 'debug';

import { db } from '../db';
import { DomainError } from '../errors';
import { type Page, paginatedList } from './pagination';
import { projectScopeWhere } from './projectScope';
import { validateQuotaImmutableFields } from './quotaImmutability';
import { resolveOnUnpriced, validateOnUnpriced } from './quotaPricingPosture';
import {
  isOneOf,
  QUOTA_MODES,
  type QuotaMetric,
  type QuotaScope,
  validateQuotaLimit,
  validateQuotaShape,
} from './quotaShape';
import { type QuotaWindow, windowKeyFor, windowResetsAt } from './quotaWindows';
import {
  makeResourceAccessor,
  type ResourceAccessor,
} from './resourceAccessor';
import { agentReferences } from './resourceReferences';
import { rowSrn } from './srnNames';

const log = createDebug('naturali-engine:quotas');

// Fixed-window math lives in `quotaWindows.ts`; re-exported here so the quota
// module's public surface (consumed by the middleware, enforcement, and tests)
// is unchanged.
export type { QuotaWindow } from './quotaWindows';
export {
  QUOTA_WINDOWS,
  retryAfterSeconds,
  windowKeyFor,
  windowResetsAt,
  windowStartsAt,
} from './quotaWindows';
// The immutability rule lives in `quotaImmutability.ts`; re-exported so callers
// reach it through the module's single public surface.
export {
  QUOTA_IMMUTABLE_FIELDS,
  validateQuotaImmutableFields,
} from './quotaImmutability';
// The meter scope lives in `quotaMeterScope.ts`, same arrangement.
export {
  USAGE_METER_TYPES,
  type UsageMeterType,
  validateMeterType,
} from './quotaMeterScope';
// The pricing posture lives in `quotaPricingPosture.ts`, same arrangement.
export {
  QUOTA_ON_UNPRICED,
  type QuotaOnUnpriced,
  resolveOnUnpriced,
  validateOnUnpriced,
} from './quotaPricingPosture';
// The write-shape vocabulary and rules live in `quotaShape.ts`, same
// arrangement.
export {
  QUOTA_MODES,
  type QuotaMetric,
  type QuotaMode,
  type QuotaScope,
  validateQuotaLimit,
  validateQuotaShape,
} from './quotaShape';

export type QuotaInstance = InstanceType<(typeof db)['Quota']>;

// ── Mapping ──────────────────────────────────────────────────────────────

export type CurrentUsage = {
  windowKey: string;
  count: number;
  resetsAt: Date;
} | null;

const mapQuota = (quota: QuotaInstance, currentUsage: CurrentUsage) => {
  return {
    id: quota.publicId,
    srn: rowSrn({ type: 'quota', row: quota }),
    project_id: quota.project.publicId,
    scope: quota.scope,
    scope_ref: quota.scopeRef,
    metric: quota.metric,
    window: quota.window,
    limit: Number(quota.limit),
    mode: quota.mode,
    // Null is every meter, which is also what a pre-column row carries.
    meter_type: quota.meterType,
    // Resolved for display so a pre-column row reads as the posture it is
    // actually held to; metrics with no pricing dependency stay null.
    on_unpriced:
      quota.metric === 'cost_usd' ? resolveOnUnpriced(quota.onUnpriced) : null,
    current_usage: currentUsage
      ? {
          window_key: currentUsage.windowKey,
          count: currentUsage.count,
          resets_at: currentUsage.resetsAt,
        }
      : null,
    created_at: quota.createdAt,
    updated_at: quota.updatedAt,
  };
};

const getQuotaIncludes = () => {
  return [{ model: db.Project, as: 'project' }];
};

/**
 * What a `scope_ref` must name, per entity scope. Keyed by scope so a new entry
 * in `QUOTA_SCOPES` is a type error here until its lookup is declared — a scope
 * can never silently skip the existence check. `project` is absent because it
 * takes no ref at all.
 */
const SCOPE_REF_TARGETS: Record<
  Exclude<QuotaScope, 'project'>,
  { label: string; find: (where: Record<string, unknown>) => Promise<unknown> }
> = {
  api_key: {
    label: 'an API key',
    find: (where) => {
      return db.ApiKey.findOne({ where, attributes: ['id'] });
    },
  },
  agent: {
    label: 'an agent',
    find: (where) => {
      return agentReferences.find({
        id: String(where.publicId),
        projectId: Number(where.projectId),
        reach: 'project',
      });
    },
  },
  actor: {
    label: 'an actor',
    find: (where) => {
      return db.Actor.findOne({ where, attributes: ['id'] });
    },
  },
};

/**
 * Verifies `scopeRef` names an existing api key / agent / actor in the same
 * project. A null/undefined ref (applies to all entities of the scope) is
 * always valid. `project` scope never carries a ref. Throws VALIDATION_FAILED
 * on a mismatch.
 */
const assertScopeRefValid = async (args: {
  projectId: number;
  scope: QuotaScope;
  scopeRef: string | null;
}): Promise<void> => {
  if (args.scopeRef == null) return;

  if (args.scope === 'project') {
    throw new DomainError(
      'VALIDATION_FAILED',
      'scope "project" does not take a scope_ref.'
    );
  }

  const target = SCOPE_REF_TARGETS[args.scope];
  const found = await target.find({
    publicId: args.scopeRef,
    projectId: args.projectId,
  });
  if (!found) {
    throw new DomainError(
      'VALIDATION_FAILED',
      `scope_ref '${args.scopeRef}' does not reference ${target.label} in this project.`
    );
  }
};

// ── Current usage ────────────────────────────────────────────────────────

const loadCurrentUsage = async (args: {
  quota: QuotaInstance;
  now: Date;
}): Promise<CurrentUsage> => {
  // Only the `requests` metric has a counter table in Phase 1; token/cost
  // windows aggregate UsageMeter at check time (Phase 2).
  if (args.quota.metric !== 'requests') return null;

  const windowKey = windowKeyFor({
    window: args.quota.window as QuotaWindow,
    now: args.now,
  });
  const counter = await db.QuotaWindowCounter.findOne({
    where: {
      quotaId: (args.quota as unknown as { id: number }).id,
      windowKey,
    },
  });
  return {
    windowKey,
    count: counter ? Number(counter.count) : 0,
    resetsAt: windowResetsAt({
      window: args.quota.window as QuotaWindow,
      now: args.now,
    }),
  };
};

// ── CRUD ───────────────────────────────────────────────────────────────────

// The accessor's type is written out rather than inferred: `QuotaInstance` is a
// bare model instance, whose inferred accessor reaches into
// `sequelize-typescript` internals an emitted declaration cannot name (TS2883).
export const quotas: ResourceAccessor<QuotaInstance> =
  makeResourceAccessor<QuotaInstance>({
    model: () => {
      return db.Quota;
    },
    includes: getQuotaIncludes,
    label: 'Quota',
  });

const reloadWithIncludes = async (row: {
  id?: unknown;
}): Promise<QuotaInstance> => {
  return quotas.reload(row);
};

const findQuotaInstance = async (args: {
  projectIds?: number[];
  id: string;
}): Promise<QuotaInstance> => {
  return quotas.getByPublicId({ id: args.id, projectIds: args.projectIds });
};

export const createQuota = async (args: {
  projectId: number;
  scope: string;
  scopeRef?: string | null;
  metric: string;
  window: string;
  limit: unknown;
  mode?: string;
  onUnpriced?: string;
  meterType?: string | null;
}): Promise<ReturnType<typeof mapQuota>> => {
  const mode = args.mode ?? 'enforce';
  log(
    'createQuota: projectId=%d scope=%s metric=%s window=%s mode=%s',
    args.projectId,
    args.scope,
    args.metric,
    args.window,
    mode
  );

  const shapeError = validateQuotaShape({
    scope: args.scope,
    metric: args.metric,
    window: args.window,
    mode,
    limit: args.limit,
    onUnpriced: args.onUnpriced,
    meterType: args.meterType,
  });
  if (shapeError) {
    throw new DomainError('VALIDATION_FAILED', shapeError);
  }

  const scopeRef = args.scopeRef ?? null;
  await assertScopeRefValid({
    projectId: args.projectId,
    scope: args.scope as QuotaScope,
    scopeRef,
  });

  // Duplicate = pure redundancy under the all-enforce precedence rule. A quota
  // is uniquely identified by
  // (project, scope, scope_ref, metric, window, meter_type). The meter scope is
  // part of it because two caps over the same window measuring different meters
  // are two budgets, not one restated.
  const meterType = args.meterType ?? null;
  const existing = await db.Quota.findOne({
    where: {
      projectId: args.projectId,
      scope: args.scope,
      scopeRef,
      metric: args.metric,
      window: args.window,
      meterType,
    },
    attributes: ['id'],
  });
  if (existing) {
    throw new DomainError(
      'QUOTA_CONFLICT',
      'A quota with the same scope, scope_ref, metric, window, and meter_type already exists in this project.'
    );
  }

  const quota = await db.Quota.create({
    projectId: args.projectId,
    scope: args.scope,
    scopeRef,
    metric: args.metric,
    window: args.window,
    limit: String(Number(args.limit)),
    mode,
    // Stored resolved for cost caps so the posture is legible on the row
    // itself; other metrics have no pricing dependency and stay null.
    onUnpriced:
      args.metric === 'cost_usd' ? resolveOnUnpriced(args.onUnpriced) : null,
    meterType,
  });

  log('createQuota: created id=%s', quota.publicId);

  const created = await reloadWithIncludes(quota);
  return mapQuota(
    created,
    await loadCurrentUsage({ quota: created, now: new Date() })
  );
};

export const listQuotas = async (args: {
  projectIds?: number[];
  limit?: number;
  cursor?: string;
}): Promise<Page<ReturnType<typeof mapQuota>>> => {
  log('listQuotas: projectIds=%o', args.projectIds);

  const where: Record<string, unknown> = {};
  Object.assign(where, projectScopeWhere({ projectIds: args.projectIds }));

  return paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: { projectIds: args.projectIds },
    where,
    order: [['createdAt', 'DESC']],
    query: ({ where: pageWhere, limit, order }) => {
      return db.Quota.findAll({
        where: pageWhere,
        include: getQuotaIncludes(),
        order,
        limit,
      });
    },
    map: (quota) => {
      return mapQuota(quota as QuotaInstance, null);
    },
  });
};

export const getQuota = async (args: {
  projectIds?: number[];
  id: string;
}): Promise<ReturnType<typeof mapQuota>> => {
  log('getQuota: id=%s', args.id);
  const quota = await findQuotaInstance(args);
  const currentUsage = await loadCurrentUsage({ quota, now: new Date() });
  return mapQuota(quota, currentUsage);
};

export const updateQuota = async (args: {
  projectIds?: number[];
  id: string;
  limit?: unknown;
  mode?: string;
  onUnpriced?: string;
  // Immutable fields are accepted, not dropped, so a caller carrying full
  // desired state is validated here — a differing value is an error. The REST
  // route rejects them earlier via its PATCH allowlist.
  scope?: unknown;
  scopeRef?: unknown;
  metric?: unknown;
  window?: unknown;
  meterType?: unknown;
}): Promise<ReturnType<typeof mapQuota>> => {
  log('updateQuota: id=%s', args.id);

  const quota = await findQuotaInstance({
    projectIds: args.projectIds,
    id: args.id,
  });

  // Enforced before any field is written, so a rejected update leaves the quota
  // exactly as it was rather than applying `limit`/`mode` piecemeal.
  const immutableError = validateQuotaImmutableFields({
    next: {
      scope: args.scope,
      scopeRef: args.scopeRef,
      metric: args.metric,
      window: args.window,
      meterType: args.meterType,
    },
    current: {
      scope: quota.scope,
      scopeRef: quota.scopeRef,
      metric: quota.metric,
      window: quota.window,
      meterType: quota.meterType,
    },
  });
  if (immutableError) {
    log('updateQuota: rejected immutable change id=%s', args.id);
    throw new DomainError('VALIDATION_FAILED', immutableError);
  }

  const updates: Record<string, unknown> = {};

  if (args.limit !== undefined) {
    const limitError = validateQuotaLimit({
      metric: quota.metric as QuotaMetric,
      limit: args.limit,
    });
    if (limitError) {
      throw new DomainError('VALIDATION_FAILED', limitError);
    }
    const nextLimit = String(Number(args.limit));
    // The fire guard is keyed to the window alone, so a breach already fired
    // would silence breaches of the *new* limit for the rest of it — and
    // raising a breached cap is the core tuning loop, over windows that stay
    // open for weeks. A changed limit makes any later breach a distinct event.
    // `lastFiredAt` is left alone: it records when the quota genuinely fired.
    if (nextLimit !== String(Number(quota.limit))) {
      updates.firedWindowKey = null;
    }
    updates.limit = nextLimit;
  }

  if (args.mode !== undefined) {
    if (!isOneOf(QUOTA_MODES, args.mode)) {
      throw new DomainError(
        'VALIDATION_FAILED',
        `mode must be one of ${QUOTA_MODES.join(' / ')}.`
      );
    }
    updates.mode = args.mode;
  }

  if (args.onUnpriced !== undefined) {
    const onUnpricedError = validateOnUnpriced({
      metric: quota.metric as QuotaMetric,
      onUnpriced: args.onUnpriced,
    });
    if (onUnpricedError) {
      throw new DomainError('VALIDATION_FAILED', onUnpricedError);
    }
    updates.onUnpriced = args.onUnpriced;
  }

  await quota.update(updates);

  const currentUsage = await loadCurrentUsage({ quota, now: new Date() });
  return mapQuota(quota, currentUsage);
};

export const deleteQuota = async (args: {
  projectIds?: number[];
  id: string;
}): Promise<void> => {
  log('deleteQuota: id=%s', args.id);

  const quota = await findQuotaInstance({
    projectIds: args.projectIds,
    id: args.id,
  });

  // Counters are owned by the quota; drop them before the parent so no orphan
  // rows are left behind.
  await db.QuotaWindowCounter.destroy({
    where: { quotaId: (quota as unknown as { id: number }).id },
  });

  await quota.destroy();
};
