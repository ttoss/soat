import type { RunResult, Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_actor_identities_${process.pid}`;
const NAME = '2026-12-10-actor-identities';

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
  return selectRows<{
    actor_id: number;
    identity: string;
    source_type: string;
  }>({
    client,
    sql: 'SELECT actor_id, identity, source_type FROM actor_identities ORDER BY actor_id, identity',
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
    // Actors 1 and 3 have an external_id; 2 has none.
    await client.query(`
      CREATE TABLE projects (id serial PRIMARY KEY);
      CREATE TABLE actors (
        id serial PRIMARY KEY,
        project_id integer NOT NULL REFERENCES projects (id),
        external_id varchar(255),
        created_at timestamptz NOT NULL DEFAULT NOW()
      );
      INSERT INTO projects DEFAULT VALUES;
      INSERT INTO actors (project_id, external_id)
        VALUES (1, 'email:a@b.c'), (1, NULL), (1, '+15551234567');
    `);
    firstRun = await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('a database holding actors without identities runs it', () => {
    expect(firstRun.applied).toEqual([NAME]);
  });

  test("fills an identity for each actor's external_id", async () => {
    expect(await identities(client)).toEqual([
      { actor_id: 1, identity: 'email:a@b.c', source_type: 'caller' },
      { actor_id: 3, identity: '+15551234567', source_type: 'caller' },
    ]);
  });

  test('an external_id the previous release writes becomes an identity', async () => {
    await client.query(
      "INSERT INTO actors (project_id, external_id) VALUES (1, 'x:42')"
    );
    await client.query("UPDATE actors SET external_id = 'x:7' WHERE id = 2");

    const rows = await identities(client);

    expect(rows).toEqual(
      expect.arrayContaining([
        { actor_id: 2, identity: 'x:7', source_type: 'caller' },
        { actor_id: 4, identity: 'x:42', source_type: 'caller' },
      ])
    );
  });

  test('an identity the same transaction links is kept as written', async () => {
    await client.query(`
      BEGIN;
      INSERT INTO actors (id, project_id, external_id) VALUES (10, 1, 'google:1');
      INSERT INTO actor_identities
        (project_id, actor_id, identity, source_type, source_oauth_client_id, created_at)
        VALUES (1, 10, 'google:1', 'oauth_client', 'oauc_1', NOW());
      COMMIT;
    `);

    const rows = await selectRows<{ source_type: string }>({
      client,
      sql: "SELECT source_type FROM actor_identities WHERE identity = 'google:1'",
    });

    expect(rows).toEqual([{ source_type: 'oauth_client' }]);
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
