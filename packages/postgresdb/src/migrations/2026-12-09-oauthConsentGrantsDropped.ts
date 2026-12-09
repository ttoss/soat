import { defineMigration } from '@ttoss/postgresdb';

const TABLE = 'oauth_consent_grants';

/**
 * Nothing reads or writes `oauth_consent_grants`: consent is held in
 * `oauth_pending_authorizations`. Dropping the table takes its index and
 * sequence with it.
 */
export const oauthConsentGrantsDropped = defineMigration({
  name: '2026-12-09-oauth-consent-grants-dropped',
  description: 'Drops the oauth_consent_grants table.',
  isApplied: async (context) => {
    return !(await context.tableExists({ table: TABLE }));
  },
  up: async (context) => {
    context.say(`dropping ${TABLE}`);
    await context.run({ sql: `DROP TABLE IF EXISTS ${TABLE}` });
  },
});
