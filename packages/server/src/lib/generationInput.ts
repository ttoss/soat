/**
 * A generation's input as message-shaped content: the one reader of
 * `inputMessages`. A conversation turn stores no copy of what it read, only its
 * `conversationWindow`; its input is rebuilt from the conversation here.
 */
import createDebug from 'debug';

import { db } from '../db';
import {
  buildConversationHistory,
  conversationPersona,
} from './conversationHistory';
import {
  loadWindowMessages,
  readConversationWindow,
} from './conversationWindow';
import { isPlainObject } from './plainObject';

const log = createDebug('naturali-engine:generation-input');

export type GenerationInputSource = {
  publicId: string;
  agentId: number | null;
  agentVersion: number | null;
  agent?: { name: string | null } | null;
  contentRedactedAt: Date | null;
  inputMessages: unknown[] | null;
  conversationId: number | null;
  conversationWindow: unknown;
};

/**
 * - `not_retained`: zero retention never wrote it, or a purge cleared it.
 * - `conversation_changed`: a message the turn read was deleted, or one was
 *   inserted between those it read, so the conversation no longer holds it.
 */
export type GenerationInput =
  | { status: 'available'; messages: unknown[] }
  | { status: 'not_retained' }
  | { status: 'conversation_changed' };

/** The agent's name in the version the turn ran, which its persona named. */
const personaName = async (
  generation: GenerationInputSource
): Promise<string | null> => {
  if (generation.agentId === null) return null;
  const archived =
    generation.agentVersion === null
      ? null
      : await db.AgentVersion.findOne({
          where: {
            agentId: generation.agentId,
            version: generation.agentVersion,
          },
          attributes: ['config'],
        });
  const config = archived?.config;
  if (isPlainObject(config) && typeof config.name === 'string') {
    return config.name;
  }
  return generation.agent?.name ?? null;
};

export const readGenerationInput = async (
  generation: GenerationInputSource
): Promise<GenerationInput> => {
  log('readGenerationInput: generationId=%s', generation.publicId);
  if (generation.contentRedactedAt !== null) return { status: 'not_retained' };

  const window = readConversationWindow(generation.conversationWindow);
  if (window === null) {
    const stored = generation.inputMessages;
    return Array.isArray(stored) && stored.length > 0
      ? { status: 'available', messages: stored }
      : { status: 'not_retained' };
  }

  const messages =
    generation.conversationId === null
      ? null
      : await loadWindowMessages({
          conversationId: generation.conversationId,
          window,
        });
  if (messages === null) return { status: 'conversation_changed' };
  return {
    status: 'available',
    messages: [
      conversationPersona(await personaName(generation)),
      ...(await buildConversationHistory({ messages })),
    ],
  };
};

/** The input's messages; null when it is not available. */
export const readGenerationInputMessages = async (
  generation: GenerationInputSource
): Promise<unknown[] | null> => {
  const input = await readGenerationInput(generation);
  return input.status === 'available' ? input.messages : null;
};
