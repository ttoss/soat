import { defineMigration } from '@ttoss/postgresdb';

/**
 * The contract of `2026-12-03-share-actions-nullable`: a share's actions come
 * from its type's registry entry, so the column goes.
 */
export const shareActionsContracted = defineMigration({
  name: '2026-12-03-share-actions-contracted',
  description: 'Drops shares.actions; nothing reads or writes it.',
  isApplied: async (context) => {
    return !(
      (await context.tableExists({ table: 'shares' })) &&
      (await context.columnExists({ table: 'shares', column: 'actions' }))
    );
  },
  up: async (context) => {
    context.say('dropping shares.actions');
    await context.run({
      sql: 'ALTER TABLE shares DROP COLUMN IF EXISTS actions',
    });
  },
});
