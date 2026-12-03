import type { PolicyDocument } from './iam';
import type { AuthorityCap } from './workAuthority';

/**
 * A `run_as: caller` turn's cap: the agent's `policy_ids` its turn resolved,
 * owned by the project the work is pinned to.
 */
export const agentCap = (args: {
  agent: string;
  policy: PolicyDocument;
}): AuthorityCap => {
  return {
    kind: 'bound',
    bound: { policy: args.policy },
    by: { type: 'agent', id: args.agent },
  };
};
