import { Router } from '@ttoss/http-server';
import type { Context } from 'src/Context';
import { notFound } from 'src/errors';
import { buildSrn } from 'src/lib/iam';
import {
  createWorkflow,
  deleteWorkflow,
  getWorkflow,
  listWorkflows,
  updateWorkflow,
  type WorkflowState,
  type WorkflowTransition,
} from 'src/lib/workflows';
import { workflowCollectionToCamel } from 'src/lib/workflowsValidation';

import {
  parsePagination,
  requestPrincipalFromCtx,
  requireAuth,
  resolveWriteProjectId,
  writePreconditionOf,
} from './helpers';
import { resolveListScope } from './listScope';
import { requireAllowed } from './resourceAccess';
import { workflowMigrationsRouter } from './workflowMigrations';
import { workflowVersionsRouter } from './workflowVersions';

const workflowsRouter = new Router<Context>();

/** The tag to attach to the version a write creates, when one was given. */
const parseVersionLabel = (raw: unknown): string | undefined => {
  return typeof raw === 'string' ? raw : undefined;
};

/**
 * @openapi
 * Managed via packages/server/src/rest/openapi/v1/workflows.yaml
 */
workflowsRouter.get('/workflows', async (ctx: Context) => {
  requireAuth(ctx);
  const { projectIds } = await resolveListScope({
    ctx,
    action: 'workflows:ListWorkflows',
    resourceType: 'workflow',
    projectSelector: 'optional',
  });
  ctx.body = await listWorkflows({
    projectIds,
    ...parsePagination(ctx),
  });
});

workflowsRouter.get('/workflows/:workflow_id', async (ctx: Context) => {
  requireAuth(ctx);
  const workflow = await getWorkflow({ id: ctx.params.workflow_id });

  await requireAllowed({
    ctx,
    check: {
      projectPublicId: workflow.project_id!,
      action: 'workflows:GetWorkflow',
      resource: buildSrn({
        projectPublicId: workflow.project_id!,
        resourceType: 'workflow',
        resourceId: workflow.id,
      }),
    },
    notFound: notFound({
      noun: 'Workflow',
      id: ctx.params.workflow_id,
      code: 'WORKFLOW_NOT_FOUND',
    }),
  });

  ctx.body = workflow;
});

workflowsRouter.post('/workflows', async (ctx: Context) => {
  requireAuth(ctx);
  const body = ctx.request.body as {
    project_id?: string;
    name: string;
    description?: string | null;
    states: unknown;
    transitions: unknown;
    payload_schema?: object | null;
    version_label?: unknown;
  };

  const projectId = await resolveWriteProjectId({
    ctx,
    projectPublicId: body.project_id,
    action: 'workflows:CreateWorkflow',
    resourceType: 'workflow',
  });
  const workflow = await createWorkflow({
    projectId,
    name: body.name,
    description: body.description,
    // The request schema requires both as arrays.
    states: workflowCollectionToCamel<WorkflowState>(body.states)!,
    transitions: workflowCollectionToCamel<WorkflowTransition>(
      body.transitions
    )!,
    payloadSchema: body.payload_schema,
    versionLabel: parseVersionLabel(body.version_label),
    createdBy: requestPrincipalFromCtx(ctx),
  });

  ctx.status = 201;
  ctx.body = workflow;
});

workflowsRouter.patch('/workflows/:workflow_id', async (ctx: Context) => {
  requireAuth(ctx);
  const workflow = await getWorkflow({ id: ctx.params.workflow_id });

  await requireAllowed({
    ctx,
    check: {
      projectPublicId: workflow.project_id!,
      action: 'workflows:UpdateWorkflow',
      resource: buildSrn({
        projectPublicId: workflow.project_id!,
        resourceType: 'workflow',
        resourceId: workflow.id,
      }),
    },
    notFound: notFound({
      noun: 'Workflow',
      id: ctx.params.workflow_id,
      code: 'WORKFLOW_NOT_FOUND',
    }),
  });

  const body = ctx.request.body as {
    name?: string;
    description?: string | null;
    states?: unknown;
    transitions?: unknown;
    payload_schema?: object | null;
    version_label?: unknown;
  };

  ctx.body = await updateWorkflow({
    id: ctx.params.workflow_id,
    name: body.name,
    description: body.description,
    states: workflowCollectionToCamel<WorkflowState>(body.states),
    transitions: workflowCollectionToCamel<WorkflowTransition>(
      body.transitions
    ),
    payloadSchema: body.payload_schema,
    versionLabel: parseVersionLabel(body.version_label),
    expectedVersion: writePreconditionOf(ctx),
    createdBy: requestPrincipalFromCtx(ctx),
  });
});

workflowsRouter.delete('/workflows/:workflow_id', async (ctx: Context) => {
  requireAuth(ctx);
  const workflow = await getWorkflow({ id: ctx.params.workflow_id });

  await requireAllowed({
    ctx,
    check: {
      projectPublicId: workflow.project_id!,
      action: 'workflows:DeleteWorkflow',
      resource: buildSrn({
        projectPublicId: workflow.project_id!,
        resourceType: 'workflow',
        resourceId: workflow.id,
      }),
    },
    notFound: notFound({
      noun: 'Workflow',
      id: ctx.params.workflow_id,
      code: 'WORKFLOW_NOT_FOUND',
    }),
  });

  await deleteWorkflow({ id: ctx.params.workflow_id });
  ctx.status = 204;
});

// The version-history surface lives in its own file and hangs off this router,
// mirroring `orchestrationVersions.ts` under the orchestrations router.
workflowsRouter.use(workflowVersionsRouter.routes());
workflowsRouter.use(workflowVersionsRouter.allowedMethods());
workflowsRouter.use(workflowMigrationsRouter.routes());
workflowsRouter.use(workflowMigrationsRouter.allowedMethods());

export { workflowsRouter };
