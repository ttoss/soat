import createDebug from 'debug';

import type { AuthUser } from '../Context';
import { db } from '../db';
import { notFound } from '../errors';
import { createGeneration, type CreateGenerationArgs } from './agentGeneration';
import type { GenerationResult } from './agentGenerationTypes';
import type { TextDeltaSink } from './answerTextDeltas';
import {
  buildConversationHistory,
  type ConversationMessage,
  findConversationMessages,
} from './conversationHistory';
import {
  addConversationMessage,
  readMessageDocumentPath,
} from './conversationMessages';
import { windowOf } from './conversationWindow';
import { generationPrincipal } from './embeddingAdmission';
import { emitResourceEvent } from './eventBus';
import {
  readGenerationProvenance,
  storedProvenance,
  sumProvenance,
} from './generationProvenance';
import { agentReferences } from './resourceReferences';
import type { WorkAuthority } from './workAuthority';

const log = createDebug('naturali-engine:generation');

type GenerationRecorded = CreateGenerationArgs['onRecorded'];

type ConversationAndAgent = {
  conversation: InstanceType<(typeof db)['Conversation']>;
  generatingAgent: InstanceType<(typeof db)['Agent']>;
};

type GenerationContext = ConversationAndAgent & {
  messages: Array<ConversationMessage>;
  snapshotPosition: number;
};

type InternalGenerationResult =
  | {
      status: 'completed';
      generationId: string;
      traceId: string;
      output?: GenerationResult['output'];
    }
  | {
      status: 'requires_action';
      generationId: string;
      traceId: string;
      requiredAction: NonNullable<GenerationResult['requiredAction']>;
    };

const runAgentGeneration = async (args: {
  agent: InstanceType<(typeof db)['Agent']>;
  conversationId: string;
  snapshotPosition: number;
  // The messages the turn is sent, whose stamped counts it starts from.
  replayed: Array<ConversationMessage>;
  // The conversation's project, where the turn runs and is recorded.
  runProjectId: number;
  messagesForModel: Array<{ role: string; content: unknown }>;
  toolContext?: Record<string, string>;
  abortSignal?: AbortSignal;
  sessionId?: string;
  authority: WorkAuthority | null;
  authUser: AuthUser | undefined;
  initiatorGenerationId?: string | null;
  onRecorded?: GenerationRecorded;
  onTextDelta?: TextDeltaSink;
}): Promise<InternalGenerationResult> => {
  const result = await createGeneration({
    agentId: args.agent.publicId,
    runProjectId: args.runProjectId,
    messages: args.messagesForModel,
    toolContext: args.toolContext,
    abortSignal: args.abortSignal,
    sessionId: args.sessionId,
    // Persisted on the generation: a `write_memory` call mid-turn records its
    // generation, which the id walks up to its conversation, and a turn resumed
    // from a client-tool pause is stored after the snapshot it read.
    conversation: {
      id: args.conversationId,
      firstPosition: args.replayed[0]?.position ?? args.snapshotPosition,
      snapshotPosition: args.snapshotPosition,
      window: windowOf(args.replayed),
      replayed: sumProvenance(...args.replayed.map(storedProvenance)),
    },
    authority: args.authority,
    authUser: args.authUser,
    initiatorGenerationId: args.initiatorGenerationId,
    onRecorded: args.onRecorded,
    onTextDelta: args.onTextDelta,
  });

  if (result instanceof ReadableStream) {
    throw new Error('Unexpected streaming response');
  }

  if (result.status === 'requires_action') {
    return {
      status: 'requires_action',
      generationId: result.id,
      traceId: result.traceId,
      requiredAction: result.requiredAction!,
    };
  }

  return {
    status: 'completed',
    generationId: result.id,
    traceId: result.traceId,
    output: result.output,
  };
};

/**
 * Resolves the conversation and the agent that must generate in it, throwing
 * `RESOURCE_NOT_FOUND` for either. Exported because a background generation
 * has to run these same two checks *before* answering `202` — otherwise an
 * unknown agent would turn from a synchronous `404` into a failure the caller
 * could only discover by polling.
 */
export const resolveConversationAndAgent = async (args: {
  conversationId: string;
  agentId: string;
}): Promise<ConversationAndAgent> => {
  const conversation = await db.Conversation.findOne({
    where: { publicId: args.conversationId },
  });

  if (!conversation) {
    throw notFound({ noun: 'Conversation', id: args.conversationId });
  }

  const generatingAgent = await agentReferences.find({
    id: args.agentId,
    projectId: conversation.projectId,
    reach: 'shares',
  });

  if (!generatingAgent) {
    throw notFound({ noun: 'Agent', id: args.agentId });
  }

  return { conversation, generatingAgent };
};

const loadGenerationContext = async (args: {
  conversationId: string;
  agentId: string;
  /** The session's window; `null` or absent defers to the agent's. */
  maxContextMessages?: number | null;
}): Promise<GenerationContext> => {
  const { conversation, generatingAgent } = await resolveConversationAndAgent({
    conversationId: args.conversationId,
    agentId: args.agentId,
  });

  const maxContextMessages =
    args.maxContextMessages ??
    (generatingAgent as unknown as { maxContextMessages: number | null })
      .maxContextMessages;

  const allMessages = await findConversationMessages({
    conversationId: conversation.id as number,
  });

  const messages =
    maxContextMessages != null && allMessages.length > maxContextMessages
      ? allMessages.slice(-maxContextMessages)
      : allMessages;

  const snapshotPosition =
    messages.length > 0 ? messages[messages.length - 1].position : -1;

  return {
    conversation,
    generatingAgent,
    messages,
    snapshotPosition,
  };
};

export type GenerateConversationMessageResult =
  | {
      status: 'completed';
      content: string;
      message: Awaited<ReturnType<typeof addConversationMessage>>;
      generationId: string;
      traceId: string;
      model?: string;
    }
  | {
      status: 'requires_action';
      generationId: string;
      traceId: string;
      requiredAction: NonNullable<GenerationResult['requiredAction']>;
    };

/** What a completed turn's output stores on its reply beside the text. */
const replyContent = (output: GenerationResult['output']) => {
  const responseMessages = output?.responseMessages;
  return {
    responseMessages:
      responseMessages && responseMessages.length > 0
        ? responseMessages
        : undefined,
    vendorOptions: output?.vendorOptions,
    citations: output?.citations?.citations,
  };
};

/**
 * Stores a completed turn and announces it as
 * `conversation_messages.generated`. Every route that completes a conversation
 * turn — generate, and either tool-outputs route after a client-tool pause —
 * stores it here, so a turn lands and is announced the same way whichever
 * route finished it.
 *
 * The reply goes right after the last message the turn read, so a message that
 * arrived while it ran stays after the reply it did not see. Extraction is a
 * `memory_rules` subscriber on the event, so a conversation turn feeds a store
 * through the store's policy, not this agent's.
 */
const storeGeneratedTurn = async (args: {
  conversation: InstanceType<(typeof db)['Conversation']>;
  agentId: string;
  // `null` when the generation recorded no snapshot: the reply is appended.
  snapshotPosition: number | null;
  generationId: string;
  traceId: string;
  output?: GenerationResult['output'];
}): Promise<
  Extract<GenerateConversationMessageResult, { status: 'completed' }>
> => {
  const content = args.output?.content ?? '';
  const message = await addConversationMessage({
    conversationId: args.conversation.publicId,
    message: content,
    role: 'assistant',
    agentId: args.agentId,
    position:
      args.snapshotPosition === null ? undefined : args.snapshotPosition + 1,
    ...replyContent(args.output),
    provenance: await readGenerationProvenance({
      generationId: args.generationId,
      withoutReplayed: true,
    }),
    embedAs: await generationPrincipal({ generationId: args.generationId }),
  });

  if (!message) {
    throw notFound({ noun: 'Conversation', id: args.conversation.publicId });
  }

  emitResourceEvent({
    type: 'conversation_messages.generated',
    projectId: args.conversation.projectId,
    resourceType: 'conversation_message',
    resourceId: message.document_id,
    path: await readMessageDocumentPath({
      documentPublicId: message.document_id,
    }),
    data: {
      ...message,
      conversation_id: args.conversation.publicId,
      generation_id: args.generationId,
      trace_id: args.traceId,
    },
  });

  return {
    status: 'completed',
    content,
    message,
    generationId: args.generationId,
    traceId: args.traceId,
    model: args.output?.model,
  };
};

/**
 * Refuses a generation that did not run in `conversation`, so a conversation's
 * own route never resumes, or stores the reply of, a turn that answers another
 * conversation or none.
 */
export const assertGenerationAnswersConversation = async (args: {
  generationId: string;
  conversationId: number;
}): Promise<void> => {
  log(
    'assertGenerationAnswersConversation: generationId=%s conversationId=%d',
    args.generationId,
    args.conversationId
  );
  const generation = await db.Generation.findOne({
    where: {
      publicId: args.generationId,
      conversationId: args.conversationId,
    },
    attributes: ['id'],
  });
  if (generation) return;
  throw notFound({
    noun: 'Generation',
    id: args.generationId,
    code: 'GENERATION_NOT_FOUND',
  });
};

/**
 * The turn a tool-outputs submission resumed, with a completed one stored in
 * the conversation its generation answers, after the snapshot it recorded.
 * `null` when the generation answers no conversation: nothing is stored.
 */
export const storeResumedConversationTurn = async (args: {
  result: GenerationResult;
  agentId: string;
}): Promise<GenerateConversationMessageResult | null> => {
  const { result } = args;
  log(
    'storeResumedConversationTurn: generationId=%s status=%s',
    result.id,
    result.status
  );
  if (result.status === 'requires_action') {
    return {
      status: 'requires_action',
      generationId: result.id,
      traceId: result.traceId,
      requiredAction: result.requiredAction!,
    };
  }
  const generation = await db.Generation.findOne({
    where: { publicId: result.id },
    attributes: ['conversationSnapshotPosition'],
    include: [{ model: db.Conversation, as: 'conversation' }],
  });
  if (!generation?.conversation) return null;

  return storeGeneratedTurn({
    conversation: generation.conversation,
    agentId: args.agentId,
    snapshotPosition: generation.conversationSnapshotPosition,
    generationId: result.id,
    traceId: result.traceId,
    output: result.output,
  });
};

export const generateConversationMessage = async (args: {
  conversationId: string;
  agentId: string;
  model?: string;
  toolContext?: Record<string, string>;
  abortSignal?: AbortSignal;
  // End-user attribution supplied by the session layer, which is the only
  // caller that knows the session behind the turn (the actor is derived from
  // it). Plain conversation generations leave it unset.
  sessionId?: string;
  // The authority the turn's calls run under: the driving request's, or the
  // one a request-less continuation stores.
  authority: WorkAuthority | null;
  // The caller recorded as the generation's `acted_as`; required so every
  // entry point states it (`undefined` when no request drove the turn).
  authUser: AuthUser | undefined;
  // The generation this turn continues, when a resumption drove it (an
  // approval's continuation). Declares the chain so it is bounded and linked;
  // a person's own message leaves it unset.
  initiatorGenerationId?: string | null;
  maxContextMessages?: number | null;
  // Called once the turn's generation record exists, before the provider is.
  onRecorded?: GenerationRecorded;
  // Called with each delta of the answer's text, for a caller streaming it.
  onTextDelta?: TextDeltaSink;
}): Promise<GenerateConversationMessageResult> => {
  const ctx = await loadGenerationContext({
    conversationId: args.conversationId,
    agentId: args.agentId,
    maxContextMessages: args.maxContextMessages,
  });

  const { conversation, generatingAgent, messages, snapshotPosition } = ctx;

  const messagesForModel = await buildConversationHistory({ messages });

  const genResult = await runAgentGeneration({
    agent: generatingAgent,
    conversationId: args.conversationId,
    snapshotPosition,
    replayed: messages,
    runProjectId: conversation.projectId,
    messagesForModel,
    toolContext: args.toolContext,
    abortSignal: args.abortSignal,
    sessionId: args.sessionId,
    authority: args.authority,
    authUser: args.authUser,
    initiatorGenerationId: args.initiatorGenerationId,
    onRecorded: args.onRecorded,
    onTextDelta: args.onTextDelta,
  });

  if (genResult.status !== 'completed') {
    return genResult;
  }

  return storeGeneratedTurn({
    conversation,
    agentId: args.agentId,
    snapshotPosition,
    generationId: genResult.generationId,
    traceId: genResult.traceId,
    output: genResult.output,
  });
};
