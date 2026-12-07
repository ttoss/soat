import { defineMigration } from '@ttoss/postgresdb';

const TABLE = 'audit_entries';

const TRIGGER = 'audit_entries_outcome_from_status';

/**
 * The contract of `2026-12-07-audit-entry-intents`: every row names its
 * `outcome`, which nothing derives from `status`.
 */
export const auditEntryIntentsContracted = defineMigration({
  name: '2026-12-07-audit-entry-intents-contracted',
  description:
    'Drops the audit_entries outcome trigger, fills outcome left null, and sets it NOT NULL.',
  isApplied: async (context) => {
    if (!(await context.tableExists({ table: TABLE }))) return true;
    if (!(await context.columnExists({ table: TABLE, column: 'outcome' }))) {
      return false;
    }
    const [row] = await context.select<{ pending: boolean }>({
      sql: `SELECT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = '${TRIGGER}')
                OR EXISTS (SELECT 1 FROM pg_proc WHERE proname = '${TRIGGER}')
                OR EXISTS (SELECT 1 FROM information_schema.columns
                            WHERE table_schema = current_schema()
                              AND table_name = '${TABLE}'
                              AND column_name = 'outcome'
                              AND is_nullable = 'YES') AS pending`,
    });
    return row?.pending === false;
  },
  up: async (context) => {
    if (!(await context.tableExists({ table: TABLE }))) return;
    context.say(`dropping ${TRIGGER}; ${TABLE}.outcome NOT NULL`);
    await context.run({
      sql: `DROP TRIGGER IF EXISTS ${TRIGGER} ON ${TABLE};
        DROP FUNCTION IF EXISTS ${TRIGGER}();
        UPDATE ${TABLE} SET outcome = CASE
            WHEN status IS NULL THEN 'pending'
            WHEN status IN (401, 403) THEN 'denied'
            WHEN status < 400 THEN 'success'
            ELSE 'failure'
          END
         WHERE outcome IS NULL;
        ALTER TABLE ${TABLE} ALTER COLUMN outcome SET NOT NULL;`,
    });
  },
});
