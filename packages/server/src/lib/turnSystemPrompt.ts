/**
 * A turn's system prompt, kept as what only the turn knows. The agent's
 * instructions render again from its archived version and the turn's clock, a
 * conversation's persona is in `inputMessages`, and the rest — what the turn
 * added — is its `system.json` (`traceStepStore.ts`).
 */
import createDebug from 'debug';

import { db } from '../db';
import { buildAllMessages } from './agentGenerationHelpers';
import type { TypedAgent } from './agentGenerationTypes';
import { withUnavailableToolsNote } from './agentToolUnavailable';
import { withCitationInstruction } from './citations';
import {
  type GenerationClock,
  resolveInstructionTokens,
} from './instructionTemplates';
import { collectSystemInstructions } from './modelMessages';
import { isPlainObject } from './plainObject';
import { withPromptCacheBreakpoint } from './promptCaching';
import { readTurnSystem, writeTurnSystem } from './traceStepStore';

const log = createDebug('soat:turn-system-prompt');

export type TurnSystemAdditions = {
  /** Appended verbatim to the rendered instructions. */
  appended: string | null;
  /** Messages the turn inserted, each at its index in the sent prompt. */
  inserted: Array<{ index: number; content: string }>;
};

export type SystemMessage = { role: 'system'; content: string };

const systemContents = (messages: readonly unknown[]): string[] => {
  const instructions = collectSystemInstructions(messages);
  if (instructions === undefined) return [];
  if (typeof instructions === 'string') return [instructions];
  return instructions.map((message) => {
    return message.content;
  });
};

/**
 * What `sent` holds beyond `instructions` and `input`'s own system messages.
 * `sent` starts with the instructions (`buildAllMessages`).
 */
export const turnSystemAdditions = (args: {
  instructions: string | null;
  sent: readonly unknown[];
  input: readonly unknown[];
}): TurnSystemAdditions => {
  const sent = systemContents(args.sent);
  const personas = systemContents(args.input);
  const additions: TurnSystemAdditions = { appended: null, inserted: [] };
  let index = 0;
  if (args.instructions && sent[0]?.startsWith(args.instructions)) {
    const rest = sent[0].slice(args.instructions.length);
    additions.appended = rest || null;
    index = 1;
  }
  let persona = 0;
  for (; index < sent.length; index += 1) {
    if (sent[index] === personas[persona]) {
      persona += 1;
    } else {
      additions.inserted.push({ index, content: sent[index] });
    }
  }
  return additions;
};

/**
 * The agent's rendered instructions, how to cite and the unavailable-tools
 * note ahead of `messages`, and what that prompt adds to the instructions and
 * the input's own system messages.
 */
export const composeTurnMessages = (args: {
  typedAgent: TypedAgent;
  clock: GenerationClock;
  citesSources: boolean;
  unavailableToolNames: string[];
  resolvedMessages: Array<{ role: string; content: unknown }>;
  messages: Array<{ role: string; content: unknown }>;
}) => {
  const instructions = resolveInstructionTokens({
    instructions: args.typedAgent.instructions,
    clock: args.clock,
  });
  const allMessages = withPromptCacheBreakpoint({
    promptCaching: args.typedAgent.promptCaching,
    // The note goes in before the breakpoint is placed: the mark belongs at the
    // end of the system block, and the note is part of it.
    messages: withUnavailableToolsNote({
      messages: buildAllMessages(
        withCitationInstruction({
          instructions,
          citesSources: args.citesSources,
        }),
        args.messages
      ),
      unavailableToolNames: args.unavailableToolNames,
    }),
  });
  return {
    allMessages,
    systemAdditions: turnSystemAdditions({
      instructions,
      sent: allMessages,
      input: args.resolvedMessages,
    }),
  };
};

/** The system messages a turn sent, in order. */
export const composeSystemPrompt = (args: {
  instructions: string | null;
  additions: TurnSystemAdditions | null;
  input: readonly unknown[];
}): SystemMessage[] => {
  const contents = systemContents(args.input);
  if (args.instructions) {
    contents.unshift(args.instructions + (args.additions?.appended ?? ''));
  }
  const inserted = [...(args.additions?.inserted ?? [])].sort((a, b) => {
    return a.index - b.index;
  });
  for (const { index, content } of inserted) {
    contents.splice(index, 0, content);
  }
  return contents.map((content) => {
    return { role: 'system', content };
  });
};

/** Narrows a stored `system.json`; null for anything else. */
const readTurnSystemAdditions = (
  value: unknown
): TurnSystemAdditions | null => {
  if (!isPlainObject(value) || !Array.isArray(value.inserted)) return null;
  const { appended } = value;
  if (appended !== null && typeof appended !== 'string') return null;
  const inserted = value.inserted.flatMap((entry: unknown) => {
    if (!isPlainObject(entry)) return [];
    const { index, content } = entry;
    if (typeof index !== 'number' || typeof content !== 'string') return [];
    return [{ index, content }];
  });
  return { appended, inserted };
};

/** Whether there is anything to store. */
const hasTurnSystemAdditions = (
  additions: TurnSystemAdditions | null
): additions is TurnSystemAdditions => {
  return (
    additions !== null &&
    (additions.appended !== null || additions.inserted.length > 0)
  );
};

/** Stores the turn's additions, when it made any, as its `system.json`. */
export const recordTurnSystem = async (args: {
  publicId: string;
  projectId: number;
  traceId: string;
  agentId: string;
  systemAdditions: TurnSystemAdditions | null;
}): Promise<void> => {
  if (!hasTurnSystemAdditions(args.systemAdditions)) return;
  log('recordTurnSystem: %s', args.publicId);
  const project = await db.Project.findByPk(args.projectId, {
    attributes: ['publicId'],
  });
  if (!project) return;
  await writeTurnSystem({
    target: {
      traceId: args.traceId,
      generationId: args.publicId,
      projectId: args.projectId,
      projectPublicId: project.publicId,
      agentId: args.agentId,
    },
    additions: args.systemAdditions,
  });
};

/** What the turn added; null when it stored nothing readable. */
export const loadTurnSystem = async (args: {
  projectId: number;
  traceId: string;
  generationId: string;
}): Promise<TurnSystemAdditions | null> => {
  return readTurnSystemAdditions(await readTurnSystem(args));
};
