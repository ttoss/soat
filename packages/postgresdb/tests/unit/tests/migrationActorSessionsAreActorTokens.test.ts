import type { Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import {
  createDatabase,
  dropDatabase,
  indexNames,
  selectRows,
} from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_actor_tokens_${process.pid}`;
const NAME = '2026-11-29-actor-sessions-are-actor-tokens';

/** The two tables as the previous release's models sync them. */
const PREVIOUS_RELEASE_SCHEMA = `
  CREATE TABLE projects (id serial PRIMARY KEY);
  CREATE TABLE actors (id serial PRIMARY KEY);
  CREATE TABLE actor_sessions (
    id serial PRIMARY KEY,
    public_id varchar(32) NOT NULL,
    project_id integer NOT NULL REFERENCES projects (id)
      ON UPDATE CASCADE ON DELETE CASCADE,
    actor_id integer NOT NULL REFERENCES actors (id)
      ON UPDATE CASCADE ON DELETE CASCADE,
    audience text NOT NULL,
    expires_at timestamptz NOT NULL,
    last_refreshed_at timestamptz,
    created_at timestamptz,
    updated_at timestamptz
  );
  CREATE UNIQUE INDEX actor_sessions_public_id_unique
    ON actor_sessions (public_id);
  CREATE INDEX actor_sessions_project_id_actor_id_idx
    ON actor_sessions (project_id, actor_id);
  CREATE TABLE actor_session_refresh_tokens (
    id serial PRIMARY KEY,
    token_hash varchar(64) NOT NULL,
    actor_session_id integer NOT NULL REFERENCES actor_sessions (id)
      ON UPDATE CASCADE ON DELETE CASCADE,
    expires_at timestamptz NOT NULL,
    spent_at timestamptz
  );
  CREATE UNIQUE INDEX actor_session_refresh_tokens_token_hash_unique
    ON actor_session_refresh_tokens (token_hash);
  CREATE INDEX actor_session_refresh_tokens_actor_session_id_idx
    ON actor_session_refresh_tokens (actor_session_id);
`;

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
    await client.query(PREVIOUS_RELEASE_SCHEMA);
    await client.query(`
      INSERT INTO projects DEFAULT VALUES;
      INSERT INTO actors DEFAULT VALUES;
      INSERT INTO actor_sessions
        (public_id, project_id, actor_id, audience, expires_at)
        VALUES ('asess_old', 1, 1, 'https://app.example', now() + interval '1 day');
      INSERT INTO actor_session_refresh_tokens
        (token_hash, actor_session_id, expires_at)
        VALUES ('hash_old', 1, now() + interval '1 day');
    `);
    await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('the rows the previous release wrote are in the new tables', async () => {
    expect(
      await selectRows({
        client,
        sql: `SELECT t.public_id, r.token_hash
                FROM actor_tokens t
                JOIN actor_token_refresh_tokens r ON r.actor_token_id = t.id`,
      })
    ).toEqual([{ public_id: 'asess_old', token_hash: 'hash_old' }]);
  });

  test('every index, constraint and sequence carries the new table name', async () => {
    expect(await indexNames({ client, table: 'actor_tokens' })).toEqual([
      'actor_tokens_pkey',
      'actor_tokens_project_id_actor_id_idx',
      'actor_tokens_public_id_unique',
    ]);
    expect(
      await indexNames({ client, table: 'actor_token_refresh_tokens' })
    ).toEqual([
      'actor_token_refresh_tokens_actor_token_id_idx',
      'actor_token_refresh_tokens_pkey',
      'actor_token_refresh_tokens_token_hash_unique',
    ]);
    const constraints = await selectRows<{ conname: string }>({
      client,
      sql: `SELECT conname FROM pg_constraint
             WHERE conrelid IN ('actor_tokens'::regclass,
                                'actor_token_refresh_tokens'::regclass)
               AND contype IN ('p', 'f')
             ORDER BY conname`,
    });
    expect(
      constraints.map((row) => {
        return row.conname;
      })
    ).toEqual([
      'actor_token_refresh_tokens_actor_token_id_fkey',
      'actor_token_refresh_tokens_pkey',
      'actor_tokens_actor_id_fkey',
      'actor_tokens_pkey',
      'actor_tokens_project_id_fkey',
    ]);
    const oldNames = await selectRows({
      client,
      sql: `SELECT conname FROM pg_constraint WHERE conname LIKE '%session%'
            UNION ALL
            SELECT relname FROM pg_class
             WHERE relkind <> 'v' AND relname LIKE '%session%'`,
    });
    expect(oldNames).toEqual([]);
    const sequences = await selectRows<{ relname: string }>({
      client,
      sql: `SELECT relname FROM pg_class WHERE relkind = 'S' ORDER BY relname`,
    });
    expect(
      sequences.map((row) => {
        return row.relname;
      })
    ).toEqual([
      'actor_token_refresh_tokens_id_seq',
      'actor_tokens_id_seq',
      'actors_id_seq',
      'projects_id_seq',
    ]);
  });

  test('the previous release reads through the views under the old names', async () => {
    expect(
      await selectRows({
        client,
        sql: `SELECT s.public_id, r.token_hash
                FROM actor_sessions s
                JOIN actor_session_refresh_tokens r ON r.actor_session_id = s.id
               WHERE r.token_hash = 'hash_old'
                 FOR UPDATE`,
      })
    ).toEqual([{ public_id: 'asess_old', token_hash: 'hash_old' }]);
  });

  test('the previous release writes through the views under the old names', async () => {
    const [created] = await selectRows<{ id: number }>({
      client,
      sql: `INSERT INTO actor_sessions
              (id, public_id, project_id, actor_id, audience, expires_at,
               created_at, updated_at)
              VALUES (DEFAULT, 'asess_new', 1, 1, 'https://app.example',
                      now() + interval '1 day', now(), now())
              RETURNING id`,
    });
    await client.query(`
      INSERT INTO actor_session_refresh_tokens
        (id, token_hash, actor_session_id, expires_at)
        VALUES (DEFAULT, 'hash_new', ${created.id}, now() + interval '1 day');
      UPDATE actor_session_refresh_tokens SET spent_at = now()
        WHERE token_hash = 'hash_new';
      UPDATE actor_sessions SET last_refreshed_at = now()
        WHERE public_id = 'asess_new';
    `);
    expect(
      await selectRows({
        client,
        sql: `SELECT t.public_id, r.token_hash,
                     t.last_refreshed_at IS NOT NULL AS refreshed,
                     r.spent_at IS NOT NULL AS spent
                FROM actor_tokens t
                JOIN actor_token_refresh_tokens r ON r.actor_token_id = t.id
               WHERE t.id = ${created.id}`,
      })
    ).toEqual([
      {
        public_id: 'asess_new',
        token_hash: 'hash_new',
        refreshed: true,
        spent: true,
      },
    ]);

    await client.query(
      `DELETE FROM actor_sessions WHERE public_id = 'asess_new'`
    );
    expect(
      await selectRows({
        client,
        sql: `SELECT id FROM actor_token_refresh_tokens
               WHERE token_hash = 'hash_new'`,
      })
    ).toEqual([]);
  });

  test('a second run is a no-op', async () => {
    await expect(
      runnerFor({ client }).run({ names: [NAME] })
    ).resolves.not.toThrow();
  });
});
