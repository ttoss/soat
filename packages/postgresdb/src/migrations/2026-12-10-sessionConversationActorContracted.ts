import { defineMigration } from '@ttoss/postgresdb';

import {
  holdsActorlessSessionConversation,
  sessionConversationActor,
} from './2026-12-10-sessionConversationActor';

/**
 * contract-of: 2026-12-10-session-conversation-actor
 *
 * Fills again the actor of each session conversation the previous release
 * created without one while the expand deployed.
 */
export const sessionConversationActorContracted = defineMigration({
  name: '2026-12-10-session-conversation-actor-contracted',
  description:
    "Sets each session conversation's actor_id to its session's actor where the previous release left it empty.",
  isApplied: async (context) => {
    return !(await holdsActorlessSessionConversation(context));
  },
  up: async (context) => {
    await sessionConversationActor.up(context);
  },
});
