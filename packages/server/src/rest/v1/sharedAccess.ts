import type { Context } from 'src/Context';
import { callerDenied } from 'src/lib/authorizationDenial';
import { findSharedUse, type SharedUseType } from 'src/lib/resourceReferences';
import { projectSrn } from 'src/lib/srnNames';

import { requireAuth } from './helpers';

/**
 * The grantee project a call runs in, the project owning the resource, and the
 * resource's internal id.
 */
export type SharedAccess = {
  projectId: number;
  ownerProjectId: number;
  ownerProjectPublicId: string;
  resourceDbId: number;
};

/**
 * The access a credential confined to one project has to another project's
 * tool, agent or AI provider through an accepted share, or `null` when no
 * share applies and the route's own authorization decides.
 *
 * Only a confined credential names the project a call runs in; an unconfined
 * one reaches a shared resource through the rows of its own projects instead.
 * The check acts in that project on the resource's own name, which the share
 * links to it for its type's share-link actions only.
 */
export const authorizeSharedUse = async (args: {
  ctx: Context;
  resourceType: SharedUseType;
  resourceId: string;
  action: string;
}): Promise<SharedAccess | null> => {
  const { ctx } = args;
  requireAuth(ctx);
  const projectPublicId =
    ctx.authUser.apiKeyProjectPublicId ?? ctx.authUser.oauthProjectPublicId;
  if (!projectPublicId) return null;

  const shared = await findSharedUse({
    resourceType: args.resourceType,
    id: args.resourceId,
    projectPublicId,
  });
  if (!shared) return null;

  const resource = projectSrn({
    projectId: shared.ownerProjectPublicId,
    type: args.resourceType,
    id: args.resourceId,
  });
  const allowed = await ctx.authUser.isAllowed({
    projectPublicId,
    action: args.action,
    resource,
  });
  if (!allowed) {
    throw callerDenied({
      authUser: ctx.authUser,
      action: args.action,
      resource,
    });
  }
  return shared;
};
