import type { Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_oauth_consent_grants_dropped_${process.pid}`;
const NAME = '2026-12-09-oauth-consent-grants-dropped';

const runnerFor = (args: { client: Sequelize }) => {
  return createMigrationRunner({
    migrations: MIGRATIONS,
    sequelize: args.client,
    log: () => {
      return undefined;
    },
  });
};

const relations = (args: { client: Sequelize }) => {
  return selectRows({
    client: args.client,
    sql: `SELECT relname FROM pg_class
           WHERE relname LIKE 'oauth_consent_grants%'
           ORDER BY relname`,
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
      CREATE TABLE oauth_consent_grants (
        id serial PRIMARY KEY,
        code_challenge text NOT NULL,
        client_id text NOT NULL,
        subject text NOT NULL,
        scopes text NOT NULL,
        expires_at timestamptz NOT NULL
      );
      CREATE UNIQUE INDEX oauth_consent_grants_code_challenge_unique
        ON oauth_consent_grants (code_challenge);
      INSERT INTO oauth_consent_grants
        (code_challenge, client_id, subject, scopes, expires_at)
        VALUES ('challenge', 'client', 'user', 'openid', now());
    `);
    await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('drops the table, its index and its sequence', async () => {
    expect(await relations({ client })).toEqual([]);
  });

  test('a second run is a no-op', async () => {
    await expect(
      runnerFor({ client }).run({ names: [NAME] })
    ).resolves.not.toThrow();
    expect(await relations({ client })).toEqual([]);
  });
});
