import {
  generatePublicId,
  PUBLIC_ID_PREFIXES,
} from '@naturali/engine-postgresdb';
import createDebug from 'debug';

import { db } from '../db';
import { PLATFORM_PROVIDER } from './platformProvider';
import { getEffectivePrice } from './priceBook';
import { computeComponentCostUsd } from './priceCompute';
import { insertUsageEvent, reportLostUsageEvent } from './usageEventWrite';
import { evaluateProjectThresholds } from './usageThresholds';

const log = createDebug('naturali-engine:usage');

// A platform meter type, not an AI provider. One `compute_second` component per
// event, quantified by the node's wall-clock seconds.
const COMPUTE_MODEL = 'compute-second';
const COMPUTE_COMPONENT = 'compute_second';

// Idempotent on the resolved key, so a redelivered node execution writes
// nothing. A separate namespace from `llm_tokens`, so an agent node's token and
// compute events never collide on the shared unique `idempotency_key`.
const persistComputeEvent = async (args: {
  projectId: number;
  orchestrationRunId: number | null;
  nodeId: string;
  idempotencyKey: string;
  quantitySeconds: number;
  unitPrice: string | null;
  costUsd: string | null;
  priceId: number | null;
}): Promise<boolean> => {
  return db.sequelize.transaction(async (transaction) => {
    const [event, created] = await insertUsageEvent({
      defaults: {
        projectId: args.projectId,
        orchestrationRunId: args.orchestrationRunId,
        nodeId: args.nodeId,
        agentId: null,
        generationId: null,
        traceId: null,
        // Compute execution is orchestration infrastructure: there is no end
        // user behind a node's wall-clock seconds.
        actorId: null,
        sessionId: null,
        aiProviderId: null,
        triggerId: null,
        actionId: null,
        meterType: 'compute_execution',
        provider: PLATFORM_PROVIDER,
        model: COMPUTE_MODEL,
        costUsd: args.costUsd,
        idempotencyKey: args.idempotencyKey,
      },
      transaction,
    });

    if (!created) return false;

    await db.UsageComponent.create(
      {
        publicId: generatePublicId(PUBLIC_ID_PREFIXES.usageComponent),
        usageEventId: event.id,
        component: COMPUTE_COMPONENT,
        quantity: String(args.quantitySeconds),
        unit: COMPUTE_COMPONENT,
        billable: true,
        unitPrice: args.unitPrice,
        costUsd: args.costUsd,
        priceId: args.priceId,
      },
      { transaction }
    );
    return true;
  });
};

/**
 * Writes one `compute_execution` usage event for a finished orchestration node
 * execution: a single `compute_second` component whose quantity is the node's
 * wall-clock seconds (`completedAt - startedAt`), attributed to the run + node.
 * Priced at write time from a `naturali-engine`/`compute-second` price-book row when one is
 * effective (`cost_usd = null` otherwise). Idempotent on
 * `compute:{run}:node:{node}:attempt:{n}` — a redelivered execution is a no-op.
 * Never throws: metering is an observability side effect and must not fail the
 * run it measures.
 */
export const recordComputeUsage = async (args: {
  projectId: number;
  orchestrationRunId: number | null;
  runPublicId: string;
  nodeId: string;
  attempt: number;
  startedAt: Date;
  completedAt: Date;
}): Promise<void> => {
  try {
    const quantitySeconds = Math.max(
      0,
      (args.completedAt.getTime() - args.startedAt.getTime()) / 1000
    );
    const price = await getEffectivePrice({
      provider: PLATFORM_PROVIDER,
      model: COMPUTE_MODEL,
      component: COMPUTE_COMPONENT,
      aiProviderId: null,
      projectId: args.projectId,
      at: args.completedAt,
    });
    const unitPrice = price ? Number(price.unitPrice) : null;
    const costUsd = computeComponentCostUsd({
      quantity: quantitySeconds,
      unitPrice,
    });
    const idempotencyKey = `compute:${args.runPublicId}:node:${args.nodeId}:attempt:${args.attempt}`;

    const created = await persistComputeEvent({
      projectId: args.projectId,
      orchestrationRunId: args.orchestrationRunId,
      nodeId: args.nodeId,
      idempotencyKey,
      quantitySeconds,
      unitPrice: price ? String(price.unitPrice) : null,
      costUsd,
      priceId: price?.id ?? null,
    });
    log(
      'recordComputeUsage: run=%s node=%s attempt=%d seconds=%s created=%s costUsd=%s',
      args.runPublicId,
      args.nodeId,
      args.attempt,
      quantitySeconds,
      created,
      costUsd
    );

    // A newly written compute event adds to the windowed spend, so re-evaluate
    // thresholds at the write choke point (an idempotent no-op never re-fires).
    if (created) {
      await evaluateProjectThresholds({ projectId: args.projectId });
    }
  } catch (error) {
    reportLostUsageEvent({
      recorder: 'recordComputeUsage',
      detail: `run=${args.runPublicId} node=${args.nodeId}`,
      error,
    });
  }
};
