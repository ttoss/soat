import { defineMigration } from '@ttoss/postgresdb';

/**
 * The contract of `2026-11-29-actor-sessions-are-actor-tokens`: nothing reads
 * the old names, so the views under them go. The tables stay.
 */
export const actorSessionViewsDropped = defineMigration({
  name: '2026-11-30-actor-session-views-dropped',
  description:
    'Drops the actor_sessions and actor_session_refresh_tokens views.',
  isApplied: async (context) => {
    const views = await context.select<{ one: number }>({
      sql: `SELECT 1 AS one FROM pg_class c
              JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = current_schema()
               AND c.relkind = 'v'
               AND c.relname IN ('actor_sessions', 'actor_session_refresh_tokens')`,
    });
    return views.length === 0;
  },
  up: async (context) => {
    context.say('dropping the actor_sessions views');
    await context.run({
      sql: `
        DROP VIEW IF EXISTS actor_session_refresh_tokens;
        DROP VIEW IF EXISTS actor_sessions;
      `,
    });
  },
});
