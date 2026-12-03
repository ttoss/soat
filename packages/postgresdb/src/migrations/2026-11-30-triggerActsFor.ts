import { defineMigration } from '@ttoss/postgresdb';

const TABLE = 'triggers';
const COLUMNS = [
  ['acts_for_type', 'varchar(255)'],
  ['acts_for_id', 'varchar(255)'],
  ['acts_for_issued_at', 'timestamptz'],
] as const;

/** Whom a trigger's last write acted for. Nullable: a writer may name no one. */
export const triggerActsFor = defineMigration({
  name: '2026-11-30-trigger-acts-for',
  description: "triggers.acts_for_*, whom a trigger's last write acted for.",
  isApplied: async (context) => {
    if (!(await context.tableExists({ table: TABLE }))) return true;
    return context.columnExists({ table: TABLE, column: 'acts_for_id' });
  },
  up: async (context) => {
    for (const [column, type] of COLUMNS) {
      context.say(`adding ${TABLE}.${column}`);
      await context.addColumnIfMissing({ table: TABLE, column, type });
    }
  },
});
