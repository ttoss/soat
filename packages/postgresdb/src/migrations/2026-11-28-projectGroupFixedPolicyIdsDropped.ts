import { defineMigration } from '@ttoss/postgresdb';

/**
 * The contract of `2026-11-28-project-group-control-policy-ids`: nothing reads
 * `fixed_policy_ids` any more, so it goes with the trigger that kept it equal
 * to `control_policy_ids`, and the trigger's function.
 */
export const projectGroupFixedPolicyIdsDropped = defineMigration({
  name: '2026-11-28-project-group-fixed-policy-ids-dropped',
  description:
    'Drops project_groups.fixed_policy_ids, its trigger and its function.',
  isApplied: async (context) => {
    if (!(await context.tableExists({ table: 'project_groups' }))) return true;
    if (
      await context.columnExists({
        table: 'project_groups',
        column: 'fixed_policy_ids',
      })
    ) {
      return false;
    }
    const left = await context.select<{ one: number }>({
      sql: `SELECT 1 AS one FROM pg_proc
             WHERE proname = 'soat_project_group_control_policy_ids'`,
    });
    return left.length === 0;
  },
  up: async (context) => {
    context.say('dropping project_groups.fixed_policy_ids');
    await context.run({
      sql: `
        DROP TRIGGER IF EXISTS project_groups_control_policy_ids ON project_groups;
        DROP FUNCTION IF EXISTS soat_project_group_control_policy_ids();
        ALTER TABLE project_groups DROP COLUMN IF EXISTS fixed_policy_ids;
      `,
    });
  },
});
