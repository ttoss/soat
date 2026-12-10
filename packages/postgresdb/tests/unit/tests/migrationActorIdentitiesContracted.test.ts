import type { RunResult, Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_actor_identities_contracted_${process.pid}`;
const EXPAND = '2026-12-10-actor-identities';
const NAME = '2026-12-10-actor-identities-contracted';

const runnerFor = (args: { client: Sequelize }) => {
  return createMigrationRunner({
    migrations: MIGRATIONS,
    sequelize: args.client,
    log: () => {
      return undefined;
    },
  });
};

const identities = (client: Sequelize) => {
  return selectRows<{ actor_id: number; identity: string }>({
    client,
    sql: 'SELECT actor_id, identity FROM actor_identities ORDER BY actor_id, identity',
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
    await client.query(`
      CREATE TABLE projects (id serial PRIMARY KEY);
      CREATE TABLE actors (
        id serial PRIMARY KEY,
        project_id integer NOT NULL REFERENCES projects (id),
        external_id varchar(255),
        created_at timestamptz NOT NULL DEFAULT NOW()
      );
      INSERT INTO projects DEFAULT VALUES;
      INSERT INTO actors (project_id, external_id) VALUES (1, 'email:a@b.c');
    `);
    await runnerFor({ client }).run({ names: [EXPAND] });
    // An external_id written with the trigger disabled has no identity.
    await client.query(`
      ALTER TABLE actors DISABLE TRIGGER actors_external_id_identity;
      INSERT INTO actors (project_id, external_id) VALUES (1, 'x:42');
      ALTER TABLE actors ENABLE TRIGGER actors_external_id_identity;
    `);
    firstRun = await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('a database holding the expand trigger runs it', () => {
    expect(firstRun.applied).toEqual([NAME]);
  });

  test("fills again an actor's external_id left without an identity", async () => {
    expect(await identities(client)).toEqual([
      { actor_id: 1, identity: 'email:a@b.c' },
      { actor_id: 2, identity: 'x:42' },
    ]);
  });

  test('drops the trigger and its function', async () => {
    const rows = await selectRows<{ name: string }>({
      client,
      sql: `SELECT tgname AS name FROM pg_trigger WHERE tgname = 'actors_external_id_identity'
            UNION ALL
            SELECT proname AS name FROM pg_proc WHERE proname = 'actor_identities_from_external_id'`,
    });

    expect(rows).toEqual([]);
  });

  test('an external_id written afterwards adds no identity', async () => {
    await client.query(
      "INSERT INTO actors (project_id, external_id) VALUES (1, 'x:7')"
    );

    const rows = await selectRows<{ identity: string }>({
      client,
      sql: "SELECT identity FROM actor_identities WHERE identity = 'x:7'",
    });

    expect(rows).toEqual([]);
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
