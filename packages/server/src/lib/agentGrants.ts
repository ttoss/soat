import type { PolicyDocument } from './iam';
import { isPlainObject } from './plainObject';
import { parseBound } from './principalBound';
import {
  agentGrant,
  type AuthorityCap,
  type AuthorityGrant,
} from './workAuthority';

const str = (value: unknown): value is string => {
  return typeof value === 'string' && value.length > 0;
};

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

/** A `run_as: agent` grant stored with the document its turn resolved. */
export const legacyAgentGrant = (value: unknown): AuthorityGrant | null => {
  return isPlainObject(value) && value.holder === 'agent' && str(value.agent)
    ? agentGrant({ agent: value.agent, actor: null, version: null })
    : null;
};

/**
 * A `run_as: caller` agent's cap stored as a grant holding the document its
 * turn resolved: the same document, as a bound.
 */
export const legacyAgentCap = (
  value: Record<string, unknown>
): AuthorityCap | null => {
  const { grant } = value;
  if (!isPlainObject(grant) || grant.holder !== 'agent') return null;
  if (!str(grant.agent)) return null;
  const bound = parseBound({ policy: grant.policy });
  return bound && 'policy' in bound
    ? { kind: 'bound', bound, by: { type: 'agent', id: grant.agent } }
    : null;
};
