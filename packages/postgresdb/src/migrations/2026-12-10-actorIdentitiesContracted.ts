import { defineMigration, type MigrationContext } from '@ttoss/postgresdb';

import {
  BACKFILL,
  holdsExternalIdWithoutIdentity,
} from './2026-12-10-actorIdentities';

const DROP_TRIGGER = `DROP TRIGGER IF EXISTS actors_external_id_identity ON actors;
DROP FUNCTION IF EXISTS actor_identities_from_external_id();`;

const holdsTrigger = async (context: MigrationContext) => {
  const rows = await context.select({
    sql: `SELECT 1 FROM pg_proc WHERE proname = 'actor_identities_from_external_id' LIMIT 1`,
  });
  return rows.length > 0;
};

/**
 * contract-of: 2026-12-10-actor-identities
 *
 * Drops the trigger keeping `actor_identities` equal to `actors.external_id`
 * and fills again an identity the previous release left without one.
 */
export const actorIdentitiesContracted = defineMigration({
  name: '2026-12-10-actor-identities-contracted',
  description:
    "Drops the actors trigger copying external_id into actor_identities and fills again an actor's external_id left without an identity.",
  isApplied: async (context) => {
    if (!(await context.tableExists({ table: 'actor_identities' }))) {
      return true;
    }
    return (
      !(await holdsTrigger(context)) &&
      !(await holdsExternalIdWithoutIdentity(context))
    );
  },
  up: async (context) => {
    context.say(
      'dropping the actor identities trigger and filling identities again'
    );
    await context.run({ sql: [DROP_TRIGGER, BACKFILL].join('\n') });
  },
});
