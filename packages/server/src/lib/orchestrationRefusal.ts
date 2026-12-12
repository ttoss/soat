import createDebug from 'debug';

import { DomainError } from '../errors';
import { hasConditionRoute } from './orchestrationGraph';
import type { OrchestrationEdge } from './orchestrations';

const log = createDebug('naturali-engine:orchestrations');

// Each refusal an approval can end in, and the code a run fails under when no
// edge from the gated node handles it. A decision missing here never fails.
const REFUSAL_CODES = {
  rejected: 'ORCHESTRATION_APPROVAL_REJECTED',
  expired: 'ORCHESTRATION_APPROVAL_EXPIRED',
} as const;

const isRefusal = (label: string): label is keyof typeof REFUSAL_CODES => {
  return label in REFUSAL_CODES;
};

/**
 * The failure a run settles with when an approval-gated node (an `approval`
 * node or a class-C `tool` node) is refused and no `condition` edge from it
 * names that refusal. `null` when the decision is an approval or an edge
 * handles it, so the run carries on down the graph.
 */
export const unhandledRefusal = (args: {
  nodeId: string;
  decision: string;
  decisionId: string | null;
  edges: OrchestrationEdge[];
}): DomainError | null => {
  if (!isRefusal(args.decision)) return null;
  if (
    hasConditionRoute({
      nodeId: args.nodeId,
      label: args.decision,
      edges: args.edges,
    })
  ) {
    return null;
  }
  log(
    'unhandledRefusal: node=%s decision=%s decisionId=%s',
    args.nodeId,
    args.decision,
    args.decisionId
  );
  return new DomainError(
    REFUSAL_CODES[args.decision],
    `The approval for node '${args.nodeId}' was ${args.decision}, and no '${args.decision}' edge leaves the node.`,
    { decision_id: args.decisionId, node_id: args.nodeId }
  );
};
