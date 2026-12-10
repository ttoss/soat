import createDebug from 'debug';

import { db } from '../db';
import {
  ownedBy,
  type OwnedPolicy,
  type PolicyOwner,
  type PolicySets,
} from './iam';
import { ownedPolicies } from './organizationPolicies';
import {
  type CapCarrier,
  type GrantCarrier,
  POLICY_CARRIER_ROLES,
  type PolicyIdsCarrier,
} from './policyCarrierRoles';
import { bindPolicyVariables } from './policyVariables';
import type { PrincipalBound } from './principalBound';

const log = createDebug('naturali-engine:attachedPolicies');

/** Refuses every action: what a policy that no longer resolves allows. */
const DENY_ALL: OwnedPolicy = {
  owner: 'top',
  document: { statement: [{ effect: 'Deny', action: ['*'] }] },
};

const loadPolicies = async (publicIds: string[]) => {
  return db.Policy.findAll({
    where: { publicId: publicIds },
    include: [
      { model: db.Project, as: 'project', attributes: ['publicId'] },
      { model: db.Organization, as: 'organization', attributes: ['publicId'] },
    ],
  });
};

type Carried<C> = { carrier: C; policyIds: unknown };

/**
 * A carrier's `policy_ids` as its declared role reads them: the ids named, or
 * none, which for a grant allows nothing (`[]`) and for a cap narrows nothing
 * (`null`).
 */
export function carriedPolicyIds(args: Carried<GrantCarrier>): unknown[];
export function carriedPolicyIds(args: Carried<CapCarrier>): unknown[] | null;
export function carriedPolicyIds(
  args: Carried<PolicyIdsCarrier>
): unknown[] | null;
export function carriedPolicyIds(
  args: Carried<PolicyIdsCarrier>
): unknown[] | null {
  if (Array.isArray(args.policyIds) && args.policyIds.length > 0) {
    return args.policyIds;
  }
  return POLICY_CARRIER_ROLES[args.carrier].role === 'grant' ? [] : null;
}

type Resolving<C> = Carried<C> & { actorId: string | null | undefined };

/**
 * The policies a carrier names, each under its owner, with `${iam:ActorId}`
 * bound to the end user it acts for, read by the carrier's role
 * ({@link carriedPolicyIds}). A policy that no longer resolves allows nothing.
 */
export async function resolveCarriedPolicies(
  args: Resolving<GrantCarrier>
): Promise<OwnedPolicy[]>;
export async function resolveCarriedPolicies(
  args: Resolving<CapCarrier>
): Promise<OwnedPolicy[] | null>;
export async function resolveCarriedPolicies(
  args: Resolving<PolicyIdsCarrier>
): Promise<OwnedPolicy[] | null>;
export async function resolveCarriedPolicies(
  args: Resolving<PolicyIdsCarrier>
): Promise<OwnedPolicy[] | null> {
  const policyIds = carriedPolicyIds(args);
  if (policyIds === null) return null;
  if (policyIds.length === 0) return [];
  const publicIds = policyIds.filter((id): id is string => {
    return typeof id === 'string';
  });
  const rows = await loadPolicies(publicIds);
  if (rows.length !== new Set(policyIds).size) {
    log('resolveCarriedPolicies: %s unresolved in %o', args.carrier, policyIds);
    return [DENY_ALL];
  }
  return ownedPolicies(rows).map(({ owner, document }) => {
    return {
      owner,
      document: bindPolicyVariables({ document, actorId: args.actorId }),
    };
  });
}

/**
 * The policy sets a bound adds, each of which every request must satisfy; the
 * documents it carries itself are owned by the credential's pinned scope.
 */
export const resolveBoundSets = async (args: {
  bound: Exclude<PrincipalBound, { unbounded: true }>;
  pinned: PolicyOwner;
}): Promise<PolicySets> => {
  const { bound, pinned } = args;
  if ('policySets' in bound) {
    return bound.policySets.map((documents) => {
      return ownedBy({ owner: pinned, documents });
    });
  }
  if ('policy' in bound) {
    return [ownedBy({ owner: pinned, documents: [bound.policy] })];
  }
  const policies = await resolveCarriedPolicies({
    carrier: 'iamTokenBound',
    policyIds: bound.policyIds,
    actorId: null,
  });
  return policies ? [policies] : [];
};
