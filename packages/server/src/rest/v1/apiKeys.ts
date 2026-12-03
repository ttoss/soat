import { Router } from '@ttoss/http-server';
import type { Context } from 'src/Context';
import { db } from 'src/db';
import { DomainError, notFound } from 'src/errors';
import {
  boundKeyPolicyIds,
  createApiKey,
  deleteApiKey,
  getApiKey,
  heldKeyPolicyIds,
  listApiKeys,
  updateApiKey,
} from 'src/lib/apiKeys';
import {
  assertCredentialOrganizationScope,
  assertOrganizationKeyItemAction,
  assertOrganizationKeyListAction,
  resolveCreatedKeyOrganization,
} from 'src/lib/organizationKeys';
import { projectSrn } from 'src/lib/srnNames';
import { admitAuthorized } from 'src/middleware/admission';
import { recordAuthorizationDecision } from 'src/middleware/audit';

import {
  assertCredentialProjectScope,
  parsePagination,
  requireAuth,
  requireCallerUser,
  requireOwnerOrAdmin,
} from './helpers';

const apiKeysRouter = new Router<Context>();

/**
 * The project a scoped credential is confined to, or `undefined` when it is
 * unscoped and may manage keys in any project its owner can reach.
 *
 * Key management is the one surface where the binding must guard the
 * *credential being written*, not just a resource being read. `POST /api-keys`
 * is self-service, so a confined key could mint a brand-new **unscoped** key
 * for its owning user and be outside its boundary in one call; the item routes,
 * gated on owner-or-admin alone, then let it read, rename or delete that
 * owner's keys in any project. A per-tenant credential is only a
 * boundary if it cannot mint its way past it.
 *
 * Every route below therefore runs `assertCredentialProjectScope` against the
 * project of the key it is about to touch — passing `null` for an unscoped key,
 * which a confined credential may not manage either.
 */
const credentialProjectPublicId = (ctx: Context): string | undefined => {
  return (
    ctx.authUser?.apiKeyProjectPublicId ?? ctx.authUser?.oauthProjectPublicId
  );
};

/**
 * Resolves a project public ID to its internal ID.
 *
 * API keys may be scoped to a single project or left unscoped:
 * - `undefined` means "not provided", an unscoped key on create.
 * - `null` is an unscoped key.
 * - a public ID resolves to the project's internal ID, or errors if unknown.
 */
const resolveProjectId = async (args: {
  projectId: string | null | undefined;
}): Promise<{ id: number | null | undefined; error?: string }> => {
  if (args.projectId === undefined) {
    return { id: undefined };
  }
  if (args.projectId === null) {
    return { id: null };
  }

  const project = await db.Project.findOne({
    where: { publicId: args.projectId },
  });
  if (!project) {
    return { id: undefined, error: 'Invalid project' };
  }
  return { id: project.id as number };
};

/** The database id of the organization a key is of; null for none. */
const keyOrganizationId = async (
  organizationPublicId: string | null
): Promise<number | null> => {
  if (organizationPublicId === null) return null;
  const group = await db.Organization.findOne({
    where: { publicId: organizationPublicId },
    attributes: ['id'],
  });
  return (group?.id as number | undefined) ?? null;
};

/**
 * Numeric id of the project a scoped OAuth token is confined to, for the list
 * filter (an API key already carries its own as `apiKeyProjectId`).
 *
 * `undefined` when the credential is unscoped, or when its project row is gone —
 * which matches how `resolveProjectKey` already degrades a scoped API key whose
 * project was deleted, rather than inventing a second answer for the same state.
 */
const resolveScopedProjectId = async (args: {
  projectPublicId?: string;
}): Promise<number | undefined> => {
  if (!args.projectPublicId) {
    return undefined;
  }

  const project = await db.Project.findOne({
    where: { publicId: args.projectPublicId },
  });

  return (project?.id as number | undefined) ?? undefined;
};

apiKeysRouter.get('/api-keys', async (ctx: Context) => {
  requireAuth(ctx);

  // The read half of the boundary the item routes enforce below. A
  // project-scoped OAuth token carries its project as a public id rather than
  // `apiKeyProjectId`, so it is filtered here too instead of falling through to
  // the owner-wide branch.
  const scopedProjectPublicId =
    ctx.authUser.apiKeyProjectPublicId ?? ctx.authUser.oauthProjectPublicId;
  const scopedProjectId =
    ctx.authUser.apiKeyProjectId ??
    (await resolveScopedProjectId({
      projectPublicId: ctx.authUser.oauthProjectPublicId,
    }));

  if (scopedProjectId !== undefined) {
    // Confinement to a project is not authority over it. Every item route on
    // this module is owner-or-admin, so the collection is narrowed the same
    // way unless the principal actually holds the project-wide list action —
    // otherwise a credential with no authority over anyone reads the whole
    // project's key inventory: prefixes, owners and policy attachments.
    const mayListProject =
      scopedProjectPublicId !== undefined &&
      (await ctx.authUser.isAllowed({
        projectPublicId: scopedProjectPublicId,
        action: 'api-keys:ListApiKeys',
        resource: projectSrn({
          projectId: scopedProjectPublicId,
          type: 'api_key',
        }),
      }));

    ctx.body = await listApiKeys({
      projectId: scopedProjectId,
      ...(mayListProject ? {} : { userId: ctx.authUser.id }),
      ...parsePagination(ctx),
    });
    return;
  }

  // The operator sees every user's API keys.
  if (ctx.authUser.unrestricted) {
    ctx.body = await listApiKeys({ ...parsePagination(ctx) });
    return;
  }

  // Anyone else sees only their own, an organization key only those of its organization.
  await assertOrganizationKeyListAction({
    authUser: ctx.authUser,
    action: 'organizations:ListApiKeys',
  });
  ctx.body = await listApiKeys({
    userId: ctx.authUser.id,
    organizationId: ctx.authUser.apiKeyOrganizationId,
    ...parsePagination(ctx),
  });
});

apiKeysRouter.post('/api-keys', async (ctx: Context) => {
  requireAuth(ctx);

  const {
    name,
    project_id: projectId,
    organization_id: organizationId,
    policy_ids: policyIds,
  } = ctx.request.body as {
    name: string;
    project_id?: string | null;
    organization_id?: string | null;
    policy_ids?: string[];
  };

  /* A confined credential mints only into its own project. Omitting project_id
   * defaults to that project — the same implicit-project rule every write route
   * follows — so a fronting service can still rotate its own key; naming another
   * project, or asking for an unscoped key with an explicit null, is a 403. */
  const scopedProject = credentialProjectPublicId(ctx);
  const targetProjectId = projectId === undefined ? scopedProject : projectId;

  assertCredentialProjectScope({
    ctx,
    requestedProjectPublicId: targetProjectId ?? null,
    action: 'api-keys:CreateApiKey',
  });
  const group = await resolveCreatedKeyOrganization({
    authUser: ctx.authUser,
    organizationId,
    projectId: targetProjectId,
  });
  await assertCredentialOrganizationScope({
    authUser: ctx.authUser,
    key: {
      project_id: targetProjectId ?? null,
      organization_id: group.publicId,
    },
    action: 'api-keys:CreateApiKey',
  });

  // project_id is optional: an omitted or null value creates an unscoped key.
  const projectResult = await resolveProjectId({ projectId: targetProjectId });
  if (projectResult.error) {
    throw new DomainError('VALIDATION_FAILED', projectResult.error);
  }

  const boundedPolicyIds = await boundKeyPolicyIds({
    narrowed: ctx.authUser.narrowing === 'beyond_key',
    keyPolicyIds: ctx.authUser.apiKeyPolicyIds,
    requestedPolicyIds: await heldKeyPolicyIds({
      writer: ctx.authUser,
      policyIds,
      projectId: projectResult.id ?? null,
      organizationId: group.id,
    }),
    inheritWhenOmitted: true,
    onRefused: () => {
      recordAuthorizationDecision(ctx, {
        action: 'api-keys:CreateApiKey',
        allowed: false,
      });
    },
  });

  // Self-service — any authenticated caller may create a key for themselves,
  // so there is no allow/deny branch to record; this is the one point that
  // makes the mutation visible to the audit log at all.
  const userId = requireCallerUser(ctx, 'api-keys:CreateApiKey').id;
  recordAuthorizationDecision(ctx, {
    action: 'api-keys:CreateApiKey',
    allowed: true,
  });
  await admitAuthorized(ctx, 'api-keys:CreateApiKey');

  const apiKey = await createApiKey({
    userId,
    name,
    projectId: projectResult.id,
    organizationId: group.id,
    policyIds: boundedPolicyIds,
  });

  ctx.status = 201;
  ctx.body = apiKey;
});

apiKeysRouter.get('/api-keys/:api_key_id', async (ctx: Context) => {
  requireAuth(ctx);

  const apiKey = await getApiKey({ id: ctx.params.api_key_id });
  if (!apiKey) {
    throw notFound({ noun: 'API key', id: ctx.params.api_key_id });
  }

  assertCredentialProjectScope({
    ctx,
    requestedProjectPublicId: apiKey.project_id,
    action: 'api-keys:GetApiKey',
  });
  await assertCredentialOrganizationScope({
    authUser: ctx.authUser,
    key: apiKey,
    action: 'api-keys:GetApiKey',
  });

  await requireOwnerOrAdmin(ctx, {
    ownerPublicId: apiKey.user_id,
    action: 'api-keys:GetApiKey',
  });
  await assertOrganizationKeyItemAction({
    authUser: ctx.authUser,
    key: apiKey,
    action: 'organizations:GetApiKey',
  });

  ctx.body = apiKey;
});

apiKeysRouter.patch('/api-keys/:api_key_id', async (ctx: Context) => {
  requireAuth(ctx);

  const { name, policy_ids: policyIds } = ctx.request.body as {
    name?: string;
    policy_ids?: string[];
  };

  const existing = await getApiKey({ id: ctx.params.api_key_id });
  if (!existing) {
    throw notFound({ noun: 'API key', id: ctx.params.api_key_id });
  }

  assertCredentialProjectScope({
    ctx,
    requestedProjectPublicId: existing.project_id,
    action: 'api-keys:UpdateApiKey',
  });
  await assertCredentialOrganizationScope({
    authUser: ctx.authUser,
    key: existing,
    action: 'api-keys:UpdateApiKey',
  });

  await requireOwnerOrAdmin(ctx, {
    ownerPublicId: existing.user_id,
    action: 'api-keys:UpdateApiKey',
  });
  await assertOrganizationKeyItemAction({
    authUser: ctx.authUser,
    key: existing,
    action: 'organizations:UpdateApiKey',
  });

  const boundedPolicyIds = await boundKeyPolicyIds({
    narrowed: ctx.authUser.narrowing === 'beyond_key',
    keyPolicyIds: ctx.authUser.apiKeyPolicyIds,
    requestedPolicyIds: await heldKeyPolicyIds({
      writer: ctx.authUser,
      policyIds,
      projectId:
        (await resolveProjectId({ projectId: existing.project_id ?? null }))
          .id ?? null,
      organizationId: await keyOrganizationId(existing.organization_id),
    }),
    inheritWhenOmitted: false,
    onRefused: () => {
      recordAuthorizationDecision(ctx, {
        action: 'api-keys:UpdateApiKey',
        allowed: false,
      });
    },
  });

  ctx.body = await updateApiKey({
    id: ctx.params.api_key_id,
    name,
    policyIds: boundedPolicyIds,
  });
});

apiKeysRouter.delete('/api-keys/:api_key_id', async (ctx: Context) => {
  requireAuth(ctx);

  const existing = await getApiKey({ id: ctx.params.api_key_id });
  if (!existing) {
    throw notFound({ noun: 'API key', id: ctx.params.api_key_id });
  }

  assertCredentialProjectScope({
    ctx,
    requestedProjectPublicId: existing.project_id,
    action: 'api-keys:DeleteApiKey',
  });
  await assertCredentialOrganizationScope({
    authUser: ctx.authUser,
    key: existing,
    action: 'api-keys:DeleteApiKey',
  });

  await requireOwnerOrAdmin(ctx, {
    ownerPublicId: existing.user_id,
    action: 'api-keys:DeleteApiKey',
  });
  await assertOrganizationKeyItemAction({
    authUser: ctx.authUser,
    key: existing,
    action: 'organizations:RevokeApiKey',
  });

  await deleteApiKey({ id: ctx.params.api_key_id });
  ctx.status = 204;
});

export { apiKeysRouter };
