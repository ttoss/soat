import type { AuthUser } from '../Context';
import { db } from '../db';
import { DomainError } from '../errors';
import { callerDenied } from './authorizationDenial';
import { organizationSrn } from './srnNames';

/** An organization action on the organization, on one of its keys, or on its keys as a whole. */
const assertOrganizationAction = async (args: {
  authUser: AuthUser;
  organizationPublicId: string;
  action: string;
  type?: 'api_key';
  id?: string;
}): Promise<void> => {
  const resource = organizationSrn({
    organizationId: args.organizationPublicId,
    type: args.type,
    id: args.id,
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
  await assertOrganizationAction({
    authUser: args.authUser,
    organizationPublicId: group.publicId as string,
    action: 'organizations:CreateApiKey',
    type: 'api_key',
  });
  return { id: group.id as number, publicId: group.publicId as string };
};

/** Reading, updating or revoking an organization key is an organization action on that key. */
export const assertOrganizationKeyItemAction = async (args: {
  authUser: AuthUser;
  key: { id: string; organization_id: string | null };
  action:
    | 'organizations:GetApiKey'
    | 'organizations:UpdateApiKey'
    | 'organizations:RevokeApiKey';
}): Promise<void> => {
  if (args.key.organization_id === null) return;
  await assertOrganizationAction({
    authUser: args.authUser,
    organizationPublicId: args.key.organization_id,
    action: args.action,
    type: 'api_key',
    id: args.key.id,
  });
};

/** `project` is a top-level type, so projects are listed on the organization itself. */
const LISTED_TYPES = {
  'organizations:ListApiKeys': 'api_key',
  'organizations:ListProjects': undefined,
} as const;

/** An organization key lists its organization's keys or projects by an organization action on that type. */
export const assertOrganizationKeyListAction = async (args: {
  authUser: AuthUser;
  action: keyof typeof LISTED_TYPES;
}): Promise<void> => {
  const organizationPublicId = args.authUser.apiKeyOrganizationPublicId;
  if (organizationPublicId === undefined) return;
  await assertOrganizationAction({
    authUser: args.authUser,
    organizationPublicId,
    action: args.action,
    type: LISTED_TYPES[args.action],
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
