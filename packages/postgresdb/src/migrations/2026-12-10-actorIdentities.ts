import { defineMigration, type MigrationContext } from '@ttoss/postgresdb';

/**
 * `actor_identities` as the `ActorIdentity` model declares it; the sync that
 * follows finds it built. Created here because the backfill runs before sync.
 */
const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS actor_identities (
  id SERIAL PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE ON UPDATE CASCADE,
  actor_id INTEGER NOT NULL REFERENCES actors (id) ON DELETE CASCADE ON UPDATE CASCADE,
  identity VARCHAR(255) NOT NULL,
  source_type VARCHAR(16) NOT NULL,
  source_oauth_client_id VARCHAR(32),
  created_by_principal_type VARCHAR(16),
  created_by_principal_id VARCHAR(32),
  created_by_acts_for_type VARCHAR(255),
  created_by_acts_for_id VARCHAR(255),
  created_at TIMESTAMP WITH TIME ZONE
);
CREATE UNIQUE INDEX IF NOT EXISTS actor_identities_project_id_identity_unique
  ON actor_identities (project_id, identity);
CREATE INDEX IF NOT EXISTS actor_identities_actor_id_idx
  ON actor_identities (actor_id);`;

/** Every actor's `external_id` as an identity of it, linked by a caller. */
export const BACKFILL = `INSERT INTO actor_identities
    (project_id, actor_id, identity, source_type, created_at)
  SELECT project_id, id, external_id, 'caller', created_at
    FROM actors
   WHERE external_id IS NOT NULL
  ON CONFLICT (project_id, identity) DO NOTHING;`;

/**
 * The previous release writes `external_id` without an identity while this
 * one deploys. Deferred to commit, so a transaction that links the identity
 * itself (this release) finds it there and adds nothing.
 */
const KEEP_EQUAL = `CREATE OR REPLACE FUNCTION actor_identities_from_external_id() RETURNS trigger AS $$
BEGIN
  INSERT INTO actor_identities (project_id, actor_id, identity, source_type, created_at)
    SELECT project_id, id, external_id, 'caller', NOW()
      FROM actors
     WHERE id = NEW.id AND external_id IS NOT NULL
  ON CONFLICT (project_id, identity) DO NOTHING;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS actors_external_id_identity ON actors;
CREATE CONSTRAINT TRIGGER actors_external_id_identity
  AFTER INSERT OR UPDATE OF external_id ON actors
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION actor_identities_from_external_id();`;

const actorsExist = async (context: MigrationContext) => {
  return (
    (await context.tableExists({ table: 'actors' })) &&
    (await context.columnExists({ table: 'actors', column: 'external_id' }))
  );
};

/** Whether an actor's `external_id` is not one of its identities. */
export const holdsExternalIdWithoutIdentity = async (
  context: MigrationContext
) => {
  if (!(await actorsExist(context))) return false;
  if (!(await context.tableExists({ table: 'actor_identities' }))) {
    const rows = await context.select({
      sql: 'SELECT 1 FROM actors WHERE external_id IS NOT NULL LIMIT 1',
    });
    return rows.length > 0;
  }
  const rows = await context.select({
    sql: `SELECT 1 FROM actors
           WHERE external_id IS NOT NULL
             AND NOT EXISTS (
               SELECT 1 FROM actor_identities i
                WHERE i.project_id = actors.project_id
                  AND i.identity = actors.external_id
             )
           LIMIT 1`,
  });
  return rows.length > 0;
};

/**
 * Expand: an actor's sign-in identities live in `actor_identities`, its
 * `external_id` among them. Backfills one per actor with an `external_id`,
 * and a deferred trigger adds the identity of an `external_id` the previous
 * release writes. The contract drops the trigger and backfills again.
 */
export const actorIdentities = defineMigration({
  name: '2026-12-10-actor-identities',
  description:
    "actor_identities, holding each actor's external_id as an identity, kept so by a deferred trigger on actors.",
  isApplied: async (context) => {
    if (!(await actorsExist(context))) return true;
    if (!(await context.tableExists({ table: 'actor_identities' }))) {
      return false;
    }
    return !(await holdsExternalIdWithoutIdentity(context));
  },
  up: async (context) => {
    if (!(await actorsExist(context))) return;
    context.say("backfilling actor_identities from each actor's external_id");
    await context.run({
      sql: [CREATE_TABLE, BACKFILL, KEEP_EQUAL].join('\n'),
    });
  },
});
