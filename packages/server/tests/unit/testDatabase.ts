import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Client } from 'pg';

/**
 * The container is started once in `globalSetup` and stopped in
 * `globalTeardown`. Those are two separate modules that Jest loads
 * independently, so the handle travels on `globalThis` — the one object both
 * are guaranteed to share — rather than through module scope.
 */
declare global {
  var naturaliEngineTestPostgresContainer:
    StartedPostgreSqlContainer | undefined;
}

export type TestDatabaseConnection = {
  host: string;
  port: number;
  username: string;
  password: string;
};

/**
 * Name of the schema-only database every test file is cloned from. Built once
 * by `globalSetup`; never connected to afterwards, because a session on the
 * template blocks `CREATE DATABASE ... TEMPLATE`. Unique per run, so runs
 * sharing a `TEST_DB_HOST` never drop each other's template.
 */
export const createTemplateDatabaseName = () => {
  return `naturali_engine_test_template_${randomUUID().replaceAll('-', '')}`;
};

/** Maintenance database used for `CREATE`/`DROP DATABASE`, which cannot run
 * from inside the database they target. */
const ADMIN_DATABASE = 'postgres';

/**
 * PostgreSQL `object_in_use`. `CREATE DATABASE ... TEMPLATE` refuses to run
 * while any session is connected to the source, and an autovacuum worker can
 * connect to the template at any moment — brief, unpredictable, and entirely
 * transient. Retrying is the documented remedy; the alternative is a CI flake
 * with no relation to the code under test.
 */
const OBJECT_IN_USE = '55006';
const CLONE_ATTEMPTS = 5;
const CLONE_RETRY_DELAY_MS = 250;

const errorCode = (error: unknown): string | undefined => {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return undefined;
  }
  const { code } = error;
  return typeof code === 'string' ? code : undefined;
};

/** Searches run `SET LOCAL hnsw.iterative_scan`, which pgvector adds in 0.8. */
const PGVECTOR_FLOOR = { major: 0, minor: 8 };

export const assertPgvectorFloor = (args: { version: string | undefined }) => {
  const [major = NaN, minor = 0] = (args.version ?? '').split('.').map(Number);
  const meetsFloor =
    major > PGVECTOR_FLOOR.major ||
    (major === PGVECTOR_FLOOR.major && minor >= PGVECTOR_FLOOR.minor);
  if (!meetsFloor) {
    throw new Error(
      `needs pgvector >= ${PGVECTOR_FLOOR.major}.${PGVECTOR_FLOOR.minor}, found ${args.version ?? 'none'}`
    );
  }
};

/** The version `CREATE EXTENSION vector` installs on this server. */
export const readPgvectorVersion = async (args: {
  client: Client;
}): Promise<string | undefined> => {
  const result = await args.client.query<{ default_version: string }>(
    `SELECT default_version FROM pg_available_extensions WHERE name = 'vector'`
  );
  return result.rows[0]?.default_version;
};

export const withAdminClient = async <T>(args: {
  connection: TestDatabaseConnection;
  run: (client: Client) => Promise<T>;
}): Promise<T> => {
  const client = new Client({
    host: args.connection.host,
    port: args.connection.port,
    user: args.connection.username,
    password: args.connection.password,
    database: ADMIN_DATABASE,
  });

  await client.connect();

  try {
    return await args.run(client);
  } finally {
    await client.end();
  }
};

/**
 * Publish the connection so worker processes can find it. Jest forks workers
 * after `globalSetup` returns, so they inherit whatever it writes to
 * `process.env`.
 */
export const publishTestDatabaseConnection = (args: {
  connection: TestDatabaseConnection;
  template: string;
}) => {
  process.env.NATURALI_ENGINE_TEST_DB_TEMPLATE = args.template;
  process.env.NATURALI_ENGINE_TEST_DB_HOST = args.connection.host;
  process.env.NATURALI_ENGINE_TEST_DB_PORT = String(args.connection.port);
  process.env.NATURALI_ENGINE_TEST_DB_USERNAME = args.connection.username;
  process.env.NATURALI_ENGINE_TEST_DB_PASSWORD = args.connection.password;
};

export const readTestDatabaseConnection = (): TestDatabaseConnection => {
  const host = process.env.NATURALI_ENGINE_TEST_DB_HOST;

  if (!host) {
    throw new Error(
      'NATURALI_ENGINE_TEST_DB_HOST is unset — the test database was never published. ' +
        'Run the suite through its Jest config so globalSetup executes.'
    );
  }

  return {
    host,
    port: Number(process.env.NATURALI_ENGINE_TEST_DB_PORT),
    username: process.env.NATURALI_ENGINE_TEST_DB_USERNAME ?? 'postgres',
    password: process.env.NATURALI_ENGINE_TEST_DB_PASSWORD ?? '',
  };
};

export const readTemplateDatabase = (): string => {
  const template = process.env.NATURALI_ENGINE_TEST_DB_TEMPLATE;

  if (!template) {
    throw new Error(
      'NATURALI_ENGINE_TEST_DB_TEMPLATE is unset — the template database was never ' +
        'published. Run the suite through its Jest config so globalSetup executes.'
    );
  }

  return template;
};

/**
 * Clone the template into a database of its own for one test file.
 *
 * This is what replaced a per-file `PostgreSqlContainer` + `sync()`: cloning
 * copies an already-built schema at the file level (tens of milliseconds)
 * instead of starting a container and re-running the DDL (seconds), while
 * giving each file exactly the same guarantee it had before — a private,
 * pristine database no other file can observe.
 */
export const createTestDatabase = async (args: {
  connection: TestDatabaseConnection;
  template: string;
}): Promise<string> => {
  const database = `naturali_engine_test_${randomUUID().replaceAll('-', '')}`;

  await withAdminClient({
    connection: args.connection,
    run: async (client) => {
      for (let attempt = 1; ; attempt += 1) {
        try {
          await client.query(
            `CREATE DATABASE "${database}" TEMPLATE "${args.template}"`
          );
          return;
        } catch (error) {
          if (attempt >= CLONE_ATTEMPTS || errorCode(error) !== OBJECT_IN_USE) {
            throw error;
          }
          await delay(CLONE_RETRY_DELAY_MS);
        }
      }
    },
  });

  return database;
};

/**
 * `WITH (FORCE)` terminates any session still attached. The pool is closed
 * before this runs, but a connection opened by the code under test and never
 * awaited would otherwise fail the drop and turn a passing file red for a
 * teardown detail.
 */
export const dropTestDatabase = async (args: {
  connection: TestDatabaseConnection;
  database: string;
}) => {
  await withAdminClient({
    connection: args.connection,
    run: async (client) => {
      await client.query(
        `DROP DATABASE IF EXISTS "${args.database}" WITH (FORCE)`
      );
    },
  });
};
