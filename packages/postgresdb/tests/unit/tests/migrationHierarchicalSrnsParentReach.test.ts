import type { Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_hierarchical_srns_parent_reach_${process.pid}`;
const SPLIT = '2026-12-01-evaluation-action-split';
const NAME = '2026-12-02-hierarchical-srns';

const literal = (value: unknown) => {
  return `'${JSON.stringify(value).replaceAll("'", "''")}'`;
};

const allow = (args: {
  action: string[];
  resource: string[];
  condition?: unknown;
}) => {
  return { statement: [{ effect: 'Allow', ...args }] };
};

/**
 * Stored policy documents, each beside what it reads after the evaluations
 * split and the hierarchical rewrite: an `Allow` on a parent keeps the actions
 * its name alone reached on the child routes, and loses those the child's own
 * name gated.
 */
const CASES: Array<{ name: string; before: unknown; after: unknown }> = [
  {
    name: "an eval's runs, read through the eval",
    before: allow({
      action: ['evaluations:GetEval'],
      resource: ['srn:proj_A:eval:eval_1'],
    }),
    after: allow({
      action: ['evaluations:GetEval', 'evaluations:GetEvalRun'],
      resource: ['srn:project/proj_A/eval/eval_1'],
    }),
  },
  {
    name: "a dataset's items, written through the dataset",
    before: allow({
      action: ['evaluations:CreateDataset'],
      resource: ['srn:proj_A:dataset:ds_1'],
    }),
    after: allow({
      action: [
        'evaluations:CreateDataset',
        'evaluations:UpdateDataset',
        'evaluations:CreateDatasetItem',
        'evaluations:UpdateDatasetItem',
        'evaluations:DeleteDatasetItem',
      ],
      resource: ['srn:project/proj_A/dataset/ds_1'],
    }),
  },
  {
    name: "an orchestration's runs, read through the orchestration",
    before: allow({
      action: ['orchestrations:GetRun'],
      resource: ['srn:proj_A:orchestration:orch_1'],
    }),
    after: allow({
      action: ['orchestrations:GetRun'],
      resource: ['srn:project/proj_A/orchestration/orch_1'],
    }),
  },
  {
    name: "a store's memories, read through the store",
    before: allow({
      action: ['memories:GetMemory'],
      resource: ['srn:proj_A:memory_store:mem_store_1'],
    }),
    after: allow({
      action: ['memories:GetMemory'],
      resource: ['srn:project/proj_A/memory_store/mem_store_1'],
    }),
  },
  {
    name: "a collection's items, which their own name gated",
    before: allow({
      action: ['collections:GetCollection', 'collections:GetCollectionItem'],
      resource: ['srn:proj_A:collection:col_1'],
    }),
    after: allow({
      action: ['collections:GetCollection'],
      resource: ['srn:project/proj_A/collection/col_1'],
    }),
  },
  {
    name: 'a type condition on the eval, which its run routes matched',
    before: allow({
      action: ['evaluations:*'],
      resource: ['*'],
      condition: { StringEquals: { 'iam:ResourceType': 'eval' } },
    }),
    after: {
      statement: [
        {
          effect: 'Allow',
          action: ['evaluations:*'],
          resource: ['*'],
          condition: { StringEquals: { 'iam:ResourceType': 'eval' } },
        },
        {
          effect: 'Allow',
          action: [
            'evaluations:CancelEvalRun',
            'evaluations:GetEvalRun',
            'evaluations:LabelEvalResult',
            'evaluations:ListEvalResults',
            'evaluations:ListEvalRuns',
          ],
          resource: ['*'],
          condition: { StringEquals: { 'iam:ResourceType': 'eval_run' } },
        },
      ],
    },
  },
  {
    name: 'a type condition on the eval, naming one action its runs split from',
    before: allow({
      action: ['evaluations:GetEval'],
      resource: ['*'],
      condition: { StringEquals: { 'iam:ResourceType': 'eval' } },
    }),
    after: {
      statement: [
        {
          effect: 'Allow',
          action: ['evaluations:GetEval', 'evaluations:GetEvalRun'],
          resource: ['*'],
          condition: { StringEquals: { 'iam:ResourceType': 'eval' } },
        },
        {
          effect: 'Allow',
          action: ['evaluations:GetEvalRun'],
          resource: ['*'],
          condition: { StringEquals: { 'iam:ResourceType': 'eval_run' } },
        },
      ],
    },
  },
  {
    name: 'a type condition on the store, which its memory routes matched',
    before: allow({
      action: ['memories:GetMemory', 'memories:ListMemories'],
      resource: ['*'],
      condition: { StringEquals: { 'iam:ResourceType': 'memory_store' } },
    }),
    after: {
      statement: [
        {
          effect: 'Allow',
          action: ['memories:GetMemory', 'memories:ListMemories'],
          resource: ['*'],
          condition: { StringEquals: { 'iam:ResourceType': 'memory_store' } },
        },
        {
          effect: 'Allow',
          action: ['memories:GetMemory'],
          resource: ['*'],
          condition: { StringEquals: { 'iam:ResourceType': 'memory' } },
        },
      ],
    },
  },
  {
    name: 'a negated type condition on the orchestration, which its run routes failed',
    before: allow({
      action: ['orchestrations:GetRun', 'orchestrations:GetOrchestration'],
      resource: ['*'],
      condition: {
        StringNotEquals: { 'iam:ResourceType': 'orchestration' },
      },
    }),
    after: allow({
      action: ['orchestrations:GetOrchestration'],
      resource: ['*'],
      condition: {
        StringNotEquals: { 'iam:ResourceType': 'orchestration' },
      },
    }),
  },
];

afterAll(async () => {
  await dropDatabase(DATABASE);
});

describe(`${SPLIT} then ${NAME} on an Allow its parent's name reached`, () => {
  let client: Sequelize;

  beforeAll(async () => {
    client = await createDatabase(DATABASE);
    await client.query(`
      CREATE TABLE projects (id serial PRIMARY KEY, public_id text NOT NULL);
      INSERT INTO projects (public_id) VALUES ('proj_A');
      CREATE TABLE policies (id serial PRIMARY KEY, project_id int, project_group_id int, document json NOT NULL);
      INSERT INTO policies (project_id, document) VALUES
        ${CASES.map(({ before }) => {
          return `(1, ${literal(before)})`;
        }).join(',\n')};
      CREATE TABLE exception_items (
        id serial PRIMARY KEY, public_id text, project_id int, status text, severity text, kind text,
        title text, detail json, dedup_key text, occurrence_count int, last_seen_at timestamptz,
        created_at timestamptz, updated_at timestamptz);
    `);
    await createMigrationRunner({
      migrations: MIGRATIONS,
      sequelize: client,
      log: () => {
        return undefined;
      },
    }).run({ names: [SPLIT, NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test.each(
    CASES.map((one, index) => {
      return { ...one, index };
    })
  )('$name', async ({ index, after }) => {
    const rows = await selectRows<{ document: unknown }>({
      client,
      sql: 'SELECT document FROM policies ORDER BY id',
    });
    expect(rows[index].document).toEqual(after);
  });
});
