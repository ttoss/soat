import type { AuthUser } from '../Context';
import { db } from '../db';
import { DomainError } from '../errors';
import { callerDenied } from './authorizationDenial';
import { organizationSrn } from './srnNames';

/** An organization action on one key of the organization, or on its keys as a whole. */
const assertOrganizationKeyAction = async (args: {
  authUser: AuthUser;
  organizationPublicId: string;
  action: string;
  keyPublicId?: string;
}): Promise<void> => {
  const resource = organizationSrn({
    organizationId: args.organizationPublicId,
    type: 'api_key',
    id: args.keyPublicId,
  });
  const allowed = await args.authUser.isAllowedOnOrganization({
    organizationPublicId: args.organizationPublicId,
    action: args.action,
    resource,
  });
  if (!allowed) {
    throw callerDenied({
      authUser: args.authUser,
      action: args.action,
      resource,
    });
  }
};

/**
 * The organization a key create names in `organization_id`, once the caller may create a
 * key of it; both ids `null` when it names none. An organization key has no project.
 */
export const resolveCreatedKeyOrganization = async (args: {
  authUser: AuthUser;
  organizationId: unknown;
  projectId: unknown;
}): Promise<
  { id: number; publicId: string } | { id: null; publicId: null }
> => {
  if (args.organizationId === undefined || args.organizationId === null)
    return { id: null, publicId: null };
  if (args.projectId !== undefined && args.projectId !== null) {
    throw new DomainError(
      'VALIDATION_FAILED',
      'project_id and organization_id are mutually exclusive.'
    );
  }
  const group =
    typeof args.organizationId === 'string'
      ? await db.Organization.findOne({
          where: { publicId: args.organizationId },
        })
      : null;
  if (!group)
    throw new DomainError('VALIDATION_FAILED', 'Invalid organization');
  await assertOrganizationKeyAction({
    authUser: args.authUser,
    organizationPublicId: group.publicId as string,
    action: 'organizations:CreateApiKey',
  });
  return { id: group.id as number, publicId: group.publicId as string };
};

/** Revoking an organization key is an organization action on that key. */
export const assertOrganizationKeyRevocable = async (args: {
  authUser: AuthUser;
  key: { id: string; organization_id: string | null };
}): Promise<void> => {
  if (args.key.organization_id === null) return;
  await assertOrganizationKeyAction({
    authUser: args.authUser,
    organizationPublicId: args.key.organization_id,
    action: 'organizations:RevokeApiKey',
    keyPublicId: args.key.id,
  });
};

/**
 * An organization key manages only keys of its organization or of a project in it, so it
 * never writes a key reaching past its organization.
 */
export const assertCredentialOrganizationScope = async (args: {
  authUser: AuthUser;
  key: { project_id: string | null; organization_id: string | null };
  action: string;
}): Promise<void> => {
  const scoped = args.authUser.apiKeyOrganizationPublicId;
  if (scoped === undefined || args.key.organization_id === scoped) return;
  const inOrganization =
    args.key.project_id !== null &&
    (await db.Project.count({
      where: {
        publicId: args.key.project_id,
        organizationId: args.authUser.apiKeyOrganizationId,
      },
    })) > 0;
  if (inOrganization) return;
  throw callerDenied({
    authUser: args.authUser,
    action: args.action,
    resource: null,
  });
};
