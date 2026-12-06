import type { RunResult, Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { splitEvaluationActions } from '../../../src/migrations/2026-12-01-evaluationActionSplit';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_evaluation_action_split_${process.pid}`;
const NAME = '2026-12-01-evaluation-action-split';

const E = (name: string) => {
  return `evaluations:${name}`;
};

const document = (...statements: Array<[string, string[]]>) => {
  return {
    statement: statements.map(([effect, action]) => {
      return { effect, action, resource: ['*'] };
    }),
  };
};

const actionsAfter = (effect: string, action: string[]): unknown => {
  const result = splitEvaluationActions(document([effect, action]));
  return (result as ReturnType<typeof document>).statement[0].action;
};

describe('splitEvaluationActions', () => {
  test.each([
    ['GetEval', ['GetEval', 'GetEvalRun']],
    ['ListEvals', ['ListEvals', 'ListEvalRuns', 'ListEvalResults']],
    ['CreateEval', ['CreateEval', 'UpdateEval']],
    [
      'CreateDataset',
      [
        'CreateDataset',
        'UpdateDataset',
        'CreateDatasetItem',
        'UpdateDatasetItem',
        'DeleteDatasetItem',
      ],
    ],
    ['ListDatasets', ['ListDatasets', 'ListDatasetItems']],
  ])('an Allow of %s gains what it reached', (old, expected) => {
    expect(actionsAfter('Allow', [E(old)])).toEqual(expected.map(E));
  });

  test('a Deny gains them too', () => {
    expect(actionsAfter('Deny', [E('GetEval'), E('ListDatasets')])).toEqual([
      E('GetEval'),
      E('GetEvalRun'),
      E('ListDatasets'),
      E('ListDatasetItems'),
    ]);
  });

  test.each([
    ['*'],
    ['evaluations:*'],
    ['evaluations:Get*'],
    ['evaluations:List*'],
    ['*:List*'],
  ])('a glob that matches each new action, %s, gains nothing', (glob) => {
    expect(actionsAfter('Allow', [glob])).toEqual([glob]);
  });

  test('a glob gains the new actions it does not match', () => {
    expect(actionsAfter('Allow', [E('Create*')])).toEqual([
      E('Create*'),
      E('UpdateEval'),
      E('UpdateDataset'),
      E('UpdateDatasetItem'),
      E('DeleteDatasetItem'),
    ]);
    expect(actionsAfter('Deny', [E('*Eval')])).toEqual([
      E('*Eval'),
      E('GetEvalRun'),
    ]);
  });

  test('an action already held is not added again', () => {
    expect(actionsAfter('Allow', [E('GetEvalRun'), E('GetEval')])).toEqual([
      E('GetEvalRun'),
      E('GetEval'),
    ]);
  });

  test('other actions and lists outside a statement stay as they are', () => {
    expect(actionsAfter('Allow', ['agents:GetAgent', E('RunEval')])).toEqual([
      'agents:GetAgent',
      E('RunEval'),
    ]);
    const bag = { action: [E('GetEval')] };
    expect(splitEvaluationActions(bag)).toEqual(bag);
  });
});

const runnerFor = (args: { client: Sequelize }) => {
  return createMigrationRunner({
    migrations: MIGRATIONS,
    sequelize: args.client,
    log: () => {
      return undefined;
    },
  });
};

const column = async (args: {
  client: Sequelize;
  table: string;
  column: string;
}): Promise<unknown[]> => {
  const rows = await selectRows<{ value: unknown }>({
    client: args.client,
    sql: `SELECT ${args.column} AS value FROM ${args.table} ORDER BY id`,
  });
  return rows.map((row) => {
    return row.value;
  });
};

const BEFORE = [
  document(['Allow', [E('GetEval'), E('RunEval')]]),
  document(['Allow', [E('CreateEval')]], ['Deny', [E('ListEvals')]]),
  document(['Allow', [E('*')]]),
  document(['Allow', ['agents:CreateAgentGeneration']]),
];

const AFTER = [
  document(['Allow', [E('GetEval'), E('GetEvalRun'), E('RunEval')]]),
  document(
    ['Allow', [E('CreateEval'), E('UpdateEval')]],
    ['Deny', [E('ListEvals'), E('ListEvalRuns'), E('ListEvalResults')]]
  ),
  document(['Allow', [E('*')]]),
  document(['Allow', ['agents:CreateAgentGeneration']]),
];

const template = (doc: object) => {
  return {
    resources: { p: { type: 'policy', properties: { document: doc } } },
  };
};

const authority = (doc: object) => {
  return {
    project: 'proj_A',
    grant: { policy: doc },
    bounds: [{ policy_sets: [[doc]] }],
  };
};

afterAll(async () => {
  await dropDatabase(DATABASE);
});

describe(NAME, () => {
  let client: Sequelize;
  let firstRun: RunResult;

  beforeAll(async () => {
    client = await createDatabase(DATABASE);

    const literal = (value: object) => {
      return `'${JSON.stringify(value)}'`;
    };
    const rows = (values: object[]) => {
      return values
        .map((value) => {
          return `(${literal(value)})`;
        })
        .join(', ');
    };
    await client.query(`
      CREATE TABLE policies (id serial PRIMARY KEY, document json NOT NULL);
      INSERT INTO policies (document) VALUES ${rows(BEFORE)};

      CREATE TABLE formations (id serial PRIMARY KEY, template json);
      INSERT INTO formations (template) VALUES ${rows([template(BEFORE[0])])}, (NULL);

      CREATE TABLE formation_resources (
        id serial PRIMARY KEY, last_applied_properties json);
      INSERT INTO formation_resources (last_applied_properties) VALUES
        ${rows([{ document: BEFORE[1] }])};

      CREATE TABLE eval_runs (id serial PRIMARY KEY, authority json);
      INSERT INTO eval_runs (authority) VALUES ${rows([authority(BEFORE[1])])}, (NULL);
    `);

    firstRun = await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('a database holding a split action runs it rather than detecting it', () => {
    expect(firstRun.applied).toEqual([NAME]);
  });

  test('every stored statement gains the actions its old ones reached', async () => {
    expect(
      await column({ client, table: 'policies', column: 'document' })
    ).toEqual(AFTER);
  });

  test('a rewritten document keeps its key order', async () => {
    const [text] = await column({
      client,
      table: 'policies',
      column: 'document::text',
    });
    const [first] = (JSON.parse(String(text)) as (typeof AFTER)[0]).statement;
    expect(Object.keys(first)).toEqual(['effect', 'action', 'resource']);
  });

  test('a stored template and what it last applied gain them too', async () => {
    expect(
      await column({ client, table: 'formations', column: 'template' })
    ).toEqual([template(AFTER[0]), null]);
    expect(
      await column({
        client,
        table: 'formation_resources',
        column: 'last_applied_properties',
      })
    ).toEqual([{ document: AFTER[1] }]);
  });

  test('the documents a stored work authority carries gain them too', async () => {
    expect(
      await column({ client, table: 'eval_runs', column: 'authority' })
    ).toEqual([authority(AFTER[1]), null]);
  });

  test('re-running it is a no-op', async () => {
    const result = await runnerFor({ client }).run({ names: [NAME] });
    expect(result.applied).toEqual([]);
  });

  test('it runs before the hierarchical SRN rewrite', () => {
    const names = (MIGRATIONS as Array<{ name: string }>).map(({ name }) => {
      return name;
    });
    expect(names.indexOf(NAME) + 1).toBe(
      names.indexOf('2026-12-02-hierarchical-srns')
    );
  });
});

describe(`${NAME} on a database that predates the tables`, () => {
  const EMPTY = `${DATABASE}_empty`;
  let client: Sequelize;

  beforeAll(async () => {
    client = await createDatabase(EMPTY);
  });

  afterAll(async () => {
    await client?.close();
    await dropDatabase(EMPTY);
  });

  test('it records itself without running', async () => {
    const result = await runnerFor({ client }).run({ names: [NAME] });
    expect(result.detected).toEqual([NAME]);
  });
});
