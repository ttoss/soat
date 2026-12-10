import { defineMigration, type MigrationContext } from '@ttoss/postgresdb';

const NAMES_NONE = `actor_tokens.policy_ids = '[]'::jsonb
   AND jsonb_typeof(projects.actor_policy_ids) = 'array'
   AND jsonb_array_length(projects.actor_policy_ids) > 0`;

export const FILL_ACTOR_TOKEN_POLICY_IDS = `UPDATE actor_tokens
   SET policy_ids = projects.actor_policy_ids
  FROM projects
 WHERE projects.id = actor_tokens.project_id
   AND ${NAMES_NONE}`;

const tablesExist = async (context: MigrationContext) => {
  return (
    (await context.tableExists({ table: 'actor_tokens' })) &&
    (await context.tableExists({ table: 'projects' })) &&
    (await context.columnExists({
      table: 'projects',
      column: 'actor_policy_ids',
    }))
  );
};

/**
 * Whether an actor token names no policy while its project's
 * `actor_policy_ids` names some.
 */
export const holdsActorTokenWithoutPolicies = async (
  context: MigrationContext
) => {
  if (!(await tablesExist(context))) return false;
  const rows = await context.select({
    sql: `SELECT 1 FROM actor_tokens
            JOIN projects ON projects.id = actor_tokens.project_id
           WHERE ${NAMES_NONE}
           LIMIT 1`,
  });
  return rows.length > 0;
};

/**
 * Expand: an actor token carries its own `policy_ids`. Adds the column and
 * fills each token naming none with its project's `actor_policy_ids`, the
 * grant it held until now. The previous release keeps minting tokens naming
 * none while this one deploys, so the contract fills them again.
 */
export const actorTokenPolicyIds = defineMigration({
  name: '2026-12-10-actor-token-policy-ids',
  description:
    "actor_tokens.policy_ids (jsonb, default []), filled from the project's actor_policy_ids where empty.",
  isApplied: async (context) => {
    if (!(await tablesExist(context))) return true;
    if (
      !(await context.columnExists({
        table: 'actor_tokens',
        column: 'policy_ids',
      }))
    ) {
      return false;
    }
    return !(await holdsActorTokenWithoutPolicies(context));
  },
  up: async (context) => {
    if (!(await tablesExist(context))) return;
    context.say("filling each actor token's policy_ids from its project");
    await context.run({
      sql: `
        ALTER TABLE actor_tokens
          ADD COLUMN IF NOT EXISTS policy_ids jsonb NOT NULL DEFAULT '[]'::jsonb;
        ${FILL_ACTOR_TOKEN_POLICY_IDS};
      `,
    });
  },
});
