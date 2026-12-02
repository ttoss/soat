import { callerDenied } from 'src/lib/authorizationDenial';
import { policySetsConcernOrganization } from 'src/lib/iam';
import { findOrganization, organizationNotFound } from 'src/lib/organizations';
import { organizationSrn } from 'src/lib/srnNames';
import { admitAuthorized } from 'src/middleware/admission';
import { recordAuthorizationDecision } from 'src/middleware/audit';

import type { AuthenticatedContext } from './helpers';

/**
 * Whether the organization is within the caller's reach: a key of the project
 * group, or policies that all name it, as `beyondReach` (`resourceAccess.ts`)
 * asks of a project. A key of another organization or of a project reaches none.
 */
const withinReach = async (args: {
  ctx: AuthenticatedContext;
  organizationPublicId: string;
}): Promise<boolean> => {
  const { authUser } = args.ctx;
  if (authUser.apiKeyOrganizationPublicId !== undefined) {
    return authUser.apiKeyOrganizationPublicId === args.organizationPublicId;
  }
  return policySetsConcernOrganization({
    sets: await authUser.getOrganizationPolicies(args.organizationPublicId),
    organizationPublicId: args.organizationPublicId,
  });
};

/**
 * The organization `organizationPublicId` names, once the caller may take
 * `action` on `resource` of it: `404` when it is beyond the caller's reach,
 * `403` naming the action otherwise.
 */
export const authorizeOrganization = async (args: {
  ctx: AuthenticatedContext;
  organizationPublicId: string;
  action: string;
  /** The organization resource type the action is on; the whole organization when absent. */
  organizationType?: string;
  /** The one resource of that type; every one when absent. */
  resourceId?: string;
}): ReturnType<typeof findOrganization> => {
  const { ctx, action } = args;
  const group = await findOrganization({ publicId: args.organizationPublicId });
  const organizationPublicId = group.publicId as string;
  const resource = organizationSrn({
    organizationId: organizationPublicId,
    type: args.organizationType,
    id: args.resourceId,
  });
  const allowed = await ctx.authUser.isAllowedOnOrganization({
    organizationPublicId,
    action,
    resource,
  });
  recordAuthorizationDecision(ctx, { action, allowed });
  if (!allowed) {
    if (!(await withinReach({ ctx, organizationPublicId }))) {
      throw organizationNotFound(organizationPublicId);
    }
    throw callerDenied({ authUser: ctx.authUser, action, resource });
  }
  await admitAuthorized(ctx, action);
  return group;
};
