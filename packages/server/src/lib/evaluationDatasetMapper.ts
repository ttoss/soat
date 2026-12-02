/** The wire shape of a dataset and its items, and the rows they map from. */
import { db } from '../db';
import type { ResourceIncludes } from './modelIncludes';
import { rowSrn } from './srnNames';

export type DatasetRow = InstanceType<(typeof db)['Dataset']> & {
  project?: InstanceType<(typeof db)['Project']>;
};

export type DatasetItemRow = InstanceType<(typeof db)['DatasetItem']> & {
  dataset?: InstanceType<(typeof db)['Dataset']> & {
    project?: InstanceType<(typeof db)['Project']>;
  };
  sourceGeneration?: InstanceType<(typeof db)['Generation']> | null;
};

// ── Mapping ────────────────────────────────────────────────────────────────

export const mapDataset = (dataset: DatasetRow) => {
  return {
    id: dataset.publicId,
    srn: rowSrn({ type: 'dataset', row: dataset }),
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
    srn: rowSrn({
      type: 'dataset_item',
      row: item,
      parent: { type: 'dataset', row: item.dataset },
    }),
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

export const datasetIncludes = (): ResourceIncludes => {
  return [{ model: db.Project, as: 'project' }];
};

export const datasetItemIncludes = (): ResourceIncludes => {
  return [
    {
      model: db.Dataset,
      as: 'dataset',
      include: [{ model: db.Project, as: 'project' }],
    },
    { model: db.Generation, as: 'sourceGeneration' },
  ];
};
