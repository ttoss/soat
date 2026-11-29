import { defineMigration } from '@ttoss/postgresdb';

/**
 * `<old prefix>` → `<new prefix>` on every constraint, index and sequence of a
 * renamed table, so a migrated database names them as `sync` would.
 */
const renameOwnedObjects = (args: {
  table: string;
  from: string;
  to: string;
}) => {
  return `
    DO $$
    DECLARE item record;
    BEGIN
      FOR item IN
        SELECT conname AS name FROM pg_constraint
         WHERE conrelid = '${args.table}'::regclass
           AND starts_with(conname, '${args.from}')
      LOOP
        EXECUTE format('ALTER TABLE ${args.table} RENAME CONSTRAINT %I TO %I',
          item.name, replace(item.name, '${args.from}', '${args.to}'));
      END LOOP;
      FOR item IN
        SELECT c.relname AS name,
               CASE c.relkind WHEN 'S' THEN 'SEQUENCE' ELSE 'INDEX' END AS kind
          FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = current_schema()
           AND c.relkind IN ('i', 'S')
           AND starts_with(c.relname, '${args.from}')
      LOOP
        EXECUTE format('ALTER %s %I RENAME TO %I', item.kind,
          item.name, replace(item.name, '${args.from}', '${args.to}'));
      END LOOP;
    END
    $$;
  `;
};

/**
 * `actor_sessions` is `actor_tokens`, and `actor_session_refresh_tokens` is
 * `actor_token_refresh_tokens` (`actor_session_id` → `actor_token_id`). An
 * updatable view under each old name, old column names aliased, keeps the
 * release before this one reading and writing through the deploy.
 */
export const actorSessionsAreActorTokens = defineMigration({
  name: '2026-11-29-actor-sessions-are-actor-tokens',
  description:
    'Renames actor_sessions to actor_tokens and actor_session_refresh_tokens to actor_token_refresh_tokens (actor_session_id to actor_token_id), with an updatable view under each old name.',
  isApplied: async (context) => {
    const tables = await context.select<{ one: number }>({
      sql: `SELECT 1 AS one FROM pg_class c
              JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = current_schema()
               AND c.relkind = 'r'
               AND c.relname IN ('actor_sessions', 'actor_session_refresh_tokens')`,
    });
    return tables.length === 0;
  },
  up: async (context) => {
    context.say('renaming actor_sessions to actor_tokens');
    await context.run({
      sql: `
        ALTER TABLE actor_sessions RENAME TO actor_tokens;
        ${renameOwnedObjects({
          table: 'actor_tokens',
          from: 'actor_sessions_',
          to: 'actor_tokens_',
        })}

        ALTER TABLE actor_session_refresh_tokens
          RENAME TO actor_token_refresh_tokens;
        ALTER TABLE actor_token_refresh_tokens
          RENAME COLUMN actor_session_id TO actor_token_id;
        ${renameOwnedObjects({
          table: 'actor_token_refresh_tokens',
          from: 'actor_session_refresh_tokens_actor_session_id_',
          to: 'actor_token_refresh_tokens_actor_token_id_',
        })}
        ${renameOwnedObjects({
          table: 'actor_token_refresh_tokens',
          from: 'actor_session_refresh_tokens_',
          to: 'actor_token_refresh_tokens_',
        })}

        CREATE VIEW actor_sessions AS
          SELECT id, public_id, project_id, actor_id, audience, expires_at,
                 last_refreshed_at, created_at, updated_at
            FROM actor_tokens;
        CREATE VIEW actor_session_refresh_tokens AS
          SELECT id, token_hash, actor_token_id AS actor_session_id,
                 expires_at, spent_at
            FROM actor_token_refresh_tokens;
      `,
    });
  },
});
