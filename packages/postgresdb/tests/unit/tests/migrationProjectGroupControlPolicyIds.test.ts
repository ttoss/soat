import type { Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_control_policy_ids_${process.pid}`;
const NAME = '2026-11-28-project-group-control-policy-ids';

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

  const both = async (id: number) => {
    return selectRows<{ fixed: string[]; control: string[] }>({
      client,
      sql: `SELECT fixed_policy_ids AS fixed, control_policy_ids AS control
              FROM project_groups WHERE id = ${id}`,
    });
  };

  beforeAll(async () => {
    client = await createDatabase(DATABASE);
    await client.query(`
      CREATE TABLE project_groups (
        id serial PRIMARY KEY,
        fixed_policy_ids varchar(255)[] NOT NULL DEFAULT '{}'
      );
      INSERT INTO project_groups (fixed_policy_ids) VALUES ('{pol_a}'), ('{}');
    `);
    await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('copies every row’s fixed policies into control_policy_ids', async () => {
    expect(await both(1)).toEqual([{ fixed: ['pol_a'], control: ['pol_a'] }]);
    expect(await both(2)).toEqual([{ fixed: [], control: [] }]);
  });

  test('a write of control_policy_ids reaches fixed_policy_ids', async () => {
    await client.query(
      `UPDATE project_groups SET control_policy_ids = '{pol_b}' WHERE id = 2`
    );
    expect(await both(2)).toEqual([{ fixed: ['pol_b'], control: ['pol_b'] }]);

    await client.query(
      `INSERT INTO project_groups (control_policy_ids) VALUES ('{pol_c}')`
    );
    expect(await both(3)).toEqual([{ fixed: ['pol_c'], control: ['pol_c'] }]);
  });

  test('a write of fixed_policy_ids, by the release before, reaches control_policy_ids', async () => {
    await client.query(
      `UPDATE project_groups SET fixed_policy_ids = '{}' WHERE id = 1`
    );
    expect(await both(1)).toEqual([{ fixed: [], control: [] }]);

    await client.query(
      `INSERT INTO project_groups (fixed_policy_ids) VALUES ('{pol_d}')`
    );
    expect(await both(4)).toEqual([{ fixed: ['pol_d'], control: ['pol_d'] }]);
  });

  test('a second run is a no-op', async () => {
    await expect(
      runnerFor({ client }).run({ names: [NAME] })
    ).resolves.not.toThrow();
  });
});
