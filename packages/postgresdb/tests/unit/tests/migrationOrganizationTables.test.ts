import type { Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_organization_tables_${process.pid}`;
const NAME = '2026-12-02-organization-tables';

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

  const ids = async (table: string, id: number) => {
    return selectRows<{ old: number | null; new: number | null }>({
      client,
      sql: `SELECT project_group_id AS old, organization_id AS new
              FROM ${table} WHERE id = ${id}`,
    });
  };

  beforeAll(async () => {
    client = await createDatabase(DATABASE);
    await client.query(`
      CREATE TABLE users (id serial PRIMARY KEY);
      CREATE TABLE project_groups (
        id serial PRIMARY KEY,
        public_id varchar(32) NOT NULL,
        owner_user_id integer NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        policy_ids varchar(255)[] NOT NULL DEFAULT '{}'
      );
      CREATE UNIQUE INDEX project_groups_public_id_unique ON project_groups (public_id);
      CREATE TABLE projects (id serial PRIMARY KEY,
        project_group_id integer REFERENCES project_groups (id) ON DELETE SET NULL);
      CREATE TABLE policies (id serial PRIMARY KEY,
        project_group_id integer REFERENCES project_groups (id) ON DELETE CASCADE);
      CREATE TABLE api_keys (id serial PRIMARY KEY,
        project_group_id integer REFERENCES project_groups (id) ON DELETE CASCADE);
      INSERT INTO users DEFAULT VALUES;
      INSERT INTO project_groups (public_id, owner_user_id) VALUES ('pgrp_a', 1), ('pgrp_b', 1);
      INSERT INTO projects (project_group_id) VALUES (1), (NULL);
      INSERT INTO policies (project_group_id) VALUES (1);
      INSERT INTO api_keys (project_group_id) VALUES (2);
    `);
    await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('renames the table, keeping its rows and index under the new name', async () => {
    expect(
      await selectRows<{ public_id: string }>({
        client,
        sql: 'SELECT public_id FROM organizations ORDER BY id',
      })
    ).toEqual([{ public_id: 'pgrp_a' }, { public_id: 'pgrp_b' }]);
    expect(
      await selectRows<{ indexname: string }>({
        client,
        sql: `SELECT indexname FROM pg_indexes WHERE tablename = 'organizations' ORDER BY indexname`,
      })
    ).toEqual([
      { indexname: 'organizations_pkey' },
      { indexname: 'organizations_public_id_unique' },
    ]);
  });

  test('backfills organization_id on every carrier', async () => {
    expect(await ids('projects', 1)).toEqual([{ old: 1, new: 1 }]);
    expect(await ids('projects', 2)).toEqual([{ old: null, new: null }]);
    expect(await ids('policies', 1)).toEqual([{ old: 1, new: 1 }]);
    expect(await ids('api_keys', 1)).toEqual([{ old: 2, new: 2 }]);
  });

  test('the release before reads and writes through the old table and column', async () => {
    await client.query(
      `INSERT INTO project_groups (public_id, owner_user_id) VALUES ('pgrp_c', 1)`
    );
    await client.query(`INSERT INTO api_keys (project_group_id) VALUES (3)`);
    expect(await ids('api_keys', 2)).toEqual([{ old: 3, new: 3 }]);
    await client.query(`UPDATE projects SET project_group_id = 3 WHERE id = 2`);
    expect(await ids('projects', 2)).toEqual([{ old: 3, new: 3 }]);
  });

  test('a write of organization_id reaches project_group_id', async () => {
    await client.query(`INSERT INTO policies (organization_id) VALUES (2)`);
    expect(await ids('policies', 2)).toEqual([{ old: 2, new: 2 }]);
    await client.query(`UPDATE projects SET organization_id = 2 WHERE id = 1`);
    expect(await ids('projects', 1)).toEqual([{ old: 2, new: 2 }]);
  });

  test('deleting an organization cascades as the old column did', async () => {
    await client.query('DELETE FROM organizations WHERE id = 2');
    expect(await ids('projects', 1)).toEqual([{ old: null, new: null }]);
    expect(
      await selectRows<{ count: string }>({
        client,
        sql: 'SELECT count(*)::text AS count FROM policies WHERE id = 2',
      })
    ).toEqual([{ count: '0' }]);
  });

  test('a second run is a no-op', async () => {
    await expect(
      runnerFor({ client }).run({ names: [NAME] })
    ).resolves.not.toThrow();
  });
});
