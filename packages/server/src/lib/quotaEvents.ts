import type { AuditIntent } from '@ttoss/audit';
import createDebug from 'debug';

import type { db } from '../db';
import {
  beginSystemAudited,
  completeSystemAudited,
  type SystemAuditEntry,
} from './auditor';
import type { PricingCoverage } from './costEnforceability';
import { resolveProjectPublicId } from './eventBus';
import { fileException } from './exceptions';
import { loggableError } from './loggableError';
import { getQuota } from './quotas';
import { emitLoadedRecordEvent } from './recordEvents';

const log = createDebug('naturali-engine:quotas');

// Fired on the first breach within a window, in both modes: a `monitor` quota
// fires this and nothing else, an `enforce` one fires it alongside the 429.
export const QUOTA_EXCEEDED_EVENT = 'quotas.exceeded';

type QuotaInstance = InstanceType<(typeof db)['Quota']>;

/**
 * Files a `quota_unpriced` exception for a `cost_usd` quota whose window metered
 * usage no price row covered.
 *
 * Such a cap aggregates less than was actually spent, so it under-enforces or —
 * when nothing at all was priced — can never breach: the cap looks healthy
 * through the API while protecting a fraction of what it claims to. That is the
 * one case where a quota fails *open* silently, so it is surfaced for triage
 * rather than logged. The exceptions queue is the right home — it already
 * carries severity, an `exceptions.created` webhook, and an acknowledge/resolve
 * lifecycle.
 *
 * **A partly-priced window files the same item as a blacked-out one**.
 * The fix is identical — price the rows in `unpricedRows` — and the refusal is
 * the only thing the two shapes differ on, so a separate kind would split one
 * degraded cap across two triage items and halve the occurrence count that says
 * how many generations ran under it.
 *
 * Deduped on the quota (not the window): "this cap is not measuring what it
 * caps" is one issue to triage, and the occurrence count then reads as how many
 * generations ran under it. Once resolved, a later recurrence files a fresh
 * item.
 */
export const reportUnpricedCostQuota = async (args: {
  quota: QuotaInstance;
  coverage: PricingCoverage;
}): Promise<void> => {
  const { quota, coverage } = args;

  log(
    'reportUnpricedCostQuota: quota=%s window=%s metered=%d unpricedEvents=%d unpricedRows=%d',
    quota.publicId,
    quota.window,
    coverage.meteredEventCount,
    coverage.unpricedEventCount,
    coverage.unpricedRows.length
  );

  await fileException({
    projectId: quota.projectId,
    kind: 'quota_unpriced',
    title: `Cost quota ${quota.publicId} cannot be enforced: the window metered usage no price row covered`,
    dedupKey: `quota_unpriced:${quota.publicId}`,
    detail: {
      quotaId: quota.publicId,
      metric: quota.metric,
      scope: quota.scope,
      scopeRef: quota.scopeRef,
      meterType: quota.meterType,
      window: quota.window,
      limit: Number(quota.limit),
      meteredEventCount: coverage.meteredEventCount,
      unpricedEventCount: coverage.unpricedEventCount,
      // Which price rows are missing — the operator's next question, and what a
      // count alone leaves them hunting for.
      unpricedRows: coverage.unpricedRows,
    },
  });
};

const monitorBreachEntry = (args: {
  quota: QuotaInstance;
  windowKey: string;
  observedValue: number;
  projectPublicId: string;
}): SystemAuditEntry => {
  const { quota } = args;
  return {
    projectId: quota.projectId,
    projectPublicId: args.projectPublicId,
    action: 'quotas:MonitorBreach',
    resourceType: 'quota',
    resourceId: quota.publicId,
    detail: {
      kind: 'quota_monitor_breach',
      metric: quota.metric,
      scope: quota.scope,
      scopeRef: quota.scopeRef,
      meterType: quota.meterType,
      window: quota.window,
      windowKey: args.windowKey,
      limit: Number(quota.limit),
      observedValue: args.observedValue,
    },
  };
};

/**
 * Fires `quotas.exceeded` once per window. A `monitor` breach never blocks, so
 * its audit entry is its only durable trace beyond the webhook: its intent is
 * stored before the window is marked fired. When it cannot be, nothing is
 * marked and the next breaching request fires again. `enforce` breaches
 * surface as the `429` the audit middleware records.
 */
export const fireQuotaExceeded = async (args: {
  quota: QuotaInstance;
  windowKey: string;
  observedValue: number;
  now: Date;
}): Promise<void> => {
  const { quota } = args;
  if (quota.firedWindowKey === args.windowKey) return;

  const projectPublicId = await resolveProjectPublicId({
    projectId: quota.projectId,
  });
  const auditEntry =
    quota.mode === 'monitor'
      ? monitorBreachEntry({ ...args, projectPublicId })
      : null;
  let intent: AuditIntent | null = null;
  if (auditEntry) {
    try {
      intent = await beginSystemAudited(auditEntry);
    } catch (error) {
      log('fireQuotaExceeded: breach not audited %o', loggableError(error));
      return;
    }
  }

  await quota.update({ firedWindowKey: args.windowKey, lastFiredAt: args.now });

  log(
    'fireQuotaExceeded: quota=%s scope=%s metric=%s window=%s mode=%s value=%d',
    quota.publicId,
    quota.scope,
    quota.metric,
    quota.window,
    quota.mode,
    args.observedValue
  );

  await emitLoadedRecordEvent({
    type: QUOTA_EXCEEDED_EVENT,
    projectId: quota.projectId,
    projectPublicId,
    resourceType: 'quota',
    resourceId: quota.publicId,
    load: () => {
      return getQuota({ id: quota.publicId });
    },
    facts: { window_key: args.windowKey, observed_value: args.observedValue },
    place: () => {
      return {};
    },
    timestamp: args.now.toISOString(),
  });

  if (intent && auditEntry) {
    await completeSystemAudited({
      intent,
      entry: auditEntry,
      outcome: 'success',
    });
  }
};
