/**
 * The conversation messages a turn read, by id: stored on its generation
 * instead of a copy of them, so storage grows with the conversation, not its
 * square.
 */
import createDebug from 'debug';

import { db } from '../db';
import {
  type ConversationMessage,
  findConversationMessages,
} from './conversationHistory';
import { isPlainObject } from './plainObject';

const log = createDebug('naturali-engine:conversation-window');

/** `count` 0 reads nothing, and names no message. */
export type ConversationWindow = {
  firstMessageId: number | null;
  lastMessageId: number | null;
  count: number;
};

export const windowOf = (
  messages: ReadonlyArray<{ id?: unknown }>
): ConversationWindow => {
  const idOf = (message: { id?: unknown } | undefined): number | null => {
    return typeof message?.id === 'number' ? message.id : null;
  };
  return {
    firstMessageId: idOf(messages[0]),
    lastMessageId: idOf(messages[messages.length - 1]),
    count: messages.length,
  };
};

/** Narrows a stored `conversationWindow`; null for anything else. */
export const readConversationWindow = (
  value: unknown
): ConversationWindow | null => {
  if (!isPlainObject(value)) return null;
  const { firstMessageId, lastMessageId, count } = value;
  const isId = (id: unknown): id is number | null => {
    return id === null || typeof id === 'number';
  };
  if (typeof count !== 'number' || !isId(firstMessageId)) return null;
  if (!isId(lastMessageId)) return null;
  return { firstMessageId, lastMessageId, count };
};

/**
 * The messages `window` names, as `conversationId` holds them now. Null when
 * the window no longer matches: a message it names is gone, or the messages
 * between its ends are not the `count` it read.
 */
export const loadWindowMessages = async (args: {
  conversationId: number;
  window: ConversationWindow;
}): Promise<ConversationMessage[] | null> => {
  const { window } = args;
  if (window.count === 0) return [];
  if (window.firstMessageId === null || window.lastMessageId === null) {
    return null;
  }
  const ends = await db.ConversationMessage.findAll({
    where: {
      conversationId: args.conversationId,
      id: [window.firstMessageId, window.lastMessageId],
    },
    attributes: ['id', 'position'],
  });
  const first = ends.find((end) => {
    return end.id === window.firstMessageId;
  });
  const last = ends.find((end) => {
    return end.id === window.lastMessageId;
  });
  if (!first || !last) {
    log('loadWindowMessages: an end of the window is gone');
    return null;
  }
  const messages = await findConversationMessages({
    conversationId: args.conversationId,
    positions: { from: first.position, to: last.position },
  });
  if (messages.length !== window.count) {
    log(
      'loadWindowMessages: read %d messages, holds %d',
      window.count,
      messages.length
    );
    return null;
  }
  return messages;
};
