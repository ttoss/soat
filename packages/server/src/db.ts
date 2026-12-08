import { models, SCHEMA_SYNC_OPTIONS } from '@naturali/engine-postgresdb';
import type { App } from '@ttoss/http-server';
import type { Sequelize } from '@ttoss/postgresdb';
import { initialize, syncWithAdvisoryLock } from '@ttoss/postgresdb';
import createDebug from 'debug';

import { loggableError } from './lib/loggableError';
import { installTaskSearchIndex } from './lib/taskSearchIndex';

const log = createDebug('naturali-engine:db');

export { models };

export type DB = Awaited<ReturnType<typeof initialize<typeof models>>>;

export let db: DB;

/**
 * Fixed 64-bit key for the schema-sync advisory lock.
 *
 * Every process that syncs contends on this one constant so exactly one
 * performs the DDL — it must stay identical across releases, otherwise
 * concurrent runs would take different locks and stop serializing. Arbitrary
 * but stable value standing for "naturali-engine schema sync".
 *
 * Distinct from the migration runner's own lock key, which the two take
 * sequentially and never nested (`schema.ts`).
 */
export const SCHEMA_SYNC_LOCK_KEY = 0x50a7_5c_00;

const DEFAULT_SCHEMA_SYNC_LOCK_TIMEOUT_MS = 600_000;

/**
 * Upper bound (ms) on how long a schema step waits to *acquire* its advisory
 * lock before failing fast. Overridable via `SCHEMA_SYNC_LOCK_TIMEOUT_MS`.
 *
 * It must stay **larger than a legitimate migration's duration**: a process
 * merely waiting for a live peer's schema step to finish should wait it out,
 * not abort.
 */
export const getSchemaSyncLockTimeoutMs = (): number => {
  const raw = Number(process.env.SCHEMA_SYNC_LOCK_TIMEOUT_MS);
  return Number.isInteger(raw) && raw > 0
    ? raw
    : DEFAULT_SCHEMA_SYNC_LOCK_TIMEOUT_MS;
};

/**
 * Serializes the schema sync behind a Postgres advisory lock so
 * concurrent runs don't race the DDL. Bounded by `lockTimeoutMs`: a lock held
 * by a SIGKILLed peer can outlive it by minutes, and an unbounded wait would
 * deadlock the whole deploy instead of failing fast.
 */
export const syncSchemaWithAdvisoryLock = async (args: {
  sequelize: Sequelize;
}) => {
  const lockTimeoutMs = getSchemaSyncLockTimeoutMs();
  log(
    'syncSchemaWithAdvisoryLock: key=%d lockTimeoutMs=%d',
    SCHEMA_SYNC_LOCK_KEY,
    lockTimeoutMs
  );
  await syncWithAdvisoryLock({
    sequelize: args.sequelize,
    key: SCHEMA_SYNC_LOCK_KEY,
    sync: SCHEMA_SYNC_OPTIONS,
    lockTimeoutMs,
  });
};

/**
 * Connections one hybrid knowledge search holds at once: a vector and a lexical
 * query over each of the two stores, run in parallel, each inside its own
 * `SET LOCAL` transaction (`withBoundedSearch`).
 */
export const CONNECTIONS_PER_HYBRID_SEARCH = 4;

/**
 * Pool ceiling. Sequelize's own default is 5, which one hybrid search nearly
 * exhausts and two exceed — the second would queue and could reach
 * `ConnectionAcquireTimeoutError` under modest load. Sized for two concurrent
 * searches with headroom for the rest of the request mix.
 *
 * Raise it with `DATABASE_POOL_MAX` where a deployment runs hotter, remembering
 * that the server's total is this times the number of tasks, and that the total
 * has to stay under the database's own `max_connections`.
 */
export const DEFAULT_POOL_MAX = 2 * CONNECTIONS_PER_HYBRID_SEARCH + 2;

const getPoolMax = (): number => {
  const raw = Number(process.env.DATABASE_POOL_MAX);
  return Number.isInteger(raw) && raw > 0 ? raw : DEFAULT_POOL_MAX;
};

/**
 * Build the options passed to `@ttoss/postgresdb`'s `initialize`.
 *
 * `keepDefaultTimezone: true` stops Sequelize from issuing
 * `SET TIME ZONE INTERVAL '+00:00' HOUR TO MINUTE` on every new pooled
 * connection. Sequelize v6 sends that alongside `SET client_min_messages` as a
 * single multi-statement session-setup query, which crashes AWS Aurora
 * PostgreSQL 18.3 (the whole instance restarts) and prevents the server from
 * booting. Sequelize's default timezone is already UTC — the same as
 * PostgreSQL's default session timezone — so suppressing the SET has no
 * behavioural effect while keeping the server bootable on Aurora 18.3.
 */
export const buildDatabaseConfig = () => {
  return {
    models,
    createVectorExtension: true,
    keepDefaultTimezone: true,
    pool: { max: getPoolMax() },
    host: process.env.DATABASE_HOST,
    port: Number(process.env.DATABASE_PORT),
    database: process.env.DATABASE_NAME,
    username: process.env.DATABASE_USER,
    password: process.env.DATABASE_PASSWORD,
  };
};

/**
 * Surface a database connection failure to stderr.
 *
 * Startup exits with `process.exit(1)` and the `debug` logger is normally
 * disabled in production, so without an explicit `console.error` the connection
 * error is swallowed entirely — nothing reaches a TTY, a pipe, a file, or
 * CloudWatch. Printing here turns a silent `exit 1` into an actionable message.
 */
export const logDatabaseConnectionError = (error: unknown) => {
  // eslint-disable-next-line no-console
  console.error('failed to connect to database:', loggableError(error));
};

// PostgreSQL error codes for "this object already exists": a unique violation
// on `pg_extension_name_index`, or the duplicate-object error.
const DUPLICATE_OBJECT_CODES = new Set(['23505', '42710']);

const errorCodeOf = (error: object): string | undefined => {
  for (const key of ['original', 'parent'] as const) {
    const nested: unknown = (error as Record<string, unknown>)[key];
    if (typeof nested === 'object' && nested !== null) {
      const code = (nested as Record<string, unknown>).code;
      if (typeof code === 'string') return code;
    }
  }
  return undefined;
};

/**
 * Whether an initialization failure is the benign `CREATE EXTENSION` race.
 *
 * `CREATE EXTENSION IF NOT EXISTS` is **not** race-safe: the existence check
 * and the insert are not atomic, so two processes booting at the same moment
 * (the API tier and a worker-fleet member, or several API tasks in a rolling
 * deploy) can both pass the check and one loses on `pg_extension_name_index`.
 * The loser's boot fails even though the extension is now present — retrying
 * simply succeeds. Anything else (bad credentials, unreachable host, a real
 * permission error) is not this, and must still fail the boot.
 */
export const isConcurrentExtensionCreationError = (error: unknown): boolean => {
  if (typeof error !== 'object' || error === null) return false;
  const sql = (error as Record<string, unknown>).sql;
  if (typeof sql !== 'string' || !sql.includes('CREATE EXTENSION')) {
    return false;
  }
  const code = errorCodeOf(error);
  return code !== undefined && DUPLICATE_OBJECT_CODES.has(code);
};

const EXTENSION_RACE_RETRIES = 3;
export const initializeDatabase = async (app: App) => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      db = await initialize(buildDatabaseConfig());
      break;
    } catch (error) {
      if (
        attempt >= EXTENSION_RACE_RETRIES ||
        !isConcurrentExtensionCreationError(error)
      ) {
        throw error;
      }
      // No backoff needed: PostgreSQL raises the duplicate only once the
      // transaction that won the race has committed, so the retry's
      // `IF NOT EXISTS` already sees the extension and skips creating it.
      log('initializeDatabase: extension creation raced, retry %d', attempt);
    }
  }

  installTaskSearchIndex();
  app.context.db = db;

  return db;
};
