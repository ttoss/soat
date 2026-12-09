import createDebug from 'debug';

import { DomainError } from '../errors';
import { hasConditionRoute } from './orchestrationGraph';
import type { NodeOutcome, ReservedRow } from './orchestrationIdempotency';
import type { OrchestrationEdge, OrchestrationNode } from './orchestrations';
import { toStoredErrorKeepingMessage } from './storedError';

const log = createDebug('naturali-engine:orchestrations');

/** The edge `condition` an interrupted `on_interrupted: unknown` node follows. */
export const UNKNOWN_CONDITION = 'unknown';

/**
 * Settles a `tool` node whose key a redelivery found `running`: the call may
 * or may not have taken effect, and `on_interrupted: unknown` forbids making
 * it again. The row is marked `failed` with the code; an `unknown` edge
 * routes it, and with none the run fails with the code.
 */
export const settleInterruptedNode = async (args: {
  row: ReservedRow;
  nodeId: string;
  nodeDefn: OrchestrationNode;
  edges: OrchestrationEdge[];
}): Promise<NodeOutcome> => {
  const { row, nodeId, nodeDefn } = args;
  const error = new DomainError(
    'ORCHESTRATION_NODE_OUTCOME_UNKNOWN',
    `Tool node '${nodeId}' was interrupted after it started; whether the call took effect is not known, and on_interrupted 'unknown' does not make it again.`,
    { node_id: nodeId, idempotency_key: row.idempotencyKey }
  );
  const stored = toStoredErrorKeepingMessage({
    error,
    code: 'ORCHESTRATION_NODE_OUTCOME_UNKNOWN',
  });
  const routed = hasConditionRoute({
    nodeId,
    label: UNKNOWN_CONDITION,
    edges: args.edges,
  });
  const artifact = { status: UNKNOWN_CONDITION, error: stored };
  await row.update({
    status: 'failed',
    output: routed ? artifact : null,
    error: stored,
    completedAt: new Date(),
  });
  log(
    'settleInterruptedNode: node=%s key=%s routed=%s',
    nodeId,
    row.idempotencyKey,
    routed
  );
  if (!routed) throw error;
  return {
    nodeId,
    nodeDefn,
    execResult: { kind: 'routed', nodeId, label: UNKNOWN_CONDITION, artifact },
  };
};
