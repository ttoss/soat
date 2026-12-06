import type { Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_share_actions_nullable_${process.pid}`;
const NAME = '2026-12-03-share-actions-nullable';

const runnerFor = (args: { client: Sequelize }) => {
  return createMigrationRunner({
    migrations: MIGRATIONS,
    sequelize: args.client,
    log: () => {
      return undefined;
    },
  });
};

afterAll(async () => {
  await dropDatabase(DATABASE);
});

describe(NAME, () => {
  let client: Sequelize;

  beforeAll(async () => {
    client = await createDatabase(DATABASE);
    await client.query(`
      CREATE TABLE shares (
        id serial PRIMARY KEY,
        resource_type varchar(32) NOT NULL,
        actions json NOT NULL
      );
      INSERT INTO shares (resource_type, actions) VALUES ('tool', '["tools:CallTool"]');
    `);
    await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('a share is written without actions, and an existing row keeps its own', async () => {
    await client.query(`INSERT INTO shares (resource_type) VALUES ('agent')`);
    expect(
      await selectRows<{ type: string; actions: string[] | null }>({
        client,
        sql: 'SELECT resource_type AS type, actions FROM shares ORDER BY id',
      })
    ).toEqual([
      { type: 'tool', actions: ['tools:CallTool'] },
      { type: 'agent', actions: null },
    ]);
  });

  test('a second run is a no-op', async () => {
    await expect(
      runnerFor({ client }).run({ names: [NAME] })
    ).resolves.not.toThrow();
  });
});
