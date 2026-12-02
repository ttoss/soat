import { Router } from '@ttoss/http-server';
import type { Context } from 'src/Context';
import {
  createDatasetItem,
  createDatasetItemFromGeneration,
  datasets,
  deleteDatasetItem,
  listDatasetItems,
  updateDatasetItem,
} from 'src/lib/evaluationDatasets';
import { generations } from 'src/lib/generations';
import { readNullableMetadataBag } from 'src/lib/metadataBag';
import { emptyPage } from 'src/lib/pagination';
import { readsShowing } from 'src/lib/permissionCatalog';

import { parsePagination } from './helpers';
import { compileChildList } from './readPolicy';
import { authorizeResource, makeItemRouteAuthorizer } from './resourceAccess';

/** A dataset's items, each named under it: `…/dataset/<id>/dataset_item/<item_id>`. */
const datasetItemsRouter = new Router<Context>();

const datasetItemAccess = makeItemRouteAuthorizer({
  findScope: datasets.findScope,
  resourceType: 'dataset_item',
  parentType: 'dataset',
  childParam: 'item_id',
  shownBy: readsShowing({ module: 'evaluations', noun: 'Dataset' }),
  param: 'dataset_id',
  label: 'Dataset',
});

/**
 * @openapi
 * /api/v1/datasets/{dataset_id}/items:
 *   post:
 *     $ref: 'openapi/v1/evaluations.yaml#/paths/~1api~1v1~1datasets~1{dataset_id}~1items/post'
 */
datasetItemsRouter.post('/datasets/:dataset_id/items', async (ctx: Context) => {
  const { projectIds } = await datasetItemAccess.authorizeWrite({
    ctx,
    action: 'evaluations:CreateDatasetItem',
  });
  const body = ctx.request.body as Record<string, unknown>;

  ctx.status = 201;
  ctx.body = await createDatasetItem({
    projectIds,
    datasetId: ctx.params.dataset_id,
    input: body.input,
    expectedOutput: body.expected_output,
    metadata: readNullableMetadataBag(body.metadata),
  });
});

/**
 * @openapi
 * /api/v1/datasets/{dataset_id}/items/from-generation:
 *   post:
 *     $ref: 'openapi/v1/evaluations.yaml#/paths/~1api~1v1~1datasets~1{dataset_id}~1items~1from-generation/post'
 */
datasetItemsRouter.post(
  '/datasets/:dataset_id/items/from-generation',
  async (ctx: Context) => {
    const { projectIds } = await datasetItemAccess.authorizeWrite({
      ctx,
      action: 'evaluations:CreateDatasetItem',
    });

    const body = ctx.request.body as Record<string, unknown>;

    // Curating copies a generation's content into an item, so without the read
    // check `evaluations:CreateDatasetItem` alone would be a way to read turns a
    // principal cannot fetch through `GET /generations/{id}`. It names the
    // generation's own SRN, as that route does.
    //
    // A body carrying no usable id authorizes nothing because it reads nothing:
    // `createDatasetItemFromGeneration` rejects it before a generation is
    // loaded.
    const generationId = body.generation_id;
    const generationAccess =
      typeof generationId === 'string' && generationId.trim() !== ''
        ? await authorizeResource({
            ctx,
            scope: await generations.findScope({ id: generationId }),
            resourceType: 'generation',
            shownBy: readsShowing({
              module: 'generations',
              noun: 'Generation',
            }),
            resourceId: generationId,
            label: 'Generation',
            // The generation is a *referenced* entity here, not the route's
            // subject, so it keeps the module's referenced-entity code rather
            // than the plain `RESOURCE_NOT_FOUND` its own routes answer.
            errorCode: 'GENERATION_NOT_FOUND',
            action: 'generations:GetGeneration',
            onDenied: 'refuse',
          })
        : undefined;

    ctx.status = 201;
    ctx.body = await createDatasetItemFromGeneration({
      // Both projects, because the two lookups behind this call are scoped by
      // one filter: the dataset's and the generation's, each already authorized
      // above. Narrowing to the dataset's alone would make a generation in
      // another project read as missing, where the lib has a `400` naming the
      // mismatch — the far more useful answer for a caller who can see both.
      projectIds: [
        ...new Set([...projectIds, ...(generationAccess?.projectIds ?? [])]),
      ],
      datasetId: ctx.params.dataset_id,
      generationId,
      expectedOutput: body.expected_output,
      metadata: readNullableMetadataBag(body.metadata),
    });
  }
);

/**
 * @openapi
 * /api/v1/datasets/{dataset_id}/items:
 *   get:
 *     $ref: 'openapi/v1/evaluations.yaml#/paths/~1api~1v1~1datasets~1{dataset_id}~1items/get'
 */
datasetItemsRouter.get('/datasets/:dataset_id/items', async (ctx: Context) => {
  const { projectIds, projectPublicId } = await datasetItemAccess.authorizeRead(
    { ctx, action: 'evaluations:ListDatasetItems' }
  );
  const policyWhere = await compileChildList({
    ctx,
    projectPublicId,
    action: 'evaluations:ListDatasetItems',
    resourceType: 'dataset_item',
    parentId: ctx.params.dataset_id,
  });

  ctx.body =
    policyWhere === null
      ? emptyPage(parsePagination(ctx))
      : await listDatasetItems({
          projectIds,
          datasetId: ctx.params.dataset_id,
          policyWhere,
          ...parsePagination(ctx),
        });
});

/**
 * @openapi
 * /api/v1/datasets/{dataset_id}/items/{item_id}:
 *   put:
 *     $ref: 'openapi/v1/evaluations.yaml#/paths/~1api~1v1~1datasets~1{dataset_id}~1items~1{item_id}/put'
 */
datasetItemsRouter.put(
  '/datasets/:dataset_id/items/:item_id',
  async (ctx: Context) => {
    const { projectIds } = await datasetItemAccess.authorizeWrite({
      ctx,
      action: 'evaluations:UpdateDatasetItem',
    });
    const body = ctx.request.body as Record<string, unknown>;

    ctx.body = await updateDatasetItem({
      projectIds,
      datasetId: ctx.params.dataset_id,
      itemId: ctx.params.item_id,
      input: body.input,
      expectedOutput: body.expected_output,
      metadata: readNullableMetadataBag(body.metadata),
    });
  }
);

/**
 * @openapi
 * /api/v1/datasets/{dataset_id}/items/{item_id}:
 *   delete:
 *     $ref: 'openapi/v1/evaluations.yaml#/paths/~1api~1v1~1datasets~1{dataset_id}~1items~1{item_id}/delete'
 */
datasetItemsRouter.delete(
  '/datasets/:dataset_id/items/:item_id',
  async (ctx: Context) => {
    const { projectIds } = await datasetItemAccess.authorizeWrite({
      ctx,
      action: 'evaluations:DeleteDatasetItem',
    });

    await deleteDatasetItem({
      projectIds,
      datasetId: ctx.params.dataset_id,
      itemId: ctx.params.item_id,
    });
    ctx.status = 204;
  }
);

export { datasetItemsRouter };
