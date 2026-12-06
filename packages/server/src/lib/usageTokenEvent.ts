import {
  generatePublicId,
  PUBLIC_ID_PREFIXES,
} from '@naturali/engine-postgresdb';
import type { LanguageModelUsage } from 'ai';

import { db } from '../db';
import { getEffectivePrice } from './priceBook';
import {
  buildTokenComponents,
  computeComponentCostUsd,
  type TokenComponent,
} from './priceCompute';
import { insertUsageEvent } from './usageEventWrite';
import type { UsageTokens } from './usageTotals';
import { readReportedUsage } from './usageTotals';

/**
 * The shared primitives every `llm_tokens` event goes through: normalizing the
 * provider's reported usage, pricing each component at write time, and the
 * atomic idempotent insert. Both writers in `usageRecording.ts` — the
 * generation path and the generation-less completion path — build on these, so
 * a metered call is priced and persisted identically wherever it came from.
 */

/** Normalizes an AI SDK `LanguageModelUsage` into the five token counts. */
export const extractUsageTokens = (
  usage: LanguageModelUsage | undefined
): UsageTokens => {
  return readReportedUsage(usage);
};

/** The components that price against `input_tokens` when they have no row. */
const CACHE_COMPONENTS = new Set(['cached_tokens', 'cache_write_tokens']);

export type PricedComponent = TokenComponent & {
  unitPrice: string | null;
  costUsd: string | null;
  priceId: number | null;
};

// Priced at write time from the row effective now, most-specific first:
// provider instance → project + slug → global. Both cache dimensions fall back
// to the `input_tokens` rate — no discount on a read, no surcharge on a write —
// so an unpriced cache column meters at the plain input rate rather than
// silently at zero, which would understate `cost_usd` without ever showing a
// gap.
const priceComponent = async (args: {
  component: TokenComponent;
  provider: string;
  model: string;
  aiProviderId: number | null;
  projectId: number;
  at: Date;
}): Promise<PricedComponent> => {
  if (!args.component.billable) {
    return { ...args.component, unitPrice: null, costUsd: null, priceId: null };
  }

  const lookup = {
    provider: args.provider,
    model: args.model,
    aiProviderId: args.aiProviderId,
    projectId: args.projectId,
    at: args.at,
  };
  let price = await getEffectivePrice({
    ...lookup,
    component: args.component.component,
  });
  if (!price && CACHE_COMPONENTS.has(args.component.component)) {
    price = await getEffectivePrice({ ...lookup, component: 'input_tokens' });
  }

  const unitPrice = price ? Number(price.unitPrice) : null;
  return {
    ...args.component,
    unitPrice: price ? String(price.unitPrice) : null,
    costUsd: computeComponentCostUsd({
      quantity: args.component.quantity,
      unitPrice,
    }),
    priceId: price?.id ?? null,
  };
};

/**
 * Prices an already-decomposed component list at one instant, so every
 * component of one call reads the same effective row.
 */
const priceComponents = (args: {
  components: TokenComponent[];
  provider: string;
  aiProviderId: number | null;
  model: string;
  projectId: number;
}): Promise<PricedComponent[]> => {
  const at = new Date();
  return Promise.all(
    args.components.map((component) => {
      return priceComponent({
        component,
        provider: args.provider,
        model: args.model,
        aiProviderId: args.aiProviderId,
        projectId: args.projectId,
        at,
      });
    })
  );
};

export const priceTokenComponents = (args: {
  tokens: UsageTokens;
  provider: string;
  aiProviderId: number | null;
  model: string;
  projectId: number;
}): Promise<PricedComponent[]> => {
  return priceComponents({
    ...args,
    components: buildTokenComponents(args.tokens),
  });
};

// All nullable but the project: a chat or memory store completion has no Generation
// row behind it and still meters identically. `actorId`/`sessionId` are set
// only where an end user is behind the call, frozen at write time like `cost_usd`.
export type TokenEventAttribution = {
  projectId: number;
  orchestrationRunId: number | null;
  nodeId: string | null;
  agentId: number | null;
  generationId: number | null;
  // Required beside `generationId`: the FK nulls when the generation is
  // deleted, and this is what `totals.distinct.generations` counts.
  generationPublicId: string | null;
  traceId: number | null;
  actorId: number | null;
  sessionId: number | null;
  aiProviderId: number | null;
  triggerId: string | null;
  actionId: string | null;
  // What an embedding event embedded; null on every other event.
  documentId: number | null;
  memoryStoreId: number | null;
  /** The project owning the agent, when the turn ran another project's. */
  publisherProjectId: number | null;
  /**
   * The workload behind the spend when it is not production traffic (`eval`,
   * `eval_judge`); `null` for ordinary traffic. Required rather than optional so
   * a new metering call site has to say which it is instead of defaulting into
   * production spend.
   */
  source: string | null;
};

/**
 * Atomic + idempotent on the resolved key: a replayed completion (or a replayed
 * orchestration node) finds the event already present and writes nothing,
 * instead of double counting. Returns whether the event was newly created, so
 * the caller can fire threshold evaluation exactly once per real write.
 */
export const persistTokenEvent = async (args: {
  attribution: TokenEventAttribution;
  idempotencyKey: string;
  provider: string;
  model: string;
  priced: PricedComponent[];
  costUsd: string | null;
}): Promise<boolean> => {
  const { attribution } = args;
  return db.sequelize.transaction(async (transaction) => {
    const [event, created] = await insertUsageEvent({
      defaults: {
        projectId: attribution.projectId,
        orchestrationRunId: attribution.orchestrationRunId,
        nodeId: attribution.nodeId,
        agentId: attribution.agentId,
        generationId: attribution.generationId,
        generationPublicId: attribution.generationPublicId,
        traceId: attribution.traceId,
        actorId: attribution.actorId,
        sessionId: attribution.sessionId,
        aiProviderId: attribution.aiProviderId,
        triggerId: attribution.triggerId,
        actionId: attribution.actionId,
        documentId: attribution.documentId,
        memoryStoreId: attribution.memoryStoreId,
        publisherProjectId: attribution.publisherProjectId,
        source: attribution.source,
        meterType: 'llm_tokens',
        provider: args.provider,
        model: args.model,
        costUsd: args.costUsd,
        idempotencyKey: args.idempotencyKey,
      },
      transaction,
    });

    if (!created) return false;

    await db.UsageComponent.bulkCreate(
      args.priced.map((component) => {
        return {
          publicId: generatePublicId(PUBLIC_ID_PREFIXES.usageComponent),
          usageEventId: event.id,
          component: component.component,
          quantity: String(component.quantity),
          unit: component.unit,
          billable: component.billable,
          unitPrice: component.unitPrice,
          costUsd: component.costUsd,
          priceId: component.priceId,
        };
      }),
      { transaction }
    );
    return true;
  });
};
