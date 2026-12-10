import { defineMigration } from '@ttoss/postgresdb';

const NULLABLE_SQL = `
  SELECT is_nullable FROM information_schema.columns
   WHERE table_schema = current_schema()
     AND table_name = 'oauth_connections' AND column_name = 'actor_id'
`;

/**
 * `oauth_connections.actor_id` nullable: a sign-in's connection has no actor
 * until its callback finds or creates one. `sync` never relaxes a foreign key.
 */
export const oauthConnectionSignInActor = defineMigration({
  name: '2026-12-10-oauth-connection-sign-in-actor',
  description:
    'oauth_connections.actor_id nullable, for a sign-in pending its callback.',
  isApplied: async (context) => {
    const [row] = await context.select<{ is_nullable: string }>({
      sql: NULLABLE_SQL,
    });
    return !row || row.is_nullable === 'YES';
  },
  up: async (context) => {
    context.say('making oauth_connections.actor_id nullable');
    await context.run({
      sql: 'ALTER TABLE oauth_connections ALTER COLUMN actor_id DROP NOT NULL',
    });
  },
});
