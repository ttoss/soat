import { defineMigration, type MigrationContext } from '@ttoss/postgresdb';

import { OLD_AUDIT_NAME, rewriteAuditRows } from './srnRewriteAudit';
import {
  OLD_NAME_IN_JSON,
  OLD_TYPE_IN_JSON,
  type RowScope,
} from './srnRewriteOldForm';
import {
  AUTHORITY_TABLES,
  storeUpdates,
  updateStatements,
} from './srnRewriteRows';

/**
 * Every stored SRN in the hierarchical grammar: policy documents and
 * `iam:ResourceType` values, the documents work authority snapshots carry,
 * formation templates, records and applied properties, `event_resources`,
 * price rows, share types and audit names. No dual read: what the previous
 * release writes while this deploys, `2026-12-09-hierarchical-srns-contracted`
 * rewrites.
 */

/** Each probe finds a row still in the colon form, or holding a renamed type. */
const PROBES: Array<{ table: string; column: string; where: string }> = [
  {
    table: 'policies',
    column: 'document',
    where: `document::text ~ ${OLD_NAME_IN_JSON} OR document::text ~ ${OLD_TYPE_IN_JSON}`,
  },
  ...AUTHORITY_TABLES.map((table) => {
    return {
      table,
      column: 'authority',
      where: `authority::text ~ ${OLD_NAME_IN_JSON}`,
    };
  }),
  {
    table: 'triggers',
    column: 'event_resources',
    where: `event_resources::text ~ ${OLD_NAME_IN_JSON}`,
  },
  {
    table: 'webhooks',
    column: 'event_resources',
    where: `event_resources::text ~ ${OLD_NAME_IN_JSON}`,
  },
  {
    table: 'formations',
    column: 'template',
    where: `template::text ~ ${OLD_NAME_IN_JSON} OR template::text LIKE '%"project_price"%'`,
  },
  {
    table: 'formation_resources',
    column: 'resource_type',
    where: `resource_type = 'project_price' OR last_applied_properties::text ~ ${OLD_NAME_IN_JSON}`,
  },
  {
    table: 'formation_operations',
    column: 'events',
    where: `events::text LIKE '%"project_price"%' OR plan::text LIKE '%"project_price"%'`,
  },
  {
    table: 'price_books',
    column: 'resource',
    where: `resource ~ '^srn:[^:/]+:'`,
  },
  {
    table: 'shares',
    column: 'resource_type',
    where: `resource_type = 'aiProvider'`,
  },
  {
    table: 'audit_entries',
    column: 'resource_srn',
    where: `resource_srn ~ ${OLD_AUDIT_NAME}`,
  },
];

const BATCH = 200;

export const holdsOldSrnForm = async (
  context: MigrationContext
): Promise<boolean> => {
  for (const probe of PROBES) {
    if (!(await context.tableExists({ table: probe.table }))) continue;
    if (
      !(await context.columnExists({
        table: probe.table,
        column: probe.column,
      }))
    )
      continue;
    const rows = await context.select({
      sql: `SELECT 1 FROM ${probe.table} WHERE ${probe.where} LIMIT 1`,
    });
    if (rows.length > 0) return true;
  }
  return false;
};

/** Every store's colon-form names rewritten; a rerun finds only what is left. */
export const rewriteStoredSrns = async (args: {
  context: MigrationContext;
  rows: RowScope;
}): Promise<void> => {
  const { context } = args;
  context.say('rewriting stored SRNs');
  // Read and rewrite every store first: a pattern nothing maps fails here, before any write.
  const updates = await storeUpdates({ context, rows: args.rows });
  for (const update of updates) {
    for (const line of update.reports) context.say(line);
  }
  for (let start = 0; start < updates.length; start += BATCH) {
    const statements = updates
      .slice(start, start + BATCH)
      .flatMap(updateStatements);
    await context.run({ sql: statements.join('\n') });
  }
  if (await context.tableExists({ table: 'shares' })) {
    await context.run({
      sql: `UPDATE shares SET resource_type = 'ai_provider' WHERE resource_type = 'aiProvider';`,
    });
  }
  await rewriteAuditRows(context);
};

export const hierarchicalSrns = defineMigration({
  name: '2026-12-02-hierarchical-srns',
  description:
    'Stored SRNs in the hierarchical grammar: policies, work authority, formations, event_resources, price rows, shares and audit rows; audit_entries.resource_path_srn.',
  isApplied: async (context) => {
    if (
      (await context.tableExists({ table: 'audit_entries' })) &&
      !(await context.columnExists({
        table: 'audit_entries',
        column: 'resource_path_srn',
      }))
    ) {
      return false;
    }
    return !(await holdsOldSrnForm(context));
  },
  up: async (context) => {
    await rewriteStoredSrns({ context, rows: 'all' });
  },
});
