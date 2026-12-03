import { defineMigration } from '@ttoss/postgresdb';

/**
 * The contract of `2026-11-30-trigger-acts-for`'s `acts_for_issued_at`: a
 * trigger's `acts_for` is a record of its writer, so nothing reads it.
 */
export const triggerActsForIssuedAtDropped = defineMigration({
  name: '2026-12-03-trigger-acts-for-issued-at-dropped',
  description: 'Drops triggers.acts_for_issued_at; nothing reads or writes it.',
  isApplied: async (context) => {
    return !(
      (await context.tableExists({ table: 'triggers' })) &&
      (await context.columnExists({
        table: 'triggers',
        column: 'acts_for_issued_at',
      }))
    );
  },
  up: async (context) => {
    context.say('dropping triggers.acts_for_issued_at');
    await context.run({
      sql: 'ALTER TABLE triggers DROP COLUMN IF EXISTS acts_for_issued_at',
    });
  },
});
