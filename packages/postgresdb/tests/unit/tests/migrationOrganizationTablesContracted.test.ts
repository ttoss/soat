import type { Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_organization_tables_contracted_${process.pid}`;
const EXPAND = '2026-12-02-organization-tables';
const NAME = '2026-12-03-organization-tables-contracted';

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
      CREATE TABLE users (id serial PRIMARY KEY);
      CREATE TABLE project_groups (
        id serial PRIMARY KEY,
        public_id varchar(32) NOT NULL,
        owner_user_id integer NOT NULL REFERENCES users (id) ON DELETE CASCADE
      );
      CREATE TABLE projects (id serial PRIMARY KEY,
        project_group_id integer REFERENCES project_groups (id) ON DELETE SET NULL);
      CREATE TABLE policies (id serial PRIMARY KEY,
        project_group_id integer REFERENCES project_groups (id) ON DELETE CASCADE);
      CREATE INDEX policies_project_group_id_idx ON policies (project_group_id);
      CREATE TABLE api_keys (id serial PRIMARY KEY,
        project_group_id integer REFERENCES project_groups (id) ON DELETE CASCADE);
      INSERT INTO users DEFAULT VALUES;
      INSERT INTO project_groups (public_id, owner_user_id) VALUES ('org_a', 1);
      INSERT INTO projects (project_group_id) VALUES (1);
      INSERT INTO policies (project_group_id) VALUES (1);
      INSERT INTO api_keys (project_group_id) VALUES (1);
    `);
    await runnerFor({ client }).run({ names: [EXPAND] });
    await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('drops the project_groups view', async () => {
    expect(
      await selectRows({
        client,
        sql: `SELECT relname FROM pg_class WHERE relname = 'project_groups'`,
      })
    ).toEqual([]);
  });

  test('drops project_group_id and its index from every carrier', async () => {
    expect(
      await selectRows({
        client,
        sql: `SELECT table_name FROM information_schema.columns
               WHERE table_schema = current_schema()
                 AND column_name = 'project_group_id'`,
      })
    ).toEqual([]);
    expect(
      await selectRows({
        client,
        sql: `SELECT relname FROM pg_class
               WHERE relname = 'policies_project_group_id_idx'`,
      })
    ).toEqual([]);
  });

  test('drops the sync triggers and their function', async () => {
    expect(
      await selectRows({
        client,
        sql: `SELECT tgname FROM pg_trigger
               WHERE tgname LIKE '%organization_id_sync'`,
      })
    ).toEqual([]);
    expect(
      await selectRows({
        client,
        sql: `SELECT proname FROM pg_proc WHERE proname = 'organization_id_sync'`,
      })
    ).toEqual([]);
  });

  test('keeps organization_id on every carrier', async () => {
    for (const table of ['projects', 'policies', 'api_keys']) {
      expect(
        await selectRows<{ organization_id: number }>({
          client,
          sql: `SELECT organization_id FROM ${table}`,
        })
      ).toEqual([{ organization_id: 1 }]);
    }
  });

  test('a second run is a no-op', async () => {
    await expect(
      runnerFor({ client }).run({ names: [EXPAND, NAME] })
    ).resolves.not.toThrow();
  });
});
