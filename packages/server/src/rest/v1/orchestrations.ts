import { Router } from '@ttoss/http-server';
import type { Context } from 'src/Context';
import { DomainError, notFound } from 'src/errors';
import { parseMetadataBag } from 'src/lib/metadataBag';
import {
  parseOrchestrationGraph,
  parseOutputMapping,
} from 'src/lib/orchestrationGraphWire';
import {
  cancelOrchestrationRun,
  createOrchestration,
  deleteOrchestration,
  findOrchestration,
  findOrchestrationRun,
  listOrchestrationRuns,
  listOrchestrations,
  ORCHESTRATION_RUN_STATUSES,
  type OrchestrationRunStatus,
  pauseOrchestrationRun,
  resumeOrchestrationRun,
  startOrchestrationRun,
  submitHumanInput,
  updateOrchestration,
  validateOrchestrationGraph,
} from 'src/lib/orchestrations';
import { captureAuthority } from 'src/lib/workAuthority';
import { admitAuthorized } from 'src/middleware/admission';

import {
  parseEnumListQuery,
  parsePagination,
  parseToolContextBody,
  requestPrincipalFromCtx,
  requireAuth,
  requireProjectAccess,
  writePreconditionOf,
} from './helpers';
import { idempotencyKeyOf } from './idempotencyKey';
import { resolveListScope } from './listScope';
import {
  authorizeOrchestrationRead,
  authorizeOrchestrationWrite,
  authorizeRunRead,
  authorizeRunWrite,
} from './orchestrationAccess';
import {
  hintAuditResourceForOrchestration,
  resolveStartRunScope,
} from './orchestrationAuth';
import { orchestrationNodeExecutionsRouter } from './orchestrationNodeExecutions';
import {
  parseRunInput,
  parseUpdateBody,
  parseVersionLabel,
  type RawCreateBody,
  type RawUpdateBody,
  validateCreateBody,
} from './orchestrationsRequestBody';
import { orchestrationVersionsRouter } from './orchestrationVersions';
import { compileReadPolicy, namedListParent } from './readPolicy';

export const orchestrationsRouter = new Router<Context>();

const resolveAuth = async (args: {
  ctx: Context;
  action: string;
  projectPublicId?: string;
}): Promise<{ projectIds: number[]; primaryId: number }> => {
  const { ctx, action, projectPublicId } = args;
  requireAuth(ctx);
  // `requireProjectAccess`, not the read helper: a caller permitted in zero
  // projects cannot create here, and an empty scope must say so with a `403`
  // rather than falling through to "project_id is required".
  const projectIds = await requireProjectAccess({
    ctx,
    projectPublicId,
    action,
    resourceType: 'orchestration',
  });

  const primaryId = projectIds?.[0] ?? ctx.authUser.apiKeyProjectId;
  if (!primaryId) {
    throw new DomainError('VALIDATION_FAILED', 'project_id is required');
  }
  return { projectIds: projectIds ?? [primaryId], primaryId };
};
/**
 * @openapi
 * /api/v1/orchestrations:
 *   post:
 *     $ref: 'openapi/v1/orchestrations.yaml#/paths/~1api~1v1~1orchestrations/post'
 */
orchestrationsRouter.post('/orchestrations', async (ctx: Context) => {
  requireAuth(ctx);
  const body = ctx.request.body as RawCreateBody;

  const validated = validateCreateBody(body);
  if ('error' in validated) {
    throw new DomainError('VALIDATION_FAILED', validated.error);
  }

  const auth = await resolveAuth({
    ctx,
    action: 'orchestrations:CreateOrchestration',
    projectPublicId: body.project_id,
  });

  const graph = parseOrchestrationGraph({
    nodes: validated.nodes,
    edges: validated.edges,
  });

  const result = await createOrchestration({
    projectId: auth.primaryId,
    name: validated.name,
    description:
      typeof body.description === 'string' ? body.description : undefined,
    nodes: graph.nodes as never[],
    edges: graph.edges as never[],
    stateSchema:
      body.state_schema != null && typeof body.state_schema === 'object'
        ? body.state_schema
        : undefined,
    inputSchema:
      body.input_schema != null && typeof body.input_schema === 'object'
        ? body.input_schema
        : undefined,
    outputMapping: parseOutputMapping(body.output_mapping) ?? undefined,
    writer: ctx.authUser,
    versionLabel: parseVersionLabel(body.version_label),
    createdBy: requestPrincipalFromCtx(ctx),
  });

  ctx.status = 201;
  ctx.body = result;
});
/**
 * @openapi
 * /api/v1/orchestrations/validate:
 *   post:
 *     $ref: 'openapi/v1/orchestrations.yaml#/paths/~1api~1v1~1orchestrations~1validate/post'
 */
orchestrationsRouter.post('/orchestrations/validate', async (ctx: Context) => {
  requireAuth(ctx);
  await admitAuthorized(ctx, 'orchestrations:ValidateOrchestration');
  const body = ctx.request.body as {
    nodes?: unknown;
    edges?: unknown;
    input_schema?: unknown;
  };
  ctx.body = validateOrchestrationGraph({
    ...parseOrchestrationGraph({ nodes: body.nodes, edges: body.edges }),
    inputSchema: (body.input_schema as object | null) ?? null,
  });
  ctx.status = 200;
});
/**
 * @openapi
 * /api/v1/orchestrations:
 *   get:
 *     $ref: 'openapi/v1/orchestrations.yaml#/paths/~1api~1v1~1orchestrations/get'
 */
orchestrationsRouter.get('/orchestrations', async (ctx: Context) => {
  requireAuth(ctx);

  const { projectIds } = await resolveListScope({
    ctx,
    action: 'orchestrations:ListOrchestrations',
    resourceType: 'orchestration',
    projectSelector: 'optional',
  });

  ctx.body = await listOrchestrations({ projectIds, ...parsePagination(ctx) });
});
/**
 * @openapi
 * /api/v1/orchestrations/{orchestration_id}:
 *   get:
 *     $ref: 'openapi/v1/orchestrations.yaml#/paths/~1api~1v1~1orchestrations~1{orchestration_id}/get'
 */
orchestrationsRouter.get(
  '/orchestrations/:orchestration_id',
  async (ctx: Context) => {
    const { projectIds } = await authorizeOrchestrationRead({
      ctx,
      action: 'orchestrations:GetOrchestration',
    });
    const orchestrationId = ctx.params['orchestration_id'] as string;

    const result = await findOrchestration({
      id: orchestrationId,
      projectIds: projectIds ?? undefined,
    });

    if (!result) {
      throw notFound({
        noun: 'Orchestration',
        id: ctx.params.orchestration_id,
      });
    }

    ctx.body = result;
  }
);
/**
 * @openapi
 * /api/v1/orchestrations/{orchestration_id}:
 *   patch:
 *     $ref: 'openapi/v1/orchestrations.yaml#/paths/~1api~1v1~1orchestrations~1{orchestration_id}/patch'
 */
orchestrationsRouter.patch(
  '/orchestrations/:orchestration_id',
  async (ctx: Context) => {
    requireAuth(ctx);
    const { projectIds } = await authorizeOrchestrationWrite({
      ctx,
      action: 'orchestrations:UpdateOrchestration',
    });
    const orchestrationId = ctx.params['orchestration_id'] as string;
    const body = ctx.request.body as RawUpdateBody;

    const result = await updateOrchestration({
      id: orchestrationId,
      projectIds: projectIds ?? undefined,
      ...parseUpdateBody(body),
      expectedVersion: writePreconditionOf(ctx),
      createdBy: requestPrincipalFromCtx(ctx),
      writer: ctx.authUser,
    });

    ctx.body = result;
  }
);
/**
 * @openapi
 * /api/v1/orchestrations/{orchestration_id}:
 *   delete:
 *     $ref: 'openapi/v1/orchestrations.yaml#/paths/~1api~1v1~1orchestrations~1{orchestration_id}/delete'
 */
orchestrationsRouter.delete(
  '/orchestrations/:orchestration_id',
  async (ctx: Context) => {
    const { projectIds, projectPublicId } = await authorizeOrchestrationWrite({
      ctx,
      action: 'orchestrations:DeleteOrchestration',
    });
    const id = ctx.params['orchestration_id'] as string;
    hintAuditResourceForOrchestration({ ctx, id, projectPublicId });
    await deleteOrchestration({ id, projectIds });

    ctx.status = 204;
  }
);
/**
 * @openapi
 * /api/v1/orchestration-runs:
 *   post:
 *     $ref: 'openapi/v1/orchestrations.yaml#/paths/~1api~1v1~1orchestration-runs/post'
 */
orchestrationsRouter.post('/orchestration-runs', async (ctx: Context) => {
  requireAuth(ctx);

  const body = ctx.request.body as {
    orchestration_id?: unknown;
    input?: unknown;
    tool_context?: unknown;
    metadata?: unknown;
    wait?: unknown;
  };
  const orchestrationId =
    typeof body.orchestration_id === 'string'
      ? body.orchestration_id
      : undefined;
  if (!orchestrationId) {
    throw new DomainError('VALIDATION_FAILED', 'orchestration_id is required');
  }
  const idempotencyKey = idempotencyKeyOf(ctx);

  const scope = await resolveStartRunScope(ctx);
  if (!scope) return;

  const input = parseRunInput(body.input);
  const toolContext = parseToolContextBody({
    raw: body.tool_context,
    reservedPrefix: 'refuse',
  });
  // Rejected before the run row is written: an async run answers 201 long
  // before it executes, so a bag the caller cannot be told about later has to
  // fail while the caller is still listening.
  const metadata = parseMetadataBag(body.metadata);
  const authority = captureAuthority({ authUser: ctx.authUser });

  const result = await startOrchestrationRun({
    orchestrationPublicId: orchestrationId,
    projectIds: scope.projectIds,
    input,
    // Persisted on the run, not borrowed from this request: the run's later
    // drives (a worker, a wake, a resume) have no request to read it from.
    toolContext,
    // The caller's own label for this run. Stored beside `input`, never merged
    // into run state.
    metadata,
    // Stored on the run: every later drive of it runs under this authority.
    authority,
    wait: body.wait === true,
    idempotencyKey,
  });

  const { idempotent, ...run } = result;
  ctx.status = idempotent ? 200 : 201;
  ctx.body = run;
});
/**
 * @openapi
 * /api/v1/orchestration-runs:
 *   get:
 *     $ref: 'openapi/v1/orchestrations.yaml#/paths/~1api~1v1~1orchestration-runs/get'
 */
orchestrationsRouter.get('/orchestration-runs', async (ctx: Context) => {
  requireAuth(ctx);
  const orchestrationId = ctx.query['orchestration_id'] as string | undefined;
  const { projectIds, projectPublicId } = await resolveListScope({
    ctx,
    action: 'orchestrations:ListRuns',
    resourceType: 'orchestration_run',
    resourceParent: { type: 'orchestration', id: orchestrationId },
    projectSelector: 'optional',
  });
  const { where: policyWhere, hasAccess } = await compileReadPolicy({
    ctx,
    projectPublicId,
    projectIds,
    action: 'orchestrations:ListRuns',
    resourceType: 'orchestration_run',
    parent: namedListParent(orchestrationId),
  });

  const parentRunId = ctx.query['parent_orchestration_run_id'] as
    string | undefined;

  // Parsed rather than coerced: `nested=maybe` silently becoming `true` would
  // hand back a list the caller did not ask for, and an aggregate over it is
  // wrong by exactly the double-count this filter exists to prevent.
  const nestedRaw = ctx.query['nested'] as string | undefined;
  if (
    nestedRaw !== undefined &&
    nestedRaw !== 'true' &&
    nestedRaw !== 'false'
  ) {
    throw new DomainError(
      'VALIDATION_FAILED',
      "`nested` must be 'true' or 'false'"
    );
  }
  const nested = nestedRaw === undefined ? undefined : nestedRaw === 'true';

  // A parent id already asserts the run has a parent, so pairing it with
  // `nested=false` asks for two contradictory things at once.
  if (parentRunId !== undefined && nested === false) {
    throw new DomainError(
      'VALIDATION_FAILED',
      '`nested=false` contradicts `parent_orchestration_run_id`, which selects runs that have a parent'
    );
  }

  // Repeatable rather than a named "non-terminal" value: which statuses count
  // as live is the caller's policy, not the runtime's.
  const statuses = parseEnumListQuery({
    ctx,
    name: 'status',
    allowed: ORCHESTRATION_RUN_STATUSES,
  }) as OrchestrationRunStatus[] | undefined;

  const result = await listOrchestrationRuns({
    orchestrationPublicId: orchestrationId,
    parentRunId,
    nested,
    statuses,
    projectIds: hasAccess ? (projectIds ?? undefined) : [],
    policyWhere,
    ...parsePagination(ctx),
  });

  ctx.body = result;
});
/**
 * @openapi
 * /api/v1/orchestration-runs/{orchestration_run_id}:
 *   get:
 *     $ref: 'openapi/v1/orchestrations.yaml#/paths/~1api~1v1~1orchestration-runs~1{orchestration_run_id}/get'
 */
orchestrationsRouter.get(
  '/orchestration-runs/:orchestration_run_id',
  async (ctx: Context) => {
    const { projectIds } = await authorizeRunRead({
      ctx,
      action: 'orchestrations:GetRun',
    });
    const orchestrationRunId = ctx.params['orchestration_run_id'] as string;

    const result = await findOrchestrationRun({
      id: orchestrationRunId,
      projectIds: projectIds ?? undefined,
    });

    if (!result) {
      throw notFound({ noun: 'Orchestration run', id: orchestrationRunId });
    }

    ctx.body = result;
  }
);
/**
 * @openapi
 * /api/v1/orchestration-runs/{orchestration_run_id}/cancel:
 *   post:
 *     $ref: 'openapi/v1/orchestrations.yaml#/paths/~1api~1v1~1orchestration-runs~1{orchestration_run_id}~1cancel/post'
 */
orchestrationsRouter.post(
  '/orchestration-runs/:orchestration_run_id/cancel',
  async (ctx: Context) => {
    const orchestrationRunId = ctx.params['orchestration_run_id'] as string;
    const auth = await authorizeRunWrite({
      ctx,
      action: 'orchestrations:CancelRun',
    });

    const result = await cancelOrchestrationRun({
      runPublicId: orchestrationRunId,
      projectIds: auth.projectIds,
    });

    ctx.body = result;
  }
);
/**
 * @openapi
 * /api/v1/orchestration-runs/{orchestration_run_id}/pause:
 *   post:
 *     $ref: 'openapi/v1/orchestrations.yaml#/paths/~1api~1v1~1orchestration-runs~1{orchestration_run_id}~1pause/post'
 */
orchestrationsRouter.post(
  '/orchestration-runs/:orchestration_run_id/pause',
  async (ctx: Context) => {
    const orchestrationRunId = ctx.params['orchestration_run_id'] as string;
    const auth = await authorizeRunWrite({
      ctx,
      action: 'orchestrations:PauseRun',
    });

    const body = ctx.request.body as { reason?: unknown };

    ctx.body = await pauseOrchestrationRun({
      runPublicId: orchestrationRunId,
      projectIds: auth.projectIds,
      reason: typeof body.reason === 'string' ? body.reason : null,
      origin: 'operator',
    });
  }
);
/**
 * @openapi
 * /api/v1/orchestration-runs/{orchestration_run_id}/human-input:
 *   post:
 *     $ref: 'openapi/v1/orchestrations.yaml#/paths/~1api~1v1~1orchestration-runs~1{orchestration_run_id}~1human-input/post'
 */
orchestrationsRouter.post(
  '/orchestration-runs/:orchestration_run_id/human-input',
  async (ctx: Context) => {
    const orchestrationRunId = ctx.params['orchestration_run_id'] as string;
    const auth = await authorizeRunWrite({
      ctx,
      action: 'orchestrations:SubmitHumanInput',
    });

    const body = ctx.request.body as {
      node_id?: unknown;
      output?: unknown;
    };

    const nodeId = typeof body.node_id === 'string' ? body.node_id : undefined;
    const output = (body.output ?? {}) as Record<string, unknown>;

    if (!nodeId) {
      throw new DomainError('VALIDATION_FAILED', 'nodeId is required');
    }

    const result = await submitHumanInput({
      runPublicId: orchestrationRunId,
      projectIds: auth.projectIds,
      nodeId,
      output,
    });

    ctx.body = result;
  }
);
/**
 * @openapi
 * /api/v1/orchestration-runs/{orchestration_run_id}/resume:
 *   post:
 *     $ref: 'openapi/v1/orchestrations.yaml#/paths/~1api~1v1~1orchestration-runs~1{orchestration_run_id}~1resume/post'
 */
orchestrationsRouter.post(
  '/orchestration-runs/:orchestration_run_id/resume',
  async (ctx: Context) => {
    const orchestrationRunId = ctx.params['orchestration_run_id'] as string;
    const auth = await authorizeRunWrite({
      ctx,
      action: 'orchestrations:ResumeRun',
    });

    const result = await resumeOrchestrationRun({
      runPublicId: orchestrationRunId,
      projectIds: auth.projectIds,
    });

    ctx.body = result;
  }
);

// The version-history surface lives in its own file and hangs off this router,
// mirroring `agentVersions.ts` under the agents router.
orchestrationsRouter.use(orchestrationVersionsRouter.routes());
orchestrationsRouter.use(orchestrationVersionsRouter.allowedMethods());
orchestrationsRouter.use(orchestrationNodeExecutionsRouter.routes());
orchestrationsRouter.use(orchestrationNodeExecutionsRouter.allowedMethods());
