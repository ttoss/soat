import type { Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_share_actions_contracted_${process.pid}`;
const NAME = '2026-12-03-share-actions-contracted';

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
        actions json
      );
      INSERT INTO shares (resource_type, actions) VALUES ('tool', '["tools:CallTool"]'), ('agent', NULL);
    `);
    await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('drops shares.actions and keeps every row', async () => {
    expect(
      await selectRows<{ column_name: string }>({
        client,
        sql: `SELECT column_name FROM information_schema.columns
               WHERE table_name = 'shares' ORDER BY ordinal_position`,
      })
    ).toEqual([{ column_name: 'id' }, { column_name: 'resource_type' }]);
    expect(
      await selectRows<{ type: string }>({
        client,
        sql: 'SELECT resource_type AS type FROM shares ORDER BY id',
      })
    ).toEqual([{ type: 'tool' }, { type: 'agent' }]);
  });

  test('a second run is a no-op', async () => {
    await expect(
      runnerFor({ client }).run({ names: [NAME] })
    ).resolves.not.toThrow();
  });
});
