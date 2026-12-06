import { defineMigration, type MigrationContext } from '@ttoss/postgresdb';

import {
  copyPlatformPriceRows,
  PLATFORM_PROVIDER,
  PREVIOUS_PROVIDER,
} from './2026-12-06-platformPriceRows';

const leftUnder = async (args: {
  context: MigrationContext;
  table: string;
}): Promise<boolean> => {
  if (!(await args.context.tableExists({ table: args.table }))) return false;
  const rows = await args.context.select<{ found: boolean }>({
    sql: `SELECT EXISTS (SELECT 1 FROM ${args.table} WHERE provider = $1) AS found`,
    values: [PREVIOUS_PROVIDER],
  });
  return rows[0]?.found === true;
};

/**
 * The contract of `2026-12-06-platform-price-rows`: no stored row names the
 * previous platform SKU vendor. A platform price row written under it after
 * the expand is copied first, so deleting the previous rows drops no price.
 */
export const platformPriceRowsContracted = defineMigration({
  name: '2026-12-06-platform-price-rows-contracted',
  description:
    'Removes platform price rows under the previous SKU vendor and files usage events under naturali-engine.',
  isApplied: async (context) => {
    return !(
      (await leftUnder({ context, table: 'price_books' })) ||
      (await leftUnder({ context, table: 'usage_events' }))
    );
  },
  up: async (context) => {
    if (await context.tableExists({ table: 'price_books' })) {
      await copyPlatformPriceRows(context);
      context.say('deleting platform price rows under the previous slug');
      // Only a row whose copy exists goes, so a row the copy missed survives
      // and keeps the migration pending instead of losing its price.
      await context.run({
        sql: `DELETE FROM price_books p
               WHERE p.provider = $1
                 AND EXISTS (
                   SELECT 1 FROM price_books c
                    WHERE c.provider = $2
                      AND c.model = p.model
                      AND c.component = p.component
                      AND c.effective_from = p.effective_from
                      AND c.project_id IS NOT DISTINCT FROM p.project_id
                      AND c.ai_provider_id IS NOT DISTINCT FROM p.ai_provider_id)`,
        values: [PREVIOUS_PROVIDER, PLATFORM_PROVIDER],
      });
    }
    if (await context.tableExists({ table: 'usage_events' })) {
      context.say('filing usage events under the engine slug');
      await context.run({
        sql: 'UPDATE usage_events SET provider = $2 WHERE provider = $1',
        values: [PREVIOUS_PROVIDER, PLATFORM_PROVIDER],
      });
    }
  },
});
