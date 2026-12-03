import { defineMigration, type MigrationContext } from '@ttoss/postgresdb';

import { ORGANIZATION_CARRIERS } from './2026-12-02-organizationTables';

const leftovers = async (context: MigrationContext) => {
  const view = await context.select({
    sql: `SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = current_schema() AND c.relkind = 'v'
             AND c.relname = 'project_groups'`,
  });
  const syncFunction = await context.select({
    sql: `SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = current_schema() AND p.proname = 'organization_id_sync'`,
  });
  const carriers: string[] = [];
  for (const { table } of ORGANIZATION_CARRIERS) {
    if (
      (await context.tableExists({ table })) &&
      (await context.columnExists({ table, column: 'project_group_id' }))
    ) {
      carriers.push(table);
    }
  }
  return {
    view: view.length > 0,
    syncFunction: syncFunction.length > 0,
    carriers,
  };
};

/**
 * The contract of `2026-12-02-organization-tables`: nothing reads the old
 * names, so the `project_groups` view, each carrier's `project_group_id` (and
 * its index) and the trigger keeping it equal to `organization_id` go.
 */
export const organizationTablesContracted = defineMigration({
  name: '2026-12-03-organization-tables-contracted',
  description:
    'Drops the project_groups view, project_group_id on policies, projects and api_keys, and their organization_id_sync trigger.',
  isApplied: async (context) => {
    const left = await leftovers(context);
    return !left.view && !left.syncFunction && left.carriers.length === 0;
  },
  up: async (context) => {
    const left = await leftovers(context);
    const statements: string[] = [];
    for (const { table } of ORGANIZATION_CARRIERS) {
      if (await context.tableExists({ table })) {
        statements.push(
          `DROP TRIGGER IF EXISTS ${table}_organization_id_sync ON ${table};`
        );
      }
    }
    statements.push('DROP FUNCTION IF EXISTS organization_id_sync();');
    if (left.view) statements.push('DROP VIEW project_groups;');
    for (const table of left.carriers) {
      statements.push(`ALTER TABLE ${table} DROP COLUMN project_group_id;`);
    }
    context.say('dropping the project_groups view and project_group_id');
    await context.run({ sql: statements.join('\n') });
  },
});
