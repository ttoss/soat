import { Router } from '@ttoss/http-server';
import type { Context } from 'src/Context';
import {
  createDataset,
  datasets,
  deleteDataset,
  getDataset,
  listDatasets,
  updateDataset,
} from 'src/lib/evaluationDatasets';
import { dryRunProbes } from 'src/lib/evaluationProbeDryRun';
import {
  getEvalRun,
  listEvalResults,
  listEvalRuns,
} from 'src/lib/evaluationRunReads';
import { cancelEvalRun, startEvalRun } from 'src/lib/evaluationRuns';
import {
  createEval,
  deleteEval,
  evals,
  getEval,
  listEvals,
  updateEval,
} from 'src/lib/evaluations';
import { parseMetadataBag } from 'src/lib/metadataBag';
import { emptyPage } from 'src/lib/pagination';
import { readsShowing } from 'src/lib/permissionCatalog';
import { projectSrn } from 'src/lib/srnNames';
import { captureAuthority } from 'src/lib/workAuthority';
import { setAuditResourceHint } from 'src/middleware/audit';

import {
  parsePagination,
  parseToolContextBody,
  requireAuth,
  resolveWriteProjectId,
} from './helpers';
import { resolveListScope } from './listScope';
import { compileChildList } from './readPolicy';
import { makeItemRouteAuthorizer } from './resourceAccess';

const evaluationsRouter = new Router<Context>();

/**
 * A dataset **item** and an eval **run** carry no project of their own, so they
 * authorize through the parent the path names — the way a memory authorizes
 * through its store. That parent is also the resource a policy author names:
 * `srn:project/<project>/dataset/<dataset_id>` covers every item in it.
 *
 * Which refusal each route answers is decided by what its action *does*, not by
 * which helper it happened to reach for: a read hides the resource (`404`), a
 * write refuses it (`403`). This module reached for `requireProjectAccess`
 * everywhere, including on its reads — and preserving that literally would have
 * turned a cross-project read from `404` into `403`, announcing across a tenant
 * boundary that a dataset exists.
 */
const datasetAccess = makeItemRouteAuthorizer({
  findScope: datasets.findScope,
  resourceType: 'dataset',
  shownBy: readsShowing({ module: 'evaluations', noun: 'Dataset' }),
  param: 'dataset_id',
  label: 'Dataset',
});

export const evalAccess = makeItemRouteAuthorizer({
  findScope: evals.findScope,
  resourceType: 'eval',
  shownBy: readsShowing({ module: 'evaluations', noun: 'Eval' }),
  param: 'eval_id',
  label: 'Eval',
});

export const evalRunAccess = makeItemRouteAuthorizer({
  findScope: evals.findScope,
  resourceType: 'eval_run',
  parentType: 'eval',
  childParam: 'eval_run_id',
  shownBy: readsShowing({ module: 'evaluations', noun: 'Eval' }),
  param: 'eval_id',
  label: 'Eval',
});

const parseStringOrUndefined = (value: unknown): string | undefined => {
  return typeof value === 'string' ? value : undefined;
};

// ── Datasets ───────────────────────────────────────────────────────────────

/**
 * @openapi
 * /api/v1/datasets:
 *   post:
 *     $ref: 'openapi/v1/evaluations.yaml#/paths/~1api~1v1~1datasets/post'
 */
evaluationsRouter.post('/datasets', async (ctx: Context) => {
  const body = ctx.request.body as Record<string, unknown>;

  const projectId = await resolveWriteProjectId({
    ctx,
    projectPublicId: parseStringOrUndefined(body.project_id),
    action: 'evaluations:CreateDataset',
    resourceType: 'dataset',
  });

  ctx.status = 201;
  ctx.body = await createDataset({
    projectId: Number(projectId),
    name: body.name,
    description: body.description,
  });
});

/**
 * @openapi
 * /api/v1/datasets:
 *   get:
 *     $ref: 'openapi/v1/evaluations.yaml#/paths/~1api~1v1~1datasets/get'
 */
evaluationsRouter.get('/datasets', async (ctx: Context) => {
  const { projectIds } = await resolveListScope({
    ctx,
    action: 'evaluations:ListDatasets',
    resourceType: 'dataset',
    projectSelector: 'optional',
  });

  ctx.body = await listDatasets({ projectIds, ...parsePagination(ctx) });
});

/**
 * @openapi
 * /api/v1/datasets/{dataset_id}:
 *   get:
 *     $ref: 'openapi/v1/evaluations.yaml#/paths/~1api~1v1~1datasets~1{dataset_id}/get'
 */
evaluationsRouter.get('/datasets/:dataset_id', async (ctx: Context) => {
  const { projectIds } = await datasetAccess.authorizeRead({
    ctx,
    action: 'evaluations:GetDataset',
  });
  ctx.body = await getDataset({ projectIds, id: ctx.params.dataset_id });
});

/**
 * @openapi
 * /api/v1/datasets/{dataset_id}:
 *   put:
 *     $ref: 'openapi/v1/evaluations.yaml#/paths/~1api~1v1~1datasets~1{dataset_id}/put'
 */
evaluationsRouter.put('/datasets/:dataset_id', async (ctx: Context) => {
  const { projectIds } = await datasetAccess.authorizeWrite({
    ctx,
    action: 'evaluations:UpdateDataset',
  });
  const body = ctx.request.body as Record<string, unknown>;

  ctx.body = await updateDataset({
    projectIds,
    id: ctx.params.dataset_id,
    name: body.name,
    description: body.description,
  });
});

/**
 * @openapi
 * /api/v1/datasets/{dataset_id}:
 *   delete:
 *     $ref: 'openapi/v1/evaluations.yaml#/paths/~1api~1v1~1datasets~1{dataset_id}/delete'
 */
evaluationsRouter.delete('/datasets/:dataset_id', async (ctx: Context) => {
  const { projectIds } = await datasetAccess.authorizeWrite({
    ctx,
    action: 'evaluations:DeleteDataset',
  });

  // `204 No Content` leaves the audit middleware no body to derive the
  // project/SRN from, so the resolved resource is handed over before the
  // delete runs (see `setAuditResourceHint`).
  const dataset = await getDataset({ projectIds, id: ctx.params.dataset_id });
  setAuditResourceHint(ctx, {
    projectPublicId: dataset.project_id,
    resourceSrn: projectSrn({
      projectId: dataset.project_id,
      type: 'dataset',
      id: dataset.id,
    }),
    resourcePublicId: dataset.id,
  });

  await deleteDataset({ projectIds, id: ctx.params.dataset_id });
  ctx.status = 204;
});

// ── Evals ──────────────────────────────────────────────────────────────────

/**
 * @openapi
 * /api/v1/evals:
 *   post:
 *     $ref: 'openapi/v1/evaluations.yaml#/paths/~1api~1v1~1evals/post'
 */
evaluationsRouter.post('/evals', async (ctx: Context) => {
  requireAuth(ctx);
  const body = ctx.request.body as Record<string, unknown>;

  const projectId = await resolveWriteProjectId({
    ctx,
    projectPublicId: parseStringOrUndefined(body.project_id),
    action: 'evaluations:CreateEval',
    resourceType: 'eval',
  });

  ctx.status = 201;
  ctx.body = await createEval({
    projectId: Number(projectId),
    name: body.name,
    agentId: body.agent_id,
    datasetId: body.dataset_id,
    scorers: body.scorers,
    passThreshold: body.pass_threshold,
    groupBy: body.group_by,
    policyIds: body.policy_ids as string[] | undefined,
    evidence: body.evidence,
    claim: body.claim,
    criteria: body.criteria,
    writer: ctx.authUser,
  });
});

/**
 * @openapi
 * /api/v1/evals:
 *   get:
 *     $ref: 'openapi/v1/evaluations.yaml#/paths/~1api~1v1~1evals/get'
 */
evaluationsRouter.get('/evals', async (ctx: Context) => {
  const { projectIds } = await resolveListScope({
    ctx,
    action: 'evaluations:ListEvals',
    resourceType: 'eval',
    projectSelector: 'optional',
  });

  ctx.body = await listEvals({ projectIds, ...parsePagination(ctx) });
});

/**
 * @openapi
 * /api/v1/evals/{eval_id}:
 *   get:
 *     $ref: 'openapi/v1/evaluations.yaml#/paths/~1api~1v1~1evals~1{eval_id}/get'
 */
evaluationsRouter.get('/evals/:eval_id', async (ctx: Context) => {
  const { projectIds } = await evalAccess.authorizeRead({
    ctx,
    action: 'evaluations:GetEval',
  });
  ctx.body = await getEval({ projectIds, id: ctx.params.eval_id });
});

/**
 * @openapi
 * /api/v1/evals/{eval_id}:
 *   put:
 *     $ref: 'openapi/v1/evaluations.yaml#/paths/~1api~1v1~1evals~1{eval_id}/put'
 */
evaluationsRouter.put('/evals/:eval_id', async (ctx: Context) => {
  const { projectIds } = await evalAccess.authorizeWrite({
    ctx,
    action: 'evaluations:UpdateEval',
  });
  requireAuth(ctx);
  const body = ctx.request.body as Record<string, unknown>;

  ctx.body = await updateEval({
    projectIds,
    id: ctx.params.eval_id,
    name: body.name,
    agentId: body.agent_id,
    datasetId: body.dataset_id,
    scorers: body.scorers,
    passThreshold: body.pass_threshold,
    groupBy: body.group_by,
    policyIds: body.policy_ids as string[] | undefined,
    evidence: body.evidence,
    claim: body.claim,
    criteria: body.criteria,
    writer: ctx.authUser,
  });
});

/**
 * @openapi
 * /api/v1/evals/{eval_id}:
 *   delete:
 *     $ref: 'openapi/v1/evaluations.yaml#/paths/~1api~1v1~1evals~1{eval_id}/delete'
 */
evaluationsRouter.delete('/evals/:eval_id', async (ctx: Context) => {
  const { projectIds } = await evalAccess.authorizeWrite({
    ctx,
    action: 'evaluations:DeleteEval',
  });

  const evaluation = await getEval({ projectIds, id: ctx.params.eval_id });
  setAuditResourceHint(ctx, {
    projectPublicId: evaluation.project_id,
    resourceSrn: projectSrn({
      projectId: evaluation.project_id,
      type: 'eval',
      id: evaluation.id,
    }),
    resourcePublicId: evaluation.id,
  });

  await deleteEval({ projectIds, id: ctx.params.eval_id });
  ctx.status = 204;
});

// ── Eval runs ──────────────────────────────────────────────────────────────

/**
 * @openapi
 * /api/v1/evals/{eval_id}/probes:
 *   post:
 *     $ref: 'openapi/v1/evaluations.yaml#/paths/~1api~1v1~1evals~1{eval_id}~1probes/post'
 */
evaluationsRouter.post('/evals/:eval_id/probes', async (ctx: Context) => {
  const { projectIds, projectPublicId } = await evalAccess.authorizeWrite({
    ctx,
    action: 'evaluations:RunEval',
  });
  ctx.body = await dryRunProbes({
    authority: captureAuthority({ authUser: ctx.authUser, projectPublicId }),
    projectIds,
    evalId: ctx.params.eval_id,
  });
});

/**
 * @openapi
 * /api/v1/evals/{eval_id}/runs:
 *   post:
 *     $ref: 'openapi/v1/evaluations.yaml#/paths/~1api~1v1~1evals~1{eval_id}~1runs/post'
 */
evaluationsRouter.post('/evals/:eval_id/runs', async (ctx: Context) => {
  const { projectIds, projectPublicId } = await evalAccess.authorizeWrite({
    ctx,
    action: 'evaluations:RunEval',
  });
  const body = ctx.request.body as Record<string, unknown>;

  ctx.status = 201;
  ctx.body = await startEvalRun({
    authority: captureAuthority({ authUser: ctx.authUser, projectPublicId }),
    projectIds,
    evalId: ctx.params.eval_id,
    wait: body.wait,
    agentVersion: body.agent_version,
    baselineRunId: body.baseline_run_id,
    // Rejected here, before the run row exists: a queued run answers 201 long
    // before it scores anything.
    metadata: parseMetadataBag(body.metadata),
    toolContext: parseToolContextBody({
      raw: body.tool_context,
      reservedPrefix: 'refuse',
    }),
  });
});

/**
 * @openapi
 * /api/v1/evals/{eval_id}/runs:
 *   get:
 *     $ref: 'openapi/v1/evaluations.yaml#/paths/~1api~1v1~1evals~1{eval_id}~1runs/get'
 */
evaluationsRouter.get('/evals/:eval_id/runs', async (ctx: Context) => {
  const { projectIds, projectPublicId } = await evalRunAccess.authorizeRead({
    ctx,
    action: 'evaluations:ListEvalRuns',
  });
  const policyWhere = await compileChildList({
    ctx,
    projectPublicId,
    action: 'evaluations:ListEvalRuns',
    resourceType: 'eval_run',
    parentId: ctx.params.eval_id,
  });

  ctx.body =
    policyWhere === null
      ? emptyPage(parsePagination(ctx))
      : await listEvalRuns({
          projectIds,
          evalId: ctx.params.eval_id,
          policyWhere,
          ...parsePagination(ctx),
        });
});

/**
 * @openapi
 * /api/v1/evals/{eval_id}/runs/{eval_run_id}:
 *   get:
 *     $ref: 'openapi/v1/evaluations.yaml#/paths/~1api~1v1~1evals~1{eval_id}~1runs~1{eval_run_id}/get'
 */
evaluationsRouter.get(
  '/evals/:eval_id/runs/:eval_run_id',
  async (ctx: Context) => {
    const { projectIds } = await evalRunAccess.authorizeRead({
      ctx,
      action: 'evaluations:GetEvalRun',
    });

    ctx.body = await getEvalRun({
      projectIds,
      evalId: ctx.params.eval_id,
      runId: ctx.params.eval_run_id,
    });
  }
);

/**
 * @openapi
 * /api/v1/evals/{eval_id}/runs/{eval_run_id}/results:
 *   get:
 *     $ref: 'openapi/v1/evaluations.yaml#/paths/~1api~1v1~1evals~1{eval_id}~1runs~1{eval_run_id}~1results/get'
 */
evaluationsRouter.get(
  '/evals/:eval_id/runs/:eval_run_id/results',
  async (ctx: Context) => {
    const { projectIds } = await evalRunAccess.authorizeRead({
      ctx,
      action: 'evaluations:ListEvalResults',
    });

    ctx.body = await listEvalResults({
      projectIds,
      evalId: ctx.params.eval_id,
      runId: ctx.params.eval_run_id,
      ...parsePagination(ctx),
    });
  }
);

/**
 * @openapi
 * /api/v1/evals/{eval_id}/runs/{eval_run_id}/cancel:
 *   post:
 *     $ref: 'openapi/v1/evaluations.yaml#/paths/~1api~1v1~1evals~1{eval_id}~1runs~1{eval_run_id}~1cancel/post'
 */
evaluationsRouter.post(
  '/evals/:eval_id/runs/:eval_run_id/cancel',
  async (ctx: Context) => {
    const { projectIds } = await evalRunAccess.authorizeWrite({
      ctx,
      action: 'evaluations:CancelEvalRun',
    });

    ctx.body = await cancelEvalRun({
      projectIds,
      evalId: ctx.params.eval_id,
      runId: ctx.params.eval_run_id,
    });
  }
);

export { evaluationsRouter };
