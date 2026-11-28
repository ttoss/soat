import { defineMigration } from '@ttoss/postgresdb';

/**
 * Keeps `fixed_policy_ids` and `control_policy_ids` equal whichever a release
 * writes, while the release before this one still reads the old column.
 */
const TRIGGER_SQL = `
  CREATE OR REPLACE FUNCTION soat_project_group_control_policy_ids()
  RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_OP = 'INSERT' THEN
      IF NEW.control_policy_ids = '{}' AND NEW.fixed_policy_ids <> '{}' THEN
        NEW.control_policy_ids := NEW.fixed_policy_ids;
      ELSE
        NEW.fixed_policy_ids := NEW.control_policy_ids;
      END IF;
    ELSIF NEW.control_policy_ids IS DISTINCT FROM OLD.control_policy_ids THEN
      NEW.fixed_policy_ids := NEW.control_policy_ids;
    ELSIF NEW.fixed_policy_ids IS DISTINCT FROM OLD.fixed_policy_ids THEN
      NEW.control_policy_ids := NEW.fixed_policy_ids;
    END IF;
    RETURN NEW;
  END
  $$;

  DROP TRIGGER IF EXISTS project_groups_control_policy_ids ON project_groups;
  CREATE TRIGGER project_groups_control_policy_ids
    BEFORE INSERT OR UPDATE ON project_groups
    FOR EACH ROW EXECUTE FUNCTION soat_project_group_control_policy_ids();
`;

/**
 * A project group's operator policies are `control_policy_ids`: the column
 * beside `fixed_policy_ids`, backfilled, and kept equal to it by a trigger.
 */
export const projectGroupControlPolicyIds = defineMigration({
  name: '2026-11-28-project-group-control-policy-ids',
  description:
    'project_groups.control_policy_ids beside fixed_policy_ids, backfilled and kept equal by a trigger.',
  isApplied: async (context) => {
    if (!(await context.tableExists({ table: 'project_groups' }))) return true;
    // A schema `sync` built has no old column, so nothing to keep equal.
    if (
      !(await context.columnExists({
        table: 'project_groups',
        column: 'fixed_policy_ids',
      }))
    ) {
      return true;
    }
    if (
      !(await context.columnExists({
        table: 'project_groups',
        column: 'control_policy_ids',
      }))
    ) {
      return false;
    }
    const triggers = await context.select<{ one: number }>({
      sql: `SELECT 1 AS one FROM pg_trigger
             WHERE tgname = 'project_groups_control_policy_ids'`,
    });
    return triggers.length > 0;
  },
  up: async (context) => {
    context.say('adding project_groups.control_policy_ids');
    await context.run({
      sql: `
        ALTER TABLE project_groups
          ADD COLUMN IF NOT EXISTS control_policy_ids varchar(255)[]
          NOT NULL DEFAULT '{}';
        UPDATE project_groups SET control_policy_ids = fixed_policy_ids;
        ${TRIGGER_SQL}
      `,
    });
  },
});
