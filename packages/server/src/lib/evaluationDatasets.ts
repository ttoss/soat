/**
 * Datasets and their items — the fixtures an eval runs an agent against
 * (the evaluations module doc).
 *
 * Items keep full CRUD on purpose. A run does not depend on them staying put:
 * each `EvalResult` freezes its own copy of the item's `input` and
 * `expected_output`, so editing or deleting a fixture can never rewrite the
 * history of a run that already scored it — and a baseline delta can never
 * report dataset drift as agent regression.
 */
import createDebug from 'debug';

import { db } from '../db';
import { DomainError, notFound } from '../errors';
import {
  assertValid,
  requireName,
  requireOptionalText,
  validateDatasetItemInput,
  validateItemMetadata,
} from './evaluationValidation';
import { getGenerationTurn } from './generationTurn';
import type { ResourceIncludes } from './modelIncludes';
import {
  type ListOrder,
  type Page,
  paginatedList,
  totalListOrder,
} from './pagination';
import { registerResourceFieldMap } from './policyCompiler';
import { projectScopeWhere } from './projectScope';
import { assertStorageQuota, contentBytes, jsonBytes } from './quotaStorage';
import { makeResourceAccessor } from './resourceAccessor';
import { rethrowAsConflict } from './uniqueViolation';

const log = createDebug('soat:evaluations');

registerResourceFieldMap({
  resourceType: 'dataset_item',
  parentType: 'dataset',
  publicIdColumn: { column: 'publicId' },
});

export type DatasetRow = InstanceType<(typeof db)['Dataset']> & {
  project?: InstanceType<(typeof db)['Project']>;
};

type DatasetItemRow = InstanceType<(typeof db)['DatasetItem']> & {
  dataset?: InstanceType<(typeof db)['Dataset']>;
  sourceGeneration?: InstanceType<(typeof db)['Generation']> | null;
};

// ── Mapping ────────────────────────────────────────────────────────────────

export const mapDataset = (dataset: DatasetRow) => {
  return {
    id: dataset.publicId,
    project_id: dataset.project?.publicId,
    name: dataset.name,
    description: dataset.description,
    created_at: dataset.createdAt,
    updated_at: dataset.updatedAt,
  };
};

export const mapDatasetItem = (item: DatasetItemRow) => {
  return {
    id: item.publicId,
    dataset_id: item.dataset?.publicId,
    input: item.input,
    expected_output: item.expectedOutput,
    metadata: item.metadata ?? undefined,
    // Set by the `from-generation` curation route; null for a hand-authored
    // item, and null again if the source generation is later deleted (the FK is
    // `SET NULL` on purpose — the fixture outlives its provenance).
    source_generation_id: item.sourceGeneration?.publicId ?? null,
    created_at: item.createdAt,
    updated_at: item.updatedAt,
  };
};

const datasetIncludes = (): ResourceIncludes => {
  return [{ model: db.Project, as: 'project' }];
};

const datasetItemIncludes = (): ResourceIncludes => {
  return [
    { model: db.Dataset, as: 'dataset' },
    { model: db.Generation, as: 'sourceGeneration' },
  ];
};

export const datasets = makeResourceAccessor<DatasetRow>({
  model: () => {
    return db.Dataset;
  },
  includes: datasetIncludes,
  label: 'Dataset',
});

// ── Datasets ───────────────────────────────────────────────────────────────

export const createDataset = async (args: {
  projectId: number;
  name: unknown;
  description?: unknown;
}): Promise<ReturnType<typeof mapDataset>> => {
  const name = requireName(args.name);
  log('createDataset: projectId=%d name=%s', args.projectId, name);

  let dataset;
  try {
    dataset = await db.Dataset.create({
      projectId: args.projectId,
      name,
      description: requireOptionalText(args.description, 'description') ?? null,
    });
  } catch (error) {
    throw rethrowAsConflict(
      error,
      `A dataset named '${name}' already exists in this project.`
    );
  }

  return mapDataset(await datasets.reload(dataset));
};

export const listDatasets = async (args: {
  projectIds?: number[];
  limit?: number;
  cursor?: string;
}): Promise<Page<ReturnType<typeof mapDataset>>> => {
  log('listDatasets: projectIds=%o', args.projectIds);

  const where: Record<string, unknown> = {};
  Object.assign(where, projectScopeWhere({ projectIds: args.projectIds }));

  return paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: {
      projectIds: args.projectIds,
    },
    where,
    order: [['createdAt', 'DESC']],
    query: ({ where: pageWhere, limit, order }) => {
      return db.Dataset.findAll({
        where: pageWhere,
        include: datasetIncludes(),
        order,
        limit,
      });
    },
    map: (row) => {
      return mapDataset(row as DatasetRow);
    },
  });
};

export const getDataset = async (args: {
  projectIds?: number[];
  id: string;
}): Promise<ReturnType<typeof mapDataset>> => {
  log('getDataset: id=%s', args.id);
  return mapDataset(await datasets.getByPublicId(args));
};

export const updateDataset = async (args: {
  projectIds?: number[];
  id: string;
  name?: unknown;
  description?: unknown;
}): Promise<ReturnType<typeof mapDataset>> => {
  log('updateDataset: id=%s', args.id);

  const dataset = await datasets.getByPublicId({
    id: args.id,
    projectIds: args.projectIds,
  });

  const updates: Record<string, unknown> = {};
  if (args.name !== undefined) updates.name = requireName(args.name);
  if (args.description !== undefined) {
    updates.description = requireOptionalText(args.description, 'description');
  }

  try {
    await dataset.update(updates);
  } catch (error) {
    throw rethrowAsConflict(
      error,
      `A dataset named '${String(updates.name)}' already exists in this project.`
    );
  }

  return mapDataset(await datasets.reload(dataset));
};

/**
 * Deletes a dataset and its items. Evals bound to it go too (FK CASCADE) — an
 * Eval whose dataset is gone has nothing to run, and leaving it behind would
 * only fail at the next run start.
 */
export const deleteDataset = async (args: {
  projectIds?: number[];
  id: string;
}): Promise<void> => {
  log('deleteDataset: id=%s', args.id);
  const dataset = await datasets.getByPublicId({
    id: args.id,
    projectIds: args.projectIds,
  });
  await dataset.destroy();
};

// ── Items ──────────────────────────────────────────────────────────────────

/**
 * Loads one item, authorized against its **parent dataset** — the item row
 * carries no project column of its own.
 */
const findItem = async (args: {
  projectIds?: number[];
  datasetId: string;
  itemId: string;
}): Promise<DatasetItemRow> => {
  const dataset = await datasets.getByPublicId({
    id: args.datasetId,
    projectIds: args.projectIds,
  });

  const item = (await db.DatasetItem.findOne({
    where: { publicId: args.itemId, datasetId: dataset.id as number },
    include: datasetItemIncludes(),
  })) as DatasetItemRow | null;

  if (!item) {
    throw notFound({ noun: 'Dataset item', id: args.itemId });
  }
  return item;
};

/**
 * Loads an item by its **own** public id, with no parent-dataset scope.
 *
 * The item routes all address an item through its dataset, which is what
 * authorizes them. A formation module has no such path: apply hands it a
 * physical resource id and nothing else, and the template's project already
 * authorized the deploy. Returns `null` when the item is gone, which is how the
 * formation reader reports drift.
 */
export const findDatasetItemById = async (args: {
  itemId: string;
}): Promise<ReturnType<typeof mapDatasetItem> | null> => {
  log('findDatasetItemById: itemId=%s', args.itemId);
  const item = (await db.DatasetItem.findOne({
    where: { publicId: args.itemId },
    include: datasetItemIncludes(),
  })) as DatasetItemRow | null;
  return item ? mapDatasetItem(item) : null;
};

/**
 * The bytes a fixture adds to the project's footprint, in the three columns the
 * storage snapshot sums for a `dataset_items` row.
 *
 * A dataset item is a corpus write like a document or a memory, so the
 * project's `storage_bytes` cap bounds it. An `eval_results` row is
 * not: those are written while a run executes, where a refusal would abandon a
 * run already under way — the same reason a conversation message and a
 * mid-turn memory write are exempt.
 */
const datasetItemBytes = (args: {
  input: unknown;
  expectedOutput: unknown;
  metadata: unknown;
}): number => {
  return (
    jsonBytes(args.input) +
    contentBytes(
      typeof args.expectedOutput === 'string' ? args.expectedOutput : null
    ) +
    jsonBytes(args.metadata)
  );
};

export const createDatasetItem = async (args: {
  projectIds?: number[];
  datasetId: string;
  input: unknown;
  expectedOutput?: unknown;
  metadata?: unknown;
}): Promise<ReturnType<typeof mapDatasetItem>> => {
  log('createDatasetItem: datasetId=%s', args.datasetId);

  const dataset = await datasets.getByPublicId({
    id: args.datasetId,
    projectIds: args.projectIds,
  });

  assertValid(validateDatasetItemInput(args.input));
  assertValid(validateItemMetadata(args.metadata));

  await assertStorageQuota({
    projectId: dataset.projectId,
    addedBytes: datasetItemBytes({
      input: args.input,
      expectedOutput: args.expectedOutput,
      metadata: args.metadata,
    }),
  });

  const item = await db.DatasetItem.create({
    datasetId: dataset.id as number,
    input: args.input,
    expectedOutput:
      requireOptionalText(args.expectedOutput, 'expected_output') ?? null,
    metadata: (args.metadata as object | null | undefined) ?? null,
  });

  return mapDatasetItem(
    await findItem({
      projectIds: args.projectIds,
      datasetId: args.datasetId,
      itemId: item.publicId,
    })
  );
};

/**
 * Curates a real, completed generation into a dataset item.
 *
 * The platform already stored what a fixture needs, but only as observability
 * records; this is the one operation that makes them addressable as a
 * replayable unit, so an evaluation set can be built from production traffic.
 *
 * The item is a **copy**, not a view, so it keeps working after the
 * generation's content is purged. `source_generation_id` records provenance and
 * goes null if the generation is deleted, so a purge can never quietly stop a
 * suite from running.
 */
export const createDatasetItemFromGeneration = async (args: {
  projectIds?: number[];
  datasetId: string;
  generationId: unknown;
  expectedOutput?: unknown;
  metadata?: unknown;
}): Promise<ReturnType<typeof mapDatasetItem>> => {
  if (
    typeof args.generationId !== 'string' ||
    args.generationId.trim() === ''
  ) {
    throw new DomainError(
      'VALIDATION_FAILED',
      'generation_id is required and must be a non-empty string.'
    );
  }

  log(
    'createDatasetItemFromGeneration: datasetId=%s generationId=%s',
    args.datasetId,
    args.generationId
  );

  const dataset = await datasets.getByPublicId({
    id: args.datasetId,
    projectIds: args.projectIds,
  });

  const turn = await getGenerationTurn({
    generationId: args.generationId,
    projectIds: args.projectIds,
  });

  // A cross-project fixture would be invisible to everyone who can run the
  // suite. Checked explicitly because `projectIds` is `undefined` for an
  // unscoped principal, for whom both lookups above succeed across projects.
  if (turn.projectDbId !== dataset.projectId) {
    throw new DomainError(
      'VALIDATION_FAILED',
      `Generation '${args.generationId}' belongs to a different project than dataset '${args.datasetId}'.`
    );
  }

  assertValid(validateDatasetItemInput(turn.inputMessages));
  assertValid(validateItemMetadata(args.metadata));

  // The caller's reference answer wins; otherwise the turn's own answer becomes
  // the baseline a scorer compares future runs against. `null` is a deliberate
  // "no reference answer", so only `undefined` falls through to the derived one.
  const expectedOutput = requireOptionalText(
    args.expectedOutput,
    'expected_output'
  );

  await assertStorageQuota({
    projectId: dataset.projectId,
    addedBytes: datasetItemBytes({
      input: turn.inputMessages,
      expectedOutput:
        expectedOutput === undefined ? turn.outputText : expectedOutput,
      metadata: args.metadata,
    }),
  });

  const item = await db.DatasetItem.create({
    datasetId: dataset.id as number,
    input: turn.inputMessages,
    expectedOutput:
      expectedOutput === undefined ? turn.outputText : expectedOutput,
    metadata: (args.metadata as object | null | undefined) ?? null,
    sourceGenerationId: turn.generationDbId,
  });

  return mapDatasetItem(
    await findItem({
      projectIds: args.projectIds,
      datasetId: args.datasetId,
      itemId: item.publicId,
    })
  );
};

const DATASET_ITEM_ORDER: ListOrder = [['createdAt', 'ASC']];

/** The order a dataset's items are listed in, and a run replays them in. */
export const datasetItemOrder = totalListOrder({ order: DATASET_ITEM_ORDER });

export const listDatasetItems = async (args: {
  projectIds?: number[];
  datasetId: string;
  /** The compiled read policy: only the items evaluation allows. */
  policyWhere?: Record<string, unknown>;
  limit?: number;
  cursor?: string;
}): Promise<Page<ReturnType<typeof mapDatasetItem>>> => {
  log('listDatasetItems: datasetId=%s', args.datasetId);

  const dataset = await datasets.getByPublicId({
    id: args.datasetId,
    projectIds: args.projectIds,
  });

  return paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: {
      projectIds: args.projectIds,
      datasetId: args.datasetId,
    },
    where: { datasetId: dataset.id as number, ...args.policyWhere },
    order: DATASET_ITEM_ORDER,
    query: ({ where: pageWhere, limit, order }) => {
      return db.DatasetItem.findAll({
        where: pageWhere,
        include: datasetItemIncludes(),
        order,
        limit,
      });
    },
    map: (row) => {
      return mapDatasetItem(row as DatasetItemRow);
    },
  });
};

export const updateDatasetItem = async (args: {
  projectIds?: number[];
  datasetId: string;
  itemId: string;
  input?: unknown;
  expectedOutput?: unknown;
  metadata?: unknown;
}): Promise<ReturnType<typeof mapDatasetItem>> => {
  log('updateDatasetItem: datasetId=%s itemId=%s', args.datasetId, args.itemId);

  const item = await findItem({
    projectIds: args.projectIds,
    datasetId: args.datasetId,
    itemId: args.itemId,
  });

  const updates: Record<string, unknown> = {};
  if (args.input !== undefined) {
    assertValid(validateDatasetItemInput(args.input));
    updates.input = args.input;
  }
  if (args.expectedOutput !== undefined) {
    updates.expectedOutput = requireOptionalText(
      args.expectedOutput,
      'expected_output'
    );
  }
  if (args.metadata !== undefined) {
    assertValid(validateItemMetadata(args.metadata));
    updates.metadata = args.metadata as object | null;
  }

  await item.update(updates);

  return mapDatasetItem(
    await findItem({
      projectIds: args.projectIds,
      datasetId: args.datasetId,
      itemId: args.itemId,
    })
  );
};

/**
 * Deletes an item. Results of runs that already scored it stay intact — they
 * carry their own frozen copies and only lose the `dataset_item_id` link.
 */
export const deleteDatasetItem = async (args: {
  projectIds?: number[];
  datasetId: string;
  itemId: string;
}): Promise<void> => {
  log('deleteDatasetItem: datasetId=%s itemId=%s', args.datasetId, args.itemId);
  const item = await findItem(args);
  await item.destroy();
};
