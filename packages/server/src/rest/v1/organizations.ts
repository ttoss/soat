import { Router } from '@ttoss/http-server';
import type { Context } from 'src/Context';
import {
  addOrganizationProject,
  createOrganization,
  createOrganizationProject,
  deleteOrganization,
  findOrganization,
  getOrganization,
  listOrganizations,
  removeOrganizationProject,
  updateOrganization,
} from 'src/lib/organizations';
import { organizationSrn, topLevelSrn } from 'src/lib/srnNames';
import { admitAuthorized } from 'src/middleware/admission';
import { recordAuthorizationDecision } from 'src/middleware/audit';

import { parsePagination, requireAdmin, requireAuth } from './helpers';
import { authorizeOrganization } from './organizationAccess';

const organizationsRouter = new Router<Context>();

/**
 * @openapi
 * Managed via packages/server/src/rest/openapi/v1/organizations.yaml
 */
organizationsRouter.post('/organizations', async (ctx: Context) => {
  await requireAdmin(
    ctx,
    'organizations:CreateOrganization',
    topLevelSrn({ type: 'organization' })
  );
  const body = ctx.request.body as Record<string, unknown>;
  ctx.status = 201;
  ctx.body = await createOrganization({
    name: body.name,
    ownerId: body.owner_id,
    policyIds: body.policy_ids,
    controlPolicyIds: body.control_policy_ids,
    writer: ctx.authUser!,
  });
});

/**
 * @openapi
 * Managed via packages/server/src/rest/openapi/v1/organizations.yaml
 */
organizationsRouter.get('/organizations', async (ctx: Context) => {
  requireAuth(ctx);
  // Self-service: the list holds only what the caller may read.
  recordAuthorizationDecision(ctx, {
    action: 'organizations:ListOrganizations',
    allowed: true,
  });
  await admitAuthorized(ctx, 'organizations:ListOrganizations');
  if (ctx.authUser.unrestricted) {
    ctx.body = await listOrganizations(parsePagination(ctx));
    return;
  }
  const page = await listOrganizations({
    ownerUserId: ctx.authUser.id ?? -1,
    ...parsePagination(ctx),
  });
  const readable = await Promise.all(
    page.data.map((group) => {
      return ctx.authUser.isAllowedOnOrganization({
        organizationPublicId: group.id,
        action: 'organizations:GetOrganization',
        resource: organizationSrn({ organizationId: group.id }),
      });
    })
  );
  ctx.body = {
    ...page,
    data: page.data.filter((_group, index) => {
      return readable[index];
    }),
  };
});

/**
 * @openapi
 * Managed via packages/server/src/rest/openapi/v1/organizations.yaml
 */
organizationsRouter.get(
  '/organizations/:organization_id',
  async (ctx: Context) => {
    requireAuth(ctx);
    const group = await authorizeOrganization({
      ctx,
      organizationPublicId: ctx.params.organization_id,
      action: 'organizations:GetOrganization',
    });
    ctx.body = await getOrganization({ publicId: group.publicId as string });
  }
);

/**
 * @openapi
 * Managed via packages/server/src/rest/openapi/v1/organizations.yaml
 */
organizationsRouter.patch(
  '/organizations/:organization_id',
  async (ctx: Context) => {
    requireAuth(ctx);
    const body = ctx.request.body as Record<string, unknown>;
    // The operator's policies cap the organization whatever its owner holds.
    if (body.control_policy_ids !== undefined) {
      await requireAdmin(
        ctx,
        'organizations:UpdateOrganization',
        topLevelSrn({
          type: 'organization',
          id: ctx.params.organization_id,
        })
      );
    }
    const group = await authorizeOrganization({
      ctx,
      organizationPublicId: ctx.params.organization_id,
      action: 'organizations:UpdateOrganization',
    });
    ctx.body = await updateOrganization({
      group,
      name: body.name,
      policyIds: body.policy_ids,
      controlPolicyIds: body.control_policy_ids,
      writer: ctx.authUser,
    });
  }
);

/**
 * @openapi
 * Managed via packages/server/src/rest/openapi/v1/organizations.yaml
 */
organizationsRouter.delete(
  '/organizations/:organization_id',
  async (ctx: Context) => {
    await requireAdmin(
      ctx,
      'organizations:DeleteOrganization',
      topLevelSrn({
        type: 'organization',
        id: ctx.params.organization_id,
      })
    );
    await deleteOrganization({
      group: await findOrganization({ publicId: ctx.params.organization_id }),
    });
    ctx.status = 204;
  }
);

/**
 * @openapi
 * Managed via packages/server/src/rest/openapi/v1/organizations.yaml
 */
organizationsRouter.post(
  '/organizations/:organization_id/projects',
  async (ctx: Context) => {
    requireAuth(ctx);
    const group = await authorizeOrganization({
      ctx,
      organizationPublicId: ctx.params.organization_id,
      action: 'organizations:CreateProject',
    });
    const body = ctx.request.body as Record<string, unknown>;
    ctx.status = 201;
    ctx.body = await createOrganizationProject({ group, name: body.name });
  }
);

/**
 * @openapi
 * Managed via packages/server/src/rest/openapi/v1/organizations.yaml
 */
organizationsRouter.put(
  '/organizations/:organization_id/projects/:project_id',
  async (ctx: Context) => {
    await requireAdmin(
      ctx,
      'organizations:AddOrganizationProject',
      topLevelSrn({
        type: 'organization',
        id: ctx.params.organization_id,
      })
    );
    await addOrganizationProject({
      group: await findOrganization({ publicId: ctx.params.organization_id }),
      projectPublicId: ctx.params.project_id,
    });
    ctx.status = 204;
  }
);

/**
 * @openapi
 * Managed via packages/server/src/rest/openapi/v1/organizations.yaml
 */
organizationsRouter.delete(
  '/organizations/:organization_id/projects/:project_id',
  async (ctx: Context) => {
    await requireAdmin(
      ctx,
      'organizations:RemoveOrganizationProject',
      topLevelSrn({
        type: 'organization',
        id: ctx.params.organization_id,
      })
    );
    await removeOrganizationProject({
      group: await findOrganization({ publicId: ctx.params.organization_id }),
      projectPublicId: ctx.params.project_id,
    });
    ctx.status = 204;
  }
);

export { organizationsRouter };
