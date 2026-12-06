import type { Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_trigger_acts_for_issued_at_dropped_${process.pid}`;
const NAME = '2026-12-03-trigger-acts-for-issued-at-dropped';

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
      CREATE TABLE triggers (
        id serial PRIMARY KEY,
        acts_for_type varchar(255),
        acts_for_id varchar(255),
        acts_for_issued_at timestamptz
      );
      INSERT INTO triggers (acts_for_type, acts_for_id, acts_for_issued_at)
        VALUES ('user', 'usr_a', now()), (NULL, NULL, NULL);
    `);
    await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('drops triggers.acts_for_issued_at and keeps every row', async () => {
    expect(
      await selectRows<{ column_name: string }>({
        client,
        sql: `SELECT column_name FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'triggers'
               ORDER BY ordinal_position`,
      })
    ).toEqual([
      { column_name: 'id' },
      { column_name: 'acts_for_type' },
      { column_name: 'acts_for_id' },
    ]);
    expect(
      await selectRows<{ id: string | null }>({
        client,
        sql: 'SELECT acts_for_id AS id FROM triggers ORDER BY id',
      })
    ).toEqual([{ id: 'usr_a' }, { id: null }]);
  });

  test('a second run is a no-op', async () => {
    await expect(
      runnerFor({ client }).run({ names: [NAME] })
    ).resolves.not.toThrow();
  });
});
