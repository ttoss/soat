import type { Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import {
  columnType,
  createDatabase,
  dropDatabase,
  selectRows,
} from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_fixed_policy_ids_dropped_${process.pid}`;
const EXPAND = '2026-11-28-project-group-control-policy-ids';
const NAME = '2026-11-28-project-group-fixed-policy-ids-dropped';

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
      CREATE TABLE project_groups (
        id serial PRIMARY KEY,
        fixed_policy_ids varchar(255)[] NOT NULL DEFAULT '{}'
      );
      INSERT INTO project_groups (fixed_policy_ids) VALUES ('{pol_a}');
    `);
    await runnerFor({ client }).run({ names: [EXPAND] });
    await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('drops fixed_policy_ids and keeps control_policy_ids', async () => {
    expect(
      await columnType({
        client,
        table: 'project_groups',
        column: 'fixed_policy_ids',
      })
    ).toBeUndefined();
    expect(
      await selectRows<{ control: string[] }>({
        client,
        sql: 'SELECT control_policy_ids AS control FROM project_groups WHERE id = 1',
      })
    ).toEqual([{ control: ['pol_a'] }]);
  });

  test('drops the trigger and its function, so a write needs no old column', async () => {
    expect(
      await selectRows<{ name: string }>({
        client,
        sql: `SELECT tgname AS name FROM pg_trigger
               WHERE tgname = 'project_groups_control_policy_ids'
              UNION ALL
              SELECT proname FROM pg_proc
               WHERE proname = 'naturali_engine_project_group_control_policy_ids'`,
      })
    ).toEqual([]);
    await client.query(
      `UPDATE project_groups SET control_policy_ids = '{pol_b}' WHERE id = 1`
    );
  });

  test('a second run is a no-op', async () => {
    await expect(
      runnerFor({ client }).run({ names: [NAME] })
    ).resolves.not.toThrow();
  });
});
