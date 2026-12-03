import { defineMigration } from '@ttoss/postgresdb';

/**
 * A share carries its type's share-link actions from the registry, so nothing
 * writes `shares.actions`. Nullable until its contract drops it, which keeps
 * the previous release, still writing and selecting it, working.
 */
export const shareActionsNullable = defineMigration({
  name: '2026-12-03-share-actions-nullable',
  description: 'Makes shares.actions nullable; nothing writes it.',
  isApplied: async (context) => {
    if (!(await context.tableExists({ table: 'shares' }))) return true;
    const [column] = await context.select<{ is_nullable: string }>({
      sql: `SELECT is_nullable FROM information_schema.columns
             WHERE table_schema = current_schema()
               AND table_name = 'shares' AND column_name = 'actions'`,
    });
    return column?.is_nullable !== 'NO';
  },
  up: async (context) => {
    context.say('making shares.actions nullable');
    await context.run({
      sql: 'ALTER TABLE shares ALTER COLUMN actions DROP NOT NULL',
    });
  },
});
