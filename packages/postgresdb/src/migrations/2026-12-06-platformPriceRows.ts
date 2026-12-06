import { defineMigration, type MigrationContext } from '@ttoss/postgresdb';

import { generatePublicId, PUBLIC_ID_PREFIXES } from '../utils/publicId';

/** The slug platform price rows were filed under before the engine's name. */
export const PREVIOUS_PROVIDER = 'soat';

export const PLATFORM_PROVIDER = 'naturali-engine';

/** Columns a copy takes verbatim: all but its identity and its provider. */
const copiedColumns = async (context: MigrationContext): Promise<string[]> => {
  const rows = await context.select<{ column_name: string }>({
    sql: `SELECT column_name FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'price_books'
             AND column_name NOT IN ('id', 'public_id', 'provider')
           ORDER BY ordinal_position`,
  });
  return rows.map((row) => {
    return row.column_name;
  });
};

/** Platform rows under the previous slug with no copy under the engine's. */
const pendingIds = async (context: MigrationContext): Promise<string[]> => {
  if (!(await context.tableExists({ table: 'price_books' }))) return [];
  const rows = await context.select<{ id: unknown }>({
    sql: `SELECT p.id FROM price_books p
           WHERE p.provider = $1
             AND NOT EXISTS (
               SELECT 1 FROM price_books c
                WHERE c.provider = $2
                  AND c.model = p.model
                  AND c.component = p.component
                  AND c.effective_from = p.effective_from
                  AND c.project_id IS NOT DISTINCT FROM p.project_id
                  AND c.ai_provider_id IS NOT DISTINCT FROM p.ai_provider_id)
           ORDER BY p.id`,
    values: [PREVIOUS_PROVIDER, PLATFORM_PROVIDER],
  });
  return rows.map((row) => {
    return String(row.id);
  });
};

/** Copies every platform row that has no copy under the engine's slug. */
export const copyPlatformPriceRows = async (
  context: MigrationContext
): Promise<void> => {
  const ids = await pendingIds(context);
  context.say(`copying ${ids.length} platform price rows`);
  if (ids.length === 0) return;
  const columns = (await copiedColumns(context)).join(', ');
  const input = ids.map((id) => {
    return { id, public_id: generatePublicId(PUBLIC_ID_PREFIXES.price) };
  });
  // One statement, so no platform row is left priced under one slug only.
  await context.run({
    sql: `INSERT INTO price_books (public_id, provider, ${columns})
            SELECT i.public_id, $2, ${columns
              .split(', ')
              .map((column) => {
                return `p.${column}`;
              })
              .join(', ')}
              FROM jsonb_to_recordset($1::jsonb) AS i(id text, public_id text)
              JOIN price_books p ON p.id::text = i.id`,
    values: [JSON.stringify(input), PLATFORM_PROVIDER],
  });
};

/**
 * Every platform price row gains a copy filed under `naturali-engine`, the
 * slug the server prices platform meters and resource rows against. The
 * previous rows stay for the release still serving; the contract removes them.
 */
export const platformPriceRows = defineMigration({
  name: '2026-12-06-platform-price-rows',
  description:
    'Copies every platform price row to the naturali-engine SKU vendor, keeping the previous rows.',
  isApplied: async (context) => {
    return (await pendingIds(context)).length === 0;
  },
  up: copyPlatformPriceRows,
});
