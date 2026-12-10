import { defineMigration, type MigrationContext } from '@ttoss/postgresdb';

const FILL = `UPDATE conversations SET actor_id = sessions.actor_id
  FROM sessions
 WHERE sessions.conversation_id = conversations.id
   AND sessions.actor_id IS NOT NULL
   AND conversations.actor_id IS NULL`;

const columnsExist = async (context: MigrationContext) => {
  for (const [table, column] of [
    ['sessions', 'actor_id'],
    ['sessions', 'conversation_id'],
    ['conversations', 'actor_id'],
  ]) {
    if (!(await context.tableExists({ table }))) return false;
    if (!(await context.columnExists({ table, column }))) return false;
  }
  return true;
};

/** Whether a conversation lacks the actor of the session holding it. */
export const holdsActorlessSessionConversation = async (
  context: MigrationContext
) => {
  if (!(await columnsExist(context))) return false;
  const rows = await context.select({
    sql: `SELECT 1 FROM conversations
            JOIN sessions ON sessions.conversation_id = conversations.id
           WHERE sessions.actor_id IS NOT NULL
             AND conversations.actor_id IS NULL
           LIMIT 1`,
  });
  return rows.length > 0;
};

/**
 * Expand: a session's conversation carries the session's actor. Fills the
 * actor of each conversation a session with an actor holds and that has none.
 * The previous release keeps creating such conversations while this one
 * deploys, so the contract fills them again.
 */
export const sessionConversationActor = defineMigration({
  name: '2026-12-10-session-conversation-actor',
  description:
    "Sets each session conversation's actor_id to its session's actor where the conversation has none.",
  isApplied: async (context) => {
    return !(await holdsActorlessSessionConversation(context));
  },
  up: async (context) => {
    if (!(await columnsExist(context))) return;
    context.say("filling each session conversation's actor_id");
    await context.run({ sql: `${FILL};` });
  },
});
