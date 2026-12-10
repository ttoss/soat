import type { RunResult, Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_actor_token_policy_ids_contracted_${process.pid}`;
const NAME = '2026-12-10-actor-token-policy-ids-contracted';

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
  let firstRun: RunResult;

  beforeAll(async () => {
    client = await createDatabase(DATABASE);
    // Project 1 caps its actors with pol_a, project 2 with [], project 3 with
    // none. Token 1 of project 1 names pol_b; tokens 2, 3 and 4 name none.
    await client.query(`
      CREATE TABLE projects (id serial PRIMARY KEY, actor_policy_ids jsonb);
      CREATE TABLE actor_tokens (
        id serial PRIMARY KEY,
        project_id integer,
        policy_ids jsonb NOT NULL DEFAULT '[]'::jsonb
      );
      INSERT INTO projects (actor_policy_ids)
        VALUES ('["pol_a"]'), ('[]'), (NULL);
      INSERT INTO actor_tokens (project_id, policy_ids)
        VALUES (1, '["pol_b"]'), (1, '[]'), (2, '[]'), (3, '[]');
    `);
    firstRun = await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('a database holding an actor token the previous release minted without policy_ids runs it', () => {
    expect(firstRun.applied).toEqual([NAME]);
  });

  test("fills only a token naming none from its project's actor_policy_ids", async () => {
    const rows = await selectRows<{ id: number; policy_ids: string[] }>({
      client,
      sql: 'SELECT id, policy_ids FROM actor_tokens ORDER BY id',
    });

    expect(rows).toEqual([
      { id: 1, policy_ids: ['pol_b'] },
      { id: 2, policy_ids: ['pol_a'] },
      { id: 3, policy_ids: [] },
      { id: 4, policy_ids: [] },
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
