import { defineMigration } from '@ttoss/postgresdb';

export const approvalItemResolverKindsDropped = defineMigration({
  name: '2026-12-10-approval-item-resolver-kinds-dropped',
  description:
    'Drops approval_items.resolver_kinds; nothing reads or writes it.',
  isApplied: async (context) => {
    return !(
      (await context.tableExists({ table: 'approval_items' })) &&
      (await context.columnExists({
        table: 'approval_items',
        column: 'resolver_kinds',
      }))
    );
  },
  up: async (context) => {
    context.say('dropping approval_items.resolver_kinds');
    await context.run({
      sql: 'ALTER TABLE approval_items DROP COLUMN IF EXISTS resolver_kinds',
    });
  },
});
