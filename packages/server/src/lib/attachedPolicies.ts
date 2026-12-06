import createDebug from 'debug';

import { db } from '../db';
import {
  ownedBy,
  type OwnedPolicy,
  type PolicyDocument,
  type PolicyOwner,
  type PolicySets,
} from './iam';
import { ownedPolicies } from './organizationPolicies';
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

/**
 * The grant `policy_ids` carry, each policy under its owner, with
 * `${iam:ActorId}` bound to the end user it acts for. `null` is no cap; a
 * policy that no longer resolves allows nothing.
 */
export const resolveAttachedPolicies = async (args: {
  policyIds: unknown;
  actorId: string | null | undefined;
}): Promise<OwnedPolicy[] | null> => {
  if (!Array.isArray(args.policyIds) || args.policyIds.length === 0) {
    return null;
  }
  const publicIds = args.policyIds.filter((id): id is string => {
    return typeof id === 'string';
  });
  const rows = await loadPolicies(publicIds);
  if (rows.length !== new Set(args.policyIds).size) {
    log('resolveAttachedPolicies: unresolved in %o', args.policyIds);
    return [DENY_ALL];
  }
  return ownedPolicies(rows).map(({ owner, document }) => {
    return {
      owner,
      document: bindPolicyVariables({ document, actorId: args.actorId }),
    };
  });
};

/**
 * The grant `policy_ids` carry as one document, for a credential whose
 * documents its pinned scope owns. `null` is no cap.
 */
export const resolveAttachedDocument = async (args: {
  policyIds: unknown;
  actorId: string | null | undefined;
}): Promise<PolicyDocument | null> => {
  const policies = await resolveAttachedPolicies(args);
  if (policies === null) return null;
  return {
    statement: policies.flatMap(({ document }) => {
      return document.statement;
    }),
  };
};

/**
 * The policy set `policyIds` act under, `${iam:ActorId}` bound to `actorId`.
 * An empty list is a set with no policy, which allows nothing.
 */
export const resolveAttachedPolicySet = async (args: {
  policyIds: unknown;
  actorId: string | null;
}): Promise<OwnedPolicy[]> => {
  return (
    (await resolveAttachedPolicies({
      policyIds: args.policyIds,
      actorId: args.actorId,
    })) ?? []
  );
};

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
  return [
    await resolveAttachedPolicySet({
      policyIds: bound.policyIds,
      actorId: null,
    }),
  ];
};
