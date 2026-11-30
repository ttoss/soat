import { defineMigration } from '@ttoss/postgresdb';

const TABLE = 'generations';
const COLUMN = 'conversation_window';

/**
 * The conversation messages a turn read. `sync` never alters an existing
 * table, so the column is a migration; nothing is filled, and a row without
 * one keeps its input in `input_messages`.
 */
export const generationConversationWindow = defineMigration({
  name: '2026-11-30-generation-conversation-window',
  description:
    'generations.conversation_window, the conversation messages a turn read, so its input is rebuilt rather than copied.',
  isApplied: async (context) => {
    if (!(await context.tableExists({ table: TABLE }))) return true;
    return context.columnExists({ table: TABLE, column: COLUMN });
  },
  up: async (context) => {
    context.say(`adding ${TABLE}.${COLUMN}`);
    await context.addColumnIfMissing({
      table: TABLE,
      column: COLUMN,
      type: 'json',
    });
  },
});
