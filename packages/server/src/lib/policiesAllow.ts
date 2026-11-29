import { db } from '../db';
import { buildAuthority } from '../middleware/authority';
import { ownPoliciesGrant } from '../middleware/authScopedBoundary';

/**
 * Whether `policyIds` allow `action` on `resource` inside one project, read
 * as a resource's own grant is read when its work runs: the one reading of a
 * stated grant before anything runs under it. `null` grants nothing.
 */
export const policiesAllow = (args: {
  policyIds: readonly string[] | null;
  projectPublicId: string;
  action: string;
  resource: string;
}): Promise<boolean> => {
  const { isAllowed } = buildAuthority({
    terms: {
      pinned: args.projectPublicId,
      grant: ownPoliciesGrant({
        principal: { type: 'caller', id: null },
        policyIds: async () => {
          return args.policyIds === null ? null : [...args.policyIds];
        },
      }),
      caps: [],
      replayed: false,
    },
    db,
  });
  return isAllowed({
    projectPublicId: args.projectPublicId,
    action: args.action,
    resource: args.resource,
  });
};
