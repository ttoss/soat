import { defineMigration } from '@ttoss/postgresdb';

/**
 * `generations.system_messages`, the system messages the model received.
 * Rows recorded before it read as null.
 */
export const generationSystemMessages = defineMigration({
  name: '2026-11-30-generation-system-messages',
  description:
    'generations.system_messages, the system messages the model received.',
  isApplied: async (context) => {
    if (!(await context.tableExists({ table: 'generations' }))) return true;
    return context.columnExists({
      table: 'generations',
      column: 'system_messages',
    });
  },
  up: async (context) => {
    context.say('adding generations.system_messages');
    await context.run({
      sql: 'ALTER TABLE generations ADD COLUMN IF NOT EXISTS system_messages json;',
    });
  },
});
