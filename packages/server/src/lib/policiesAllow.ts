import { db } from '../db';
import { buildAuthority } from '../middleware/authority';
import { ownPoliciesGrant } from '../middleware/authScopedBoundary';
import { policySetsCoverPattern } from './policyGrantCoverage';

const policiesAuthority = (args: {
  policyIds: readonly string[] | null;
  projectPublicId: string;
}) => {
  const caller = { type: 'caller', id: null } as const;
  return buildAuthority({
    terms: {
      credential: caller,
      pinned: args.projectPublicId,
      grant: ownPoliciesGrant({
        principal: caller,
        policyIds: async () => {
          return args.policyIds;
        },
        actorId: null,
        owner: 'stored',
      }),
      caps: [],
      replayed: false,
    },
    db,
  });
};

/**
 * Whether `policyIds` allow `action` on `resource` inside one project, read
 * as a resource's own grant is read when its work runs: the one reading of a
 * stated grant before anything runs under it. `null` grants nothing.
 */
export const policiesAllow = (args: {
  policyIds: readonly string[] | null;
  projectPublicId: string;
  action: string;
  resource?: string;
  /** A resource's names, its identity first, when it also has a path alias. */
  resources?: string[];
}): Promise<boolean> => {
  const { isAllowed } = policiesAuthority(args);
  return isAllowed({
    projectPublicId: args.projectPublicId,
    action: args.action,
    resource: args.resource,
    resources: args.resources,
  });
};

/**
 * Whether `policyIds` allow `action` on every name `pattern` reaches inside
 * one project, as a writer's hold on a grant is read.
 */
export const policiesCoverPattern = async (args: {
  policyIds: readonly string[] | null;
  projectPublicId: string;
  action: string;
  pattern: string;
}): Promise<boolean> => {
  const { getPolicies } = policiesAuthority(args);
  return policySetsCoverPattern({
    sets: await getPolicies(args.projectPublicId),
    action: args.action,
    resource: args.pattern,
  });
};
