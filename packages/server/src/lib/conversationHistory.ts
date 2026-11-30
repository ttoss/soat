/**
 * A conversation's messages as model input: what a turn is sent, and what a
 * turn's input is rebuilt from (`generationInput.ts`).
 */
import { Op } from '@ttoss/postgresdb';

import { db } from '../db';
import { readFileBuffer } from './fileStorage';
import { readVendorOptions, replayStoredTurn } from './vendorOptions';

export type ConversationMessage = InstanceType<
  (typeof db)['ConversationMessage']
> & {
  document?: InstanceType<(typeof db)['Document']> & {
    file?: InstanceType<(typeof db)['File']>;
  };
  actor?: InstanceType<(typeof db)['Actor']> | null;
};

/**
 * A conversation's messages in `position` order, with what
 * {@link buildConversationHistory} reads off each.
 */
export const findConversationMessages = async (args: {
  conversationId: number;
  positions?: { from: number; to: number };
}): Promise<ConversationMessage[]> => {
  const messages = await db.ConversationMessage.findAll({
    where: {
      conversationId: args.conversationId,
      ...(args.positions && {
        position: { [Op.between]: [args.positions.from, args.positions.to] },
      }),
    },
    include: [
      {
        model: db.Document,
        as: 'document',
        include: [{ model: db.File, as: 'file' }],
      },
      { model: db.Actor, as: 'actor' },
    ],
    order: [['position', 'ASC']],
  });
  return messages as ConversationMessage[];
};

const readMessageContent = async (
  msg: ConversationMessage
): Promise<string> => {
  const file = msg.document?.file;
  if (!file?.storagePath) {
    return '';
  }
  const buffer = await readFileBuffer({
    storageType: file.storageType,
    storagePath: file.storagePath,
  });
  return buffer ? buffer.toString('utf-8') : '';
};

const buildMessageEntry = async (args: {
  msg: ConversationMessage;
}): Promise<{ role: string; content: unknown }> => {
  const content = await readMessageContent(args.msg);
  if (args.msg.role === 'assistant') {
    return { role: 'assistant', content };
  }
  // The speaker's name is the only thing prefixed onto a turn. A message's
  // `metadata` is a caller-owned bag the platform stores and does not read, so
  // it does not reach the model: a caller who wants the model to see a field
  // writes it into the message.
  const speakerName = args.msg.actor?.name ?? 'participant';
  const text = `[${speakerName}]: ${content}`;
  const fileIds = args.msg.fileIds ?? [];
  if (fileIds.length === 0) return { role: 'user', content: text };
  // Each file goes to the model natively; the generation resolves and gates
  // the parts as it does a caller's own (`generationInputMessages.ts`).
  return {
    role: 'user',
    content: [
      { type: 'text', text },
      ...fileIds.map((fileId) => {
        return { type: 'file', file_id: fileId };
      }),
    ],
  };
};

export const buildConversationHistory = async (args: {
  messages: Array<ConversationMessage>;
}): Promise<Array<{ role: string; content: unknown }>> => {
  const entries = await Promise.all(
    args.messages.map(async (msg) => {
      const responseMessages = msg.responseMessages;
      // Expand stored AI SDK response messages (tool calls, tool results, final
      // text) so the LLM sees the full tool-use chain on subsequent turns.
      if (Array.isArray(responseMessages) && responseMessages.length > 0) {
        return replayStoredTurn({
          messages: responseMessages,
          vendorOptions: readVendorOptions(msg.vendorOptions),
        }) as Array<{ role: string; content: unknown }>;
      }
      return [await buildMessageEntry({ msg })];
    })
  );
  return entries.flat();
};

/**
 * The participant framing a conversation turn adds to the agent's own
 * instructions, from the name of the agent version it runs. Other turns arrive
 * labelled `[<speaker>]: …` (`buildMessageEntry`), and a model left alone
 * answers in the same shape.
 */
export const conversationPersona = (
  name: string | null | undefined
): { role: 'system'; content: string } => {
  return {
    role: 'system',
    content: `You are ${
      name ?? 'Assistant'
    }. Reply as this participant only — do not speak for any other actor. Do not prefix your reply with a \`[name]:\` speaker label.`,
  };
};
