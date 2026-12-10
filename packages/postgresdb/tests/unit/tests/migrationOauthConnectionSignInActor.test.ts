import type { Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_oauth_sign_in_actor_${process.pid}`;
const NAME = '2026-12-10-oauth-connection-sign-in-actor';

const runnerFor = (args: { client: Sequelize }) => {
  return createMigrationRunner({
    migrations: MIGRATIONS,
    sequelize: args.client,
    log: () => {
      return undefined;
    },
  });
};

const nullable = async (args: { client: Sequelize }) => {
  const [row] = await selectRows<{ is_nullable: string }>({
    client: args.client,
    sql: `SELECT is_nullable FROM information_schema.columns
           WHERE table_schema = current_schema()
             AND table_name = 'oauth_connections' AND column_name = 'actor_id'`,
  });
  return row.is_nullable === 'YES';
};

afterAll(async () => {
  await dropDatabase(DATABASE);
});

describe(NAME, () => {
  let client: Sequelize;

  beforeAll(async () => {
    client = await createDatabase(DATABASE);
    await client.query(`
      CREATE TABLE oauth_connections (
        id serial PRIMARY KEY,
        actor_id integer NOT NULL
      );
      INSERT INTO oauth_connections (actor_id) VALUES (1);
    `);
    await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('makes actor_id nullable and keeps the rows', async () => {
    expect(await nullable({ client })).toBe(true);
    const rows = await selectRows<{ actor_id: number }>({
      client,
      sql: 'SELECT actor_id FROM oauth_connections',
    });
    expect(rows).toEqual([{ actor_id: 1 }]);
  });

  test('a second run is a no-op', async () => {
    await expect(
      runnerFor({ client }).run({ names: [NAME] })
    ).resolves.not.toThrow();
    expect(await nullable({ client })).toBe(true);
  });
});
