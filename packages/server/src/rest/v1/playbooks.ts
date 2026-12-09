import { Router } from '@ttoss/http-server';
import type { Context } from 'src/Context';
import { DomainError } from 'src/errors';
import { searchPlaybookKnowledge } from 'src/lib/playbookKnowledgeSearch';
import {
  createPlaybook,
  deletePlaybook,
  getPlaybook,
  listPlaybooks,
  updatePlaybook,
  validatePlaybook,
} from 'src/lib/playbooks';
import {
  getPlaybookVersion,
  listPlaybookVersions,
  restorePlaybookVersion,
} from 'src/lib/playbookVersions';
import { toOptionalBoolean } from 'src/lib/resource-inputs/normalizers';
import { projectSrn } from 'src/lib/srnNames';
import { admitAuthorized } from 'src/middleware/admission';
import { setAuditResourceHint } from 'src/middleware/audit';

import {
  credentialProjectPublicId,
  parsePagination,
  requestPrincipalFromCtx,
  requireAuth,
  resolveWriteProjectId,
  writePreconditionOf,
} from './helpers';
import { callerKnowledgeAccess } from './knowledgeSearchAccess';
import { resolveListScope } from './listScope';
import { playbookAccess } from './playbookAccess';
import { playbookCasesRouter } from './playbookCases';
import { playbookExportsRouter } from './playbookExports';
import { readKnowledgeSearchBody } from './playbookKnowledgeSearchBody';

const playbooksRouter = new Router<Context>();

const parseString = (value: unknown): string | undefined => {
  return typeof value === 'string' ? value : undefined;
};

/** Path-param `{version}` is a version number, not a public id. */
const parseVersionParam = (raw: string): number => {
  const version = Number(raw);
  if (!Number.isInteger(version) || version < 1) {
    throw new DomainError(
      'VALIDATION_FAILED',
      'version must be a positive integer.'
    );
  }
  return version;
};

/**
 * @openapi
 * /api/v1/playbooks/validate:
 *   post:
 *     $ref: 'openapi/v1/playbooks.yaml#/paths/~1api~1v1~1playbooks~1validate/post'
 */
playbooksRouter.post('/playbooks/validate', async (ctx: Context) => {
  requireAuth(ctx);
  const body = ctx.request.body as Record<string, unknown>;
  const projectPublicId =
    parseString(body.project_id) ?? credentialProjectPublicId(ctx.authUser);
  const playbookId = parseString(body.playbook_id);
  for (const [field, value] of [
    ['playbook_id', playbookId],
    ['policy_ids', body.policy_ids],
  ] as const) {
    if (value !== undefined && projectPublicId === undefined) {
      throw new DomainError(
        'VALIDATION_FAILED',
        `${field} requires project_id.`
      );
    }
  }

  // Reading the project's playbooks reveals their ids, nodes and fields, so
  // the project path holds the listing grant as well as the validate one.
  let projectId: number | undefined;
  if (projectPublicId !== undefined) {
    for (const action of [
      'playbooks:ValidatePlaybook',
      'playbooks:ListPlaybooks',
    ]) {
      projectId = await resolveWriteProjectId({
        ctx,
        projectPublicId,
        action,
        resourceType: 'playbook',
      });
    }
  } else {
    await admitAuthorized(ctx, 'playbooks:ValidatePlaybook');
  }

  ctx.body = await validatePlaybook({
    definition: body.definition,
    project:
      projectId === undefined || projectPublicId === undefined
        ? undefined
        : {
            id: projectId,
            publicId: projectPublicId,
            isAllowed: ctx.authUser.isAllowed,
          },
    playbookId,
    policyIds: body.policy_ids as string[] | undefined,
  });
});

/**
 * @openapi
 * /api/v1/playbooks:
 *   post:
 *     $ref: 'openapi/v1/playbooks.yaml#/paths/~1api~1v1~1playbooks/post'
 */
playbooksRouter.post('/playbooks', async (ctx: Context) => {
  requireAuth(ctx);
  const body = ctx.request.body as Record<string, unknown>;

  const projectId = await resolveWriteProjectId({
    ctx,
    projectPublicId: parseString(body.project_id),
    action: 'playbooks:CreatePlaybook',
    resourceType: 'playbook',
  });

  ctx.status = 201;
  ctx.body = await createPlaybook({
    projectId: Number(projectId),
    name: body.name,
    description: body.description,
    definition: body.definition,
    policyIds: body.policy_ids as string[] | undefined,
    autoUpgrade: toOptionalBoolean(body.auto_upgrade),
    versionLabel: parseString(body.version_label),
    createdBy: requestPrincipalFromCtx(ctx),
    writer: ctx.authUser,
  });
});

/**
 * @openapi
 * /api/v1/playbooks:
 *   get:
 *     $ref: 'openapi/v1/playbooks.yaml#/paths/~1api~1v1~1playbooks/get'
 */
playbooksRouter.get('/playbooks', async (ctx: Context) => {
  requireAuth(ctx);
  const { projectIds } = await resolveListScope({
    ctx,
    action: 'playbooks:ListPlaybooks',
    resourceType: 'playbook',
    projectSelector: 'optional',
  });

  ctx.body = await listPlaybooks({ projectIds, ...parsePagination(ctx) });
});

/**
 * @openapi
 * /api/v1/playbooks/{playbook_id}:
 *   get:
 *     $ref: 'openapi/v1/playbooks.yaml#/paths/~1api~1v1~1playbooks~1{playbook_id}/get'
 */
playbooksRouter.get('/playbooks/:playbook_id', async (ctx: Context) => {
  const { projectIds } = await playbookAccess.authorizeRead({
    ctx,
    action: 'playbooks:GetPlaybook',
  });
  ctx.body = await getPlaybook({ projectIds, id: ctx.params.playbook_id });
});

/**
 * @openapi
 * /api/v1/playbooks/{playbook_id}:
 *   patch:
 *     $ref: 'openapi/v1/playbooks.yaml#/paths/~1api~1v1~1playbooks~1{playbook_id}/patch'
 */
playbooksRouter.patch('/playbooks/:playbook_id', async (ctx: Context) => {
  const { projectIds } = await playbookAccess.authorizeWrite({
    ctx,
    action: 'playbooks:UpdatePlaybook',
  });
  requireAuth(ctx);
  const body = ctx.request.body as Record<string, unknown>;

  ctx.body = await updatePlaybook({
    projectIds,
    id: ctx.params.playbook_id,
    name: body.name,
    description: body.description,
    definition: body.definition,
    policyIds: body.policy_ids as string[] | undefined,
    autoUpgrade: toOptionalBoolean(body.auto_upgrade),
    versionLabel: parseString(body.version_label),
    expectedVersion: writePreconditionOf(ctx),
    createdBy: requestPrincipalFromCtx(ctx),
    writer: ctx.authUser,
  });
});

/**
 * @openapi
 * /api/v1/playbooks/{playbook_id}:
 *   delete:
 *     $ref: 'openapi/v1/playbooks.yaml#/paths/~1api~1v1~1playbooks~1{playbook_id}/delete'
 */
playbooksRouter.delete('/playbooks/:playbook_id', async (ctx: Context) => {
  const { projectIds } = await playbookAccess.authorizeWrite({
    ctx,
    action: 'playbooks:DeletePlaybook',
  });
  // `204 No Content` leaves the audit middleware no body to backfill from.
  const playbook = await getPlaybook({
    projectIds,
    id: ctx.params.playbook_id,
  });
  setAuditResourceHint(ctx, {
    projectPublicId: playbook.project_id,
    resourceSrn: projectSrn({
      projectId: playbook.project_id,
      type: 'playbook',
      id: playbook.id,
    }),
    resourcePublicId: playbook.id,
  });

  await deletePlaybook({ projectIds, id: ctx.params.playbook_id });
  ctx.status = 204;
});

/**
 * @openapi
 * /api/v1/playbooks/{playbook_id}/knowledge/search:
 *   post:
 *     $ref: 'openapi/v1/playbooks.yaml#/paths/~1api~1v1~1playbooks~1{playbook_id}~1knowledge~1search/post'
 */
playbooksRouter.post(
  '/playbooks/:playbook_id/knowledge/search',
  async (ctx: Context) => {
    const { projectIds } = await playbookAccess.authorizeRead({
      ctx,
      action: 'playbooks:SearchPlaybookKnowledge',
    });
    const { version, ...ask } = readKnowledgeSearchBody(ctx);
    ctx.body = await searchPlaybookKnowledge({
      projectIds,
      id: ctx.params.playbook_id,
      version,
      ask,
      access: callerKnowledgeAccess({ ctx, query: ask.query }),
    });
  }
);

/**
 * @openapi
 * /api/v1/playbooks/{playbook_id}/versions:
 *   get:
 *     $ref: 'openapi/v1/playbooks.yaml#/paths/~1api~1v1~1playbooks~1{playbook_id}~1versions/get'
 */
playbooksRouter.get(
  '/playbooks/:playbook_id/versions',
  async (ctx: Context) => {
    const { projectIds } = await playbookAccess.authorizeRead({
      ctx,
      action: 'playbooks:ListPlaybookVersions',
    });
    ctx.body = await listPlaybookVersions({
      projectIds,
      playbookId: ctx.params.playbook_id,
      ...parsePagination(ctx),
    });
  }
);

/**
 * @openapi
 * /api/v1/playbooks/{playbook_id}/versions/{version}:
 *   get:
 *     $ref: 'openapi/v1/playbooks.yaml#/paths/~1api~1v1~1playbooks~1{playbook_id}~1versions~1{version}/get'
 */
playbooksRouter.get(
  '/playbooks/:playbook_id/versions/:version',
  async (ctx: Context) => {
    const { projectIds } = await playbookAccess.authorizeRead({
      ctx,
      action: 'playbooks:GetPlaybookVersion',
    });
    ctx.body = await getPlaybookVersion({
      projectIds,
      playbookId: ctx.params.playbook_id,
      version: parseVersionParam(ctx.params.version),
    });
  }
);

/**
 * @openapi
 * /api/v1/playbooks/{playbook_id}/versions/{version}/restore:
 *   post:
 *     $ref: 'openapi/v1/playbooks.yaml#/paths/~1api~1v1~1playbooks~1{playbook_id}~1versions~1{version}~1restore/post'
 */
playbooksRouter.post(
  '/playbooks/:playbook_id/versions/:version/restore',
  async (ctx: Context) => {
    const { projectIds } = await playbookAccess.authorizeWrite({
      ctx,
      action: 'playbooks:RestorePlaybookVersion',
    });
    requireAuth(ctx);
    const body = ctx.request.body as Record<string, unknown>;

    ctx.body = await restorePlaybookVersion({
      projectIds,
      playbookId: ctx.params.playbook_id,
      version: parseVersionParam(ctx.params.version),
      label: parseString(body.label),
      createdBy: requestPrincipalFromCtx(ctx),
      writer: ctx.authUser,
    });
  }
);

playbooksRouter.use(playbookCasesRouter.routes());
playbooksRouter.use(playbookCasesRouter.allowedMethods());
playbooksRouter.use(playbookExportsRouter.routes());
playbooksRouter.use(playbookExportsRouter.allowedMethods());

export { playbooksRouter };
