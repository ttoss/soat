import { Op } from '@ttoss/postgresdb';
import createDebug from 'debug';

import { db } from '../db';
import {
  type PricingCoverage,
  pricingCoverage,
  type UnpricedRow,
} from './costEnforceability';
import { resolveGenerationEndUser } from './generationAttribution';
import { loggableError } from './loggableError';
import { projectScopeWhere } from './projectScope';
import { quotaBreachError, type WindowedQuotaBreach } from './quotaBreach';
import { fireQuotaExceeded, reportUnpricedCostQuota } from './quotaEvents';
import type { QuotaWindow } from './quotas';
import {
  resolveOnUnpriced,
  retryAfterSeconds,
  windowKeyFor,
  windowResetsAt,
  windowStartsAt,
} from './quotas';

const log = createDebug('naturali-engine:quotas');

export type { UnpricedRow };
// The breach vocabulary and its response body live in `quotaBreach.ts`;
// re-exported here so every enforcement point keeps reaching them through the
// module it already imports.
export {
  type QuotaBreach,
  quotaBreachError,
  type QuotaBreachReason,
  type WindowedQuotaBreach,
} from './quotaBreach';

type QuotaInstance = InstanceType<(typeof db)['Quota']>;

/** The events one quota evaluation is about: a project, a window, and its scope narrowing. */
type WindowScope = {
  projectId: number;
  agentId: number | null;
  actorId: number | null;
  /** The meter a `cost_usd` cap answers for; null is every meter. */
  meterType: string | null;
  windowStart: Date;
};

const windowScopeWhere = (
  args: WindowScope
): Record<string | symbol, unknown> => {
  const where: Record<string | symbol, unknown> = {
    projectId: args.projectId,
    createdAt: { [Op.gte]: args.windowStart },
  };
  if (args.agentId != null) where.agentId = args.agentId;
  if (args.actorId != null) where.actorId = args.actorId;
  if (args.meterType != null) where.meterType = args.meterType;
  return where;
};

// Which scope to report when several quotas breach at once — the most specific
// wins. `actor` outranks `agent` because it names one end user, the most
// actionable thing to tell a caller who was just blocked.
const scopeRank = (scope: string): number => {
  if (scope === 'actor') return 4;
  if (scope === 'agent') return 3;
  if (scope === 'api_key') return 2;
  return 1;
};

/**
 * Atomically increments (upserting on first hit) the counter for one
 * `(quota, window)` and returns the new count. A single statement is both the
 * increment and the check — no read-then-write race. Correct across replicas
 * because the composite primary key serializes conflicting upserts in Postgres.
 */
const incrementCounter = async (args: {
  quotaId: number;
  windowKey: string;
  now: Date;
}): Promise<number> => {
  // Postgres `sequelize.query` returns `[rows, metadata]`; the RETURNING clause
  // puts the new count in `rows`.
  const [rows] = await db.sequelize.query(
    `INSERT INTO "quota_window_counters" ("quota_id", "window_key", "count", "updated_at")
     VALUES (:quotaId, :windowKey, 1, :now)
     ON CONFLICT ("quota_id", "window_key")
     DO UPDATE SET "count" = "quota_window_counters"."count" + 1, "updated_at" = :now
     RETURNING "count"`,
    {
      replacements: {
        quotaId: args.quotaId,
        windowKey: args.windowKey,
        now: args.now,
      },
    }
  );

  // The upsert always returns exactly one row (the inserted or updated
  // counter), so `rows[0]` is guaranteed present.
  const returned = rows as Array<{ count: string | number }>;
  const count = Number(returned[0].count);

  // On the first hit of a new window, opportunistically garbage-collect this
  // quota's expired windows — fixed windows never count a stale key again.
  if (count === 1) {
    await db.sequelize.query(
      `DELETE FROM "quota_window_counters"
       WHERE "quota_id" = :quotaId AND "window_key" <> :windowKey`,
      {
        replacements: { quotaId: args.quotaId, windowKey: args.windowKey },
      }
    );
  }

  return count;
};

// Builds the QuotaBreach attribution record for a breached windowed quota.
const buildBreach = (args: {
  quota: QuotaInstance;
  window: QuotaWindow;
  now: Date;
  reason: WindowedQuotaBreach['reason'];
  unpricedRows?: UnpricedRow[];
}): WindowedQuotaBreach => {
  const resetsAt = windowResetsAt({ window: args.window, now: args.now });
  return {
    quotaId: args.quota.publicId,
    scope: args.quota.scope,
    scopeRef: args.quota.scopeRef,
    metric: args.quota.metric,
    window: args.quota.window,
    limit: Number(args.quota.limit),
    resetsAt,
    retryAfter: retryAfterSeconds({ resetsAt, now: args.now }),
    reason: args.reason,
    ...(args.unpricedRows ? { unpricedRows: args.unpricedRows } : {}),
  };
};

// Increments one request quota's window counter, fires `quotas.exceeded` on the
// first breach per window (both modes), and returns the breach only when it is
// an `enforce` quota (so a `monitor` breach fires the webhook but never blocks).
const evaluateRequestQuota = async (args: {
  quota: QuotaInstance;
  now: Date;
}): Promise<WindowedQuotaBreach | null> => {
  const { quota, now } = args;
  const window = quota.window as QuotaWindow;
  const windowKey = windowKeyFor({ window, now });
  const count = await incrementCounter({
    quotaId: (quota as unknown as { id: number }).id,
    windowKey,
    now,
  });

  if (count <= Number(quota.limit)) return null;

  await fireQuotaExceeded({ quota, windowKey, observedValue: count, now });
  return quota.mode === 'enforce'
    ? buildBreach({ quota, window, now, reason: 'limit_exceeded' })
    : null;
};

/**
 * Every request reaching the middleware increments the counter of every
 * matching quota, including requests that will be rejected. Both modes are
 * evaluated: a breach fires the `quotas.exceeded` webhook once per window
 * either way, but only `enforce` breaches are returned (and block with 429).
 * Returns the most specific `enforce` breach, or `null`.
 *
 * Matching (`requests` metric): a `project`-scope quota applies to every key in
 * the project; an `api_key`-scope quota to all keys (null ref) or the one named.
 *
 * `apiKeyPublicId: null` admits work that arrived on no API key — an event
 * trigger the bus starts in-process. Only `project`-scope quotas match then: an
 * `api_key`-scope quota is a cap on *a credential*, and counting a keyless
 * admission against it would charge every key for traffic none of them sent.
 */
export const evaluateRequestQuotas = async (args: {
  projectId: number;
  apiKeyPublicId: string | null;
}): Promise<WindowedQuotaBreach | null> => {
  const now = new Date();

  const quotas = (await db.Quota.findAll({
    where: { projectId: args.projectId, metric: 'requests' },
  })) as QuotaInstance[];

  const matching = quotas.filter((quota) => {
    if (quota.scope === 'project') return quota.scopeRef == null;
    if (quota.scope === 'api_key') {
      if (args.apiKeyPublicId === null) return false;
      return quota.scopeRef == null || quota.scopeRef === args.apiKeyPublicId;
    }
    return false; // agent scope never matches the requests metric
  });

  const breaches: WindowedQuotaBreach[] = [];
  for (const quota of matching) {
    const breach = await evaluateRequestQuota({ quota, now });
    if (breach) breaches.push(breach);
  }

  if (breaches.length === 0) return null;

  breaches.sort((a, b) => {
    return scopeRank(b.scope) - scopeRank(a.scope);
  });
  return breaches[0];
};

// ── Token / cost pre-generation check (Phase 2) ──────────────────────────────

// Tokens are measured in this unit; a `tokens` quota sums the billable
// token-unit component quantities (uncached input + output + cached), excluding
// the non-billable `reasoning_tokens` detail so it is never double counted.
const TOKEN_UNIT = 'token';

/**
 * Metered events a window must hold — all of them unpriced — before a `block`
 * posture refuses. One or two all-unpriced events at the start of a window are
 * indistinguishable from ordering noise in a mostly-priced project; three in a
 * row with nothing priced is a blackout. The `quota_unpriced` exception is not
 * gated on this, so the triage item always precedes the refusal.
 */
export const UNPRICED_BLACKOUT_MIN_EVENTS = 3;

/**
 * The outcome of aggregating one window. `total` is the value compared to the
 * limit; `coverage` is meaningful only for `cost_usd` and says how much of the
 * window's AI usage the total actually accounts for — a `blackedOut` window
 * cannot be enforced at all, a partly-priced one is enforced on a figure that
 * understates real spend.
 */
type WindowAggregate = {
  total: number;
  coverage: PricingCoverage;
};

// A window with no pricing dependency to report: the `tokens` metric, whose
// quantities are always recorded.
const FULLY_MEASURED: PricingCoverage = {
  meteredEventCount: 0,
  unpricedEventCount: 0,
  hasUnpricedUsage: false,
  blackedOut: false,
  unpricedRows: [],
};

/**
 * Sums a `tokens` / `cost_usd` metric over the current fixed window from
 * `UsageEvent` (and its component rows for tokens). Optionally scoped to one
 * agent. Aggregating the meter at check time — rather than keeping a separate
 * counter — is what keeps quotas and metering from ever disagreeing.
 */
const aggregateGenerationMetric = async (args: {
  metric: 'tokens' | 'cost_usd';
  projectId: number;
  agentId: number | null;
  actorId: number | null;
  meterType: string | null;
  windowStart: Date;
}): Promise<WindowAggregate> => {
  const where = windowScopeWhere(args);

  if (args.metric === 'cost_usd') {
    // The components ride along on the one read: `costEnforceability` reads the
    // pricing gap per component, and a second query for them could select a
    // different set of rows than the total was summed from.
    const events = await db.UsageEvent.findAll({
      where,
      attributes: ['costUsd', 'meterType', 'source', 'provider', 'model'],
      include: [
        {
          model: db.UsageComponent,
          as: 'components',
          attributes: ['component', 'quantity', 'billable', 'costUsd'],
        },
      ],
    });
    return {
      // Every priced meter the quota's scope admits is real spend and belongs
      // under the cap — platform included, unless the quota named one meter.
      total: events.reduce((sum, event) => {
        return event.costUsd == null ? sum : sum + Number(event.costUsd);
      }, 0),
      // Read from the same rows the total summed, so a quota scoped to a
      // platform meter reports no coverage at all rather than a verdict on AI
      // usage it does not measure: `countsTowardPricingVerdict` keeps those
      // events out in both directions, and an empty set is not a blackout.
      coverage: pricingCoverage(events),
    };
  }

  const events = await db.UsageEvent.findAll({
    where,
    attributes: ['id'],
    include: [
      {
        model: db.UsageComponent,
        as: 'components',
        attributes: ['quantity', 'unit', 'billable'],
      },
    ],
  });
  return {
    total: events.reduce((sum, event) => {
      const components = event.components ?? [];
      return (
        sum +
        components.reduce((componentSum, component) => {
          const counts = component.unit === TOKEN_UNIT && component.billable;
          return componentSum + (counts ? Number(component.quantity) : 0);
        }, 0)
      );
    }, 0),
    coverage: FULLY_MEASURED,
  };
};

/**
 * What an `enforce` cost cap does over a window it cannot measure at all.
 *
 * Refusing is the point: a cap that cannot measure the spend it caps must not
 * wave it through, which is the fail-open the cap exists to prevent. But a
 * fresh window's first event landing on the one unpriced model of a
 * mostly-priced project must not stop it at every window boundary, so the
 * refusal waits for a real blackout while the triage item files from the first
 * event — an operator sees the dead cap before a caller is stopped by it.
 *
 * Only a **blackout** reaches here. A partly-priced window is reported and then
 * enforced on its priced total: refusing on a ratio makes a cost cap
 * unrecoverable, since the refusal blocks the very generation that would land
 * the first priced event.
 *
 * `on_unpriced: "allow"` is the operator's opt-out, recorded on the quota
 * itself; `monitor` observes and never blocks, here as everywhere.
 */
const blackoutBreach = (args: {
  quota: QuotaInstance;
  window: QuotaWindow;
  now: Date;
  coverage: PricingCoverage;
}): WindowedQuotaBreach | null => {
  const { quota } = args;
  const refuses =
    quota.mode === 'enforce' &&
    resolveOnUnpriced(quota.onUnpriced) === 'block' &&
    args.coverage.unpricedEventCount >= UNPRICED_BLACKOUT_MIN_EVENTS;
  if (!refuses) return null;
  return buildBreach({
    quota,
    window: args.window,
    now: args.now,
    reason: 'unpriced_usage',
    unpricedRows: args.coverage.unpricedRows,
  });
};

// Fires `quotas.exceeded` once per window in both modes, but returns the breach
// only for `enforce` — a `monitor` breach webhooks without blocking.
const evaluateGenerationQuota = async (args: {
  quota: QuotaInstance;
  agentInternalId: number | null;
  actorInternalId: number | null;
  projectId: number;
  now: Date;
}): Promise<WindowedQuotaBreach | null> => {
  const { quota, now } = args;
  const window = quota.window as QuotaWindow;
  const scopeToAgent = quota.scope === 'agent' && quota.scopeRef != null;
  // Actor scope always narrows to the generation's own actor, ref'd or not:
  // a null-ref actor quota is one budget *per* actor, not one shared budget
  // (see `evaluateGenerationQuotas`). Matching guarantees an actor is present.
  const scopeToActor = quota.scope === 'actor';
  const scope: WindowScope = {
    projectId: args.projectId,
    agentId: scopeToAgent ? args.agentInternalId : null,
    actorId: scopeToActor ? args.actorInternalId : null,
    meterType: quota.meterType,
    windowStart: windowStartsAt({ window, now }),
  };
  const { total, coverage } = await aggregateGenerationMetric({
    metric: quota.metric as 'tokens' | 'cost_usd',
    ...scope,
  });

  // The triage item files from the first unpriced row, whatever else the window
  // priced: a cap enforced on part of its window is not measuring what it caps,
  // and nothing else reports that. It is the whole of the answer for a
  // partly-priced window — the refusal below is a blackout's alone.
  if (coverage.hasUnpricedUsage) {
    await reportUnpricedCostQuota({ quota, coverage });
  }

  // A cost cap over an entirely unpriced window aggregates to 0, so the limit
  // comparison below can never fire however much was actually spent. Below the
  // blackout threshold the aggregate is 0 by construction, so falling through
  // would pass anyway — returning here just says so explicitly.
  if (coverage.blackedOut) {
    return blackoutBreach({ quota, window, now, coverage });
  }

  if (total < Number(quota.limit)) return null;

  await fireQuotaExceeded({
    quota,
    windowKey: windowKeyFor({ window, now }),
    observedValue: total,
    now,
  });
  return quota.mode === 'enforce'
    ? buildBreach({ quota, window, now, reason: 'limit_exceeded' })
    : null;
};

const evaluateSpendQuotas = async (args: {
  projectId: number;
  agent: { id: number; publicId: string } | null;
  actor: { id: number; publicId: string } | null;
}): Promise<WindowedQuotaBreach | null> => {
  const now = new Date();
  const { projectId, agent, actor } = args;

  const quotas = (await db.Quota.findAll({
    where: { projectId, metric: ['tokens', 'cost_usd'] },
  })) as QuotaInstance[];

  const matching = quotas.filter((quota) => {
    if (quota.scope === 'project') return quota.scopeRef == null;
    if (quota.scope === 'agent') {
      if (!agent) return false;
      return quota.scopeRef == null || quota.scopeRef === agent.publicId;
    }
    if (quota.scope === 'actor') {
      if (!actor) return false;
      return quota.scopeRef == null || quota.scopeRef === actor.publicId;
    }
    return false; // api_key token/cost is never aggregatable
  });

  const breaches: WindowedQuotaBreach[] = [];
  for (const quota of matching) {
    const breach = await evaluateGenerationQuota({
      quota,
      agentInternalId: agent?.id ?? null,
      actorInternalId: actor?.id ?? null,
      projectId,
      now,
    });
    if (breach) breaches.push(breach);
  }

  if (breaches.length === 0) return null;

  breaches.sort((a, b) => {
    return scopeRank(b.scope) - scopeRank(a.scope);
  });
  return breaches[0];
};

/**
 * The pre-generation token/cost check: the current window aggregate for every
 * matching `tokens`/`cost_usd` quota against its limit. A breach fires the
 * `quotas.exceeded` webhook once per window regardless of mode, but only
 * `enforce` breaches block the new generation with `QUOTA_EXCEEDED`. In-flight
 * generations are never inspected — their tokens are already spent — so a
 * budget may overshoot by at most one generation.
 *
 * Matching: a `project`-scope quota aggregates the whole project; an `agent`
 * scope aggregates that agent, or the whole project with a null ref.
 * `api_key`-scope token/cost quotas are rejected at create time and skipped
 * defensively here, since usage events carry no api-key attribution.
 *
 * **Actor scope.** The end user is the session's actor, or an actor named
 * with no session (`resolveGenerationEndUser`), so a caller cannot spend one
 * actor's budget under another's session. A generation with no end user
 * matches no actor quota; cap that traffic with a `project` quota.
 *
 * A null `scope_ref` here means **one budget per actor**, not "the whole
 * project" as it does for `agent` scope: a project-wide aggregate is already
 * what a `project` quota expresses, so pooling all actors would make the
 * combination a duplicate with a misleading name.
 */
export const evaluateGenerationQuotas = async (args: {
  agentId: string;
  projectIds?: number[];
  runProjectId?: number;
  sessionId?: string;
  actorId?: string;
}): Promise<WindowedQuotaBreach | null> => {
  // A turn run in a named project is capped by that project's quotas, whoever
  // owns the agent; the context builder settles whether it may run there.
  const agentWhere: Record<string, unknown> = { publicId: args.agentId };
  if (args.runProjectId === undefined) {
    Object.assign(
      agentWhere,
      projectScopeWhere({ projectIds: args.projectIds })
    );
  }
  const agent = await db.Agent.findOne({
    where: agentWhere,
    attributes: ['id', 'projectId', 'publicId'],
  });
  if (!agent) return null;
  const projectId = args.runProjectId ?? agent.projectId;

  // Scoped to the agent's project so an id from another tenant can never pull
  // an actor into this project's enforcement; no end user matches no actor quota.
  const { actor } = await resolveGenerationEndUser({
    projectId,
    sessionId: args.sessionId,
    actorId: args.actorId,
  });

  return evaluateSpendQuotas({
    projectId,
    agent: { id: agent.id, publicId: agent.publicId },
    actor: actor ? { id: actor.id, publicId: actor.publicId } : null,
  });
};

/**
 * The token/cost check for model spend no agent runs — a chat completion, an
 * eval judge. Only `project`-scope quotas match: an `agent` or `actor` quota
 * caps work attributed to one, and this spend is attributed to neither.
 */
export const evaluateProjectSpendQuotas = (args: {
  projectId: number;
}): Promise<WindowedQuotaBreach | null> => {
  return evaluateSpendQuotas({
    projectId: args.projectId,
    agent: null,
    actor: null,
  });
};

/**
 * Fail-open wrapper around `evaluateGenerationQuotas` for the generation path.
 * An infrastructure error during the check is logged and swallowed so the
 * generation proceeds — a quota is cost control, not authorization, so one
 * window of unmetered spend beats blocking every generation on a DB blip.
 */
export const checkGenerationQuota = async (args: {
  agentId: string;
  projectIds?: number[];
  runProjectId?: number;
  sessionId?: string;
  actorId?: string;
}): Promise<WindowedQuotaBreach | null> => {
  try {
    return await evaluateGenerationQuotas(args);
  } catch (error) {
    log('checkGenerationQuota: failing open %O', loggableError(error));
    return null;
  }
};

/**
 * Refuses agentless model spend over an `enforce` token/cost budget; fails open
 * like `checkGenerationQuota`.
 */
export const assertProjectSpendWithinQuota = async (args: {
  projectId: number;
}): Promise<void> => {
  let breach: WindowedQuotaBreach | null = null;
  try {
    breach = await evaluateProjectSpendQuotas(args);
  } catch (error) {
    log('assertProjectSpendWithinQuota: failing open %O', loggableError(error));
  }
  if (breach) throw quotaBreachError(breach);
};
