import type { RunResult, Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_session_conversation_actor_contracted_${process.pid}`;
const NAME = '2026-12-10-session-conversation-actor-contracted';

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
    // Conversations 1–4; sessions: 1 of actor 10 (none on its conversation),
    // 2 of actor 20 (actor 30 on its conversation), 3 of no actor; 4 has no session.
    await client.query(`
      CREATE TABLE conversations (id serial PRIMARY KEY, actor_id integer);
      CREATE TABLE sessions (
        id serial PRIMARY KEY,
        conversation_id integer,
        actor_id integer
      );
      INSERT INTO conversations (actor_id) VALUES (NULL), (30), (NULL), (NULL);
      INSERT INTO sessions (conversation_id, actor_id)
        VALUES (1, 10), (2, 20), (3, NULL);
    `);
    firstRun = await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('a database holding a session conversation the previous release wrote without its actor runs it', () => {
    expect(firstRun.applied).toEqual([NAME]);
  });

  test('fills only a conversation without an actor whose session has one', async () => {
    const rows = await selectRows<{ id: number; actor_id: number | null }>({
      client,
      sql: 'SELECT id, actor_id FROM conversations ORDER BY id',
    });

    expect(rows).toEqual([
      { id: 1, actor_id: 10 },
      { id: 2, actor_id: 30 },
      { id: 3, actor_id: null },
      { id: 4, actor_id: null },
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
