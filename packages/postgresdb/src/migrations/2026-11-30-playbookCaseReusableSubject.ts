import { defineMigration } from '@ttoss/postgresdb';

const TABLE = 'playbook_cases';
const COLUMN = 'reusable_subject';

/**
 * The subject of a case created with `reuse_existing`. `sync` never alters an
 * existing table, so the column is a migration; the unique index over
 * `(playbook_id, actor_id, reusable_subject)` is the model's, built by the
 * sync after it. Existing cases stay null, so no row can collide.
 */
export const playbookCaseReusableSubject = defineMigration({
  name: '2026-11-30-playbook-case-reusable-subject',
  description:
    'playbook_cases.reusable_subject, unique per playbook and actor, so one reusable case exists per subject.',
  isApplied: async (context) => {
    if (!(await context.tableExists({ table: TABLE }))) return true;
    return context.columnExists({ table: TABLE, column: COLUMN });
  },
  up: async (context) => {
    context.say(`adding ${TABLE}.${COLUMN}`);
    await context.addColumnIfMissing({
      table: TABLE,
      column: COLUMN,
      type: 'varchar(255)',
    });
  },
});
