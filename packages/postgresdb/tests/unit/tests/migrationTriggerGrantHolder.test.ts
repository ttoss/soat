import type { RunResult, Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_trigger_grant_holder_${process.pid}`;
const NAME = '2026-12-03-trigger-grant-holder';

const AUTHORITY_TABLES = [
  'generations',
  'orchestration_runs',
  'tasks',
  'playbook_executions',
  'eval_runs',
  'trigger_firings',
];

const TRIGGER_GRANT = { holder: 'trigger', trigger: 'trg_A' };
const RESOURCE_GRANT = { holder: 'resource', carrier: 'triggers', id: 'trg_A' };
const USER_GRANT = { holder: 'user', user: 'usr_A' };

const authority = (args: { grant: object; caps: object[] }) => {
  return {
    project: 'proj_A',
    grant: args.grant,
    caps: args.caps,
    principal: { type: 'trigger', id: 'trg_A' },
    trigger: 'trg_A',
    work: null,
    acts_for: null,
  };
};

const BEFORE = [
  authority({ grant: TRIGGER_GRANT, caps: [] }),
  authority({
    grant: USER_GRANT,
    caps: [
      { kind: 'key', key: 'key_A' },
      { kind: 'grant', grant: TRIGGER_GRANT },
    ],
  }),
  authority({ grant: USER_GRANT, caps: [] }),
];

const AFTER = [
  authority({ grant: RESOURCE_GRANT, caps: [] }),
  authority({
    grant: USER_GRANT,
    caps: [
      { kind: 'key', key: 'key_A' },
      { kind: 'grant', grant: RESOURCE_GRANT },
    ],
  }),
  authority({ grant: USER_GRANT, caps: [] }),
];

const runnerFor = (args: { client: Sequelize }) => {
  return createMigrationRunner({
    migrations: MIGRATIONS,
    sequelize: args.client,
    log: () => {
      return undefined;
    },
  });
};

const authorities = async (args: {
  client: Sequelize;
  table: string;
}): Promise<unknown[]> => {
  const rows = await selectRows<{ authority: unknown }>({
    client: args.client,
    sql: `SELECT authority FROM ${args.table} ORDER BY id`,
  });
  return rows.map((row) => {
    return row.authority;
  });
};

afterAll(async () => {
  await dropDatabase(DATABASE);
});

describe(NAME, () => {
  let client: Sequelize;
  let firstRun: RunResult;

  beforeAll(async () => {
    client = await createDatabase(DATABASE);
    const values = [
      ...BEFORE.map((value) => {
        return `('${JSON.stringify(value)}')`;
      }),
      '(NULL)',
    ].join(', ');
    for (const table of AUTHORITY_TABLES) {
      await client.query(`
        CREATE TABLE ${table} (id serial PRIMARY KEY, authority json);
        INSERT INTO ${table} (authority) VALUES ${values};
      `);
    }
    firstRun = await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('a database holding a trigger-held grant runs it rather than detecting it', () => {
    expect(firstRun.applied).toEqual([NAME]);
  });

  test.each(AUTHORITY_TABLES)(
    'every trigger-held grant and grant cap in %s names the trigger as a resource',
    async (table) => {
      expect(await authorities({ client, table })).toEqual([...AFTER, null]);
    }
  );

  test('a rewritten authority keeps its key order', async () => {
    const rows = await selectRows<{ text: string }>({
      client,
      sql: `SELECT authority::text AS text FROM generations ORDER BY id LIMIT 1`,
    });
    const value = JSON.parse(rows[0].text) as Record<string, unknown>;
    expect(Object.keys(value)).toEqual(Object.keys(AFTER[0]));
    expect(Object.keys(value.grant as object)).toEqual([
      'holder',
      'carrier',
      'id',
    ]);
  });

  test('re-running it is a no-op', async () => {
    const result = await runnerFor({ client }).run({ names: [NAME] });
    expect(result.applied).toEqual([]);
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
