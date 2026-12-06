import type { Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_actor_session_views_dropped_${process.pid}`;
const EXPAND = '2026-11-29-actor-sessions-are-actor-tokens';
const NAME = '2026-11-30-actor-session-views-dropped';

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
      CREATE TABLE actor_sessions (
        id serial PRIMARY KEY,
        public_id varchar(32) NOT NULL,
        project_id integer NOT NULL,
        actor_id integer NOT NULL,
        audience text NOT NULL,
        expires_at timestamptz NOT NULL,
        last_refreshed_at timestamptz,
        created_at timestamptz,
        updated_at timestamptz
      );
      CREATE TABLE actor_session_refresh_tokens (
        id serial PRIMARY KEY,
        token_hash varchar(64) NOT NULL,
        actor_session_id integer NOT NULL REFERENCES actor_sessions (id)
          ON UPDATE CASCADE ON DELETE CASCADE,
        expires_at timestamptz NOT NULL,
        spent_at timestamptz
      );
      INSERT INTO actor_sessions
        (public_id, project_id, actor_id, audience, expires_at)
        VALUES ('asess_a', 1, 1, 'https://app.example', now() + interval '1 day');
      INSERT INTO actor_session_refresh_tokens
        (token_hash, actor_session_id, expires_at)
        VALUES ('hash_a', 1, now() + interval '1 day');
    `);
    await runnerFor({ client }).run({ names: [EXPAND] });
    await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('drops both views', async () => {
    expect(
      await selectRows({
        client,
        sql: `SELECT relname FROM pg_class
               WHERE relname IN ('actor_sessions', 'actor_session_refresh_tokens')`,
      })
    ).toEqual([]);
  });

  test('keeps every row of actor_tokens and actor_token_refresh_tokens', async () => {
    expect(
      await selectRows({
        client,
        sql: `SELECT t.public_id, r.token_hash
                FROM actor_tokens t
                JOIN actor_token_refresh_tokens r ON r.actor_token_id = t.id`,
      })
    ).toEqual([{ public_id: 'asess_a', token_hash: 'hash_a' }]);
  });

  test('a second run is a no-op', async () => {
    await expect(
      runnerFor({ client }).run({ names: [NAME] })
    ).resolves.not.toThrow();
  });
});
