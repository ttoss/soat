import { defineMigration, type MigrationContext } from '@ttoss/postgresdb';

const TABLE = 'audit_entries';

const TRIGGER = 'audit_entries_outcome_from_status';

/**
 * Fills `outcome` from `status` on a row the previous release inserts, which
 * names no `outcome`. The contract drops it and sets `outcome` NOT NULL.
 */
const OUTCOME_FUNCTION = `CREATE OR REPLACE FUNCTION ${TRIGGER}() RETURNS trigger AS $$
BEGIN
  IF NEW.outcome IS NULL THEN
    NEW.outcome := CASE
      WHEN NEW.status IS NULL THEN 'pending'
      WHEN NEW.status IN (401, 403) THEN 'denied'
      WHEN NEW.status < 400 THEN 'success'
      ELSE 'failure'
    END;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;`;

const isNullable = async (args: {
  context: MigrationContext;
  column: string;
}) => {
  const [row] = await args.context.select<{ is_nullable: string }>({
    sql: `SELECT is_nullable FROM information_schema.columns
           WHERE table_schema = current_schema()
             AND table_name = '${TABLE}' AND column_name = '${args.column}'`,
  });
  return row?.is_nullable !== 'NO';
};

const publicIdWide = async (context: MigrationContext) => {
  const [row] = await context.select<{ length: number | null }>({
    sql: `SELECT character_maximum_length AS length
            FROM information_schema.columns
           WHERE table_schema = current_schema()
             AND table_name = '${TABLE}' AND column_name = 'public_id'`,
  });
  return (row?.length ?? 64) >= 64;
};

const triggerExists = async (context: MigrationContext) => {
  const rows = await context.select({
    sql: `SELECT 1 FROM pg_trigger WHERE tgname = '${TRIGGER}'`,
  });
  return rows.length > 0;
};

/**
 * Expand: an audit entry is an intent (`outcome` `pending`, no `status`) or a
 * result naming its intent in `intent_id`. Adds `outcome`, `intent_id` and
 * `resource_type`, backfills `outcome` from `status`, makes `status` nullable,
 * widens `public_id` to the 64 characters an entry id may take, and keeps the
 * previous release's inserts filling `outcome`.
 */
export const auditEntryIntents = defineMigration({
  name: '2026-12-07-audit-entry-intents',
  description:
    'outcome, intent_id and resource_type on audit_entries; status nullable; public_id widened; outcome filled for the previous release.',
  isApplied: async (context) => {
    if (!(await context.tableExists({ table: TABLE }))) return true;
    for (const column of ['outcome', 'intent_id', 'resource_type']) {
      if (!(await context.columnExists({ table: TABLE, column }))) {
        return false;
      }
    }
    if (!(await isNullable({ context, column: 'status' }))) return false;
    if (!(await publicIdWide(context))) return false;
    // A table `sync` built holds `outcome` NOT NULL and no previous release.
    return (
      !(await isNullable({ context, column: 'outcome' })) ||
      (await triggerExists(context))
    );
  },
  up: async (context) => {
    if (!(await context.tableExists({ table: TABLE }))) return;
    context.say(`adding ${TABLE}.outcome, intent_id, resource_type`);
    await context.addColumnIfMissing({
      table: TABLE,
      column: 'outcome',
      type: 'varchar(16)',
    });
    await context.addColumnIfMissing({
      table: TABLE,
      column: 'intent_id',
      type: 'varchar(64)',
    });
    await context.addColumnIfMissing({
      table: TABLE,
      column: 'resource_type',
      type: 'varchar(255)',
    });
    context.say(`backfilling ${TABLE}.outcome and installing ${TRIGGER}`);
    await context.run({
      sql: `${OUTCOME_FUNCTION}
        DROP TRIGGER IF EXISTS ${TRIGGER} ON ${TABLE};
        CREATE TRIGGER ${TRIGGER} BEFORE INSERT ON ${TABLE}
          FOR EACH ROW EXECUTE FUNCTION ${TRIGGER}();
        ALTER TABLE ${TABLE} ALTER COLUMN status DROP NOT NULL;
        ALTER TABLE ${TABLE} ALTER COLUMN public_id TYPE varchar(64);
        UPDATE ${TABLE} SET outcome = CASE
            WHEN status IN (401, 403) THEN 'denied'
            WHEN status < 400 THEN 'success'
            ELSE 'failure'
          END
         WHERE outcome IS NULL;`,
    });
  },
});
