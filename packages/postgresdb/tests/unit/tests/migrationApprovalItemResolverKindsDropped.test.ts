import type { Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_approval_item_resolver_kinds_dropped_${process.pid}`;
const NAME = '2026-12-10-approval-item-resolver-kinds-dropped';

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
      CREATE TABLE approval_items (
        id serial PRIMARY KEY,
        public_id varchar(255),
        resolver_kinds jsonb
      );
      INSERT INTO approval_items (public_id, resolver_kinds)
        VALUES ('apr_a', '["user"]'), ('apr_b', NULL);
    `);
    await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('drops approval_items.resolver_kinds and keeps every row', async () => {
    expect(
      await selectRows<{ column_name: string }>({
        client,
        sql: `SELECT column_name FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'approval_items'
               ORDER BY ordinal_position`,
      })
    ).toEqual([{ column_name: 'id' }, { column_name: 'public_id' }]);
    expect(
      await selectRows<{ public_id: string }>({
        client,
        sql: 'SELECT public_id FROM approval_items ORDER BY public_id',
      })
    ).toEqual([{ public_id: 'apr_a' }, { public_id: 'apr_b' }]);
  });

  test('a second run is a no-op', async () => {
    await expect(
      runnerFor({ client }).run({ names: [NAME] })
    ).resolves.not.toThrow();
  });
});
