import type { AuthUser } from '../Context';
import { db } from '../db';
import { DomainError, notFound } from '../errors';
import {
  type CreateGenerationArgs,
  submitToolOutputs,
} from './agentGeneration';
import {
  assertGenerationAnswersConversation,
  generateConversationMessage,
  storeResumedConversationTurn,
} from './conversationGeneration';
import { mapGeneratedTurn } from './generatedTurn';
import { sessionIncludes } from './sessionAccessor';
import { triggerOrScheduleGeneration } from './sessionDelayHelpers';
import { emitGenerationStarted } from './sessionGenerationHelpers';
import {
  addResolvedSessionUserMessage,
  assertSessionMessageInput,
} from './sessionMessageHelpers';
import { stableDigest } from './stableDigest';
import type { WorkAuthority } from './workAuthority';

const GENERATING_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes

// ── In-memory abort controller map ───────────────────────────────────────
// Key: `${agentId}#${sessionId}` — one controller per session.
// Used to cancel in-flight LLM calls when a new generation request arrives.
const sessionAbortControllers = new Map<string, AbortController>();

/**
 * Abort and remove the controller for the given session key, if one exists.
 * Safe to call when no controller is registered.
 */
export const abortSessionGeneration = (sessionKey: string) => {
  const existing = sessionAbortControllers.get(sessionKey);
  if (existing) {
    existing.abort();
    sessionAbortControllers.delete(sessionKey);
  }
};

/**
 * Internal helper that returns the raw Session model instance.
 */
export const findSessionRecord = async (args: {
  agentId: number;
  sessionId: string;
}): Promise<InstanceType<(typeof db)['Session']> | null> => {
  return db.Session.findOne({
    where: { publicId: args.sessionId, agentId: args.agentId },
    include: sessionIncludes(),
  });
};

/**
 * Abort any in-flight generation and check the DB-based concurrency guard.
 * Returns `'already_generating'` if the caller should bail out, `null` otherwise.
 */
const checkConcurrency = (args: {
  sessionKey: string;
  session: InstanceType<(typeof db)['Session']>;
}): 'already_generating' | null => {
  const hadExistingController = sessionAbortControllers.has(args.sessionKey);
  abortSessionGeneration(args.sessionKey);
  if (hadExistingController) {
    return null;
  }
  if (args.session.generatingAt) {
    const elapsed = Date.now() - new Date(args.session.generatingAt).getTime();
    if (elapsed < GENERATING_TIMEOUT_MS) {
      return 'already_generating';
    }
  }
  return null;
};

/**
 * The session's answer for a settled turn. The turn's `generations.*` event is
 * emitted by the generation itself, whichever transport ran it.
 */
const buildGenerationResult = (
  result: Awaited<ReturnType<typeof generateConversationMessage>>
) => {
  return mapGeneratedTurn(result);
};

const checkSessionExpiry = async (
  session: InstanceType<(typeof db)['Session']>
) => {
  const ttl = session.inactivityTtlSeconds;
  if (!ttl) {
    return;
  }
  const lastActivity = session.lastActivityAt ?? session.createdAt;
  const elapsed = Date.now() - new Date(lastActivity).getTime();
  if (elapsed > ttl * 1000) {
    if (session.status !== 'expired') {
      // An expired session can never dispatch another tool call, so keeping
      // the bag would only park a credential at rest.
      await session.update({ status: 'expired', toolContext: null });
    }
    throw new DomainError(
      'SESSION_EXPIRED',
      'The session has expired due to inactivity.'
    );
  }
};

/**
 * The agent a session runs. A grantee's session on a shared agent outlives the
 * agent when its owner deletes it; such a session can be read but not run.
 */
const requireSessionAgent = (
  session: InstanceType<(typeof db)['Session']>
): InstanceType<(typeof db)['Agent']> => {
  if (!session.agent) {
    throw new DomainError(
      'AGENT_NOT_FOUND',
      `Session '${session.publicId}' names agent '${session.agentPublicId}', which no longer exists.`
    );
  }
  return session.agent;
};

export const generateSessionResponse = async (args: {
  agentId: number;
  sessionId: string;
  model?: string;
  toolContext?: Record<string, string>;
  // The authority the turn's calls run under: the driving request's, or the
  // one a request-less continuation stores. Required so every caller states it.
  authority: WorkAuthority | null;
  // The caller, when a request drove the turn; `undefined` for a continuation.
  authUser: AuthUser | undefined;
  // The generation this turn continues, when a resumption drove it (an
  // approval's continuation). Declares the chain so it is bounded and linked;
  // a person's own message leaves it unset.
  initiatorGenerationId?: string | null;
  // Called once the turn's generation record exists, before the provider is.
  onRecorded?: CreateGenerationArgs['onRecorded'];
  // Called with each delta of the answer's text, for a caller streaming it.
  onTextDelta?: CreateGenerationArgs['onTextDelta'];
}) => {
  const session = await findSessionRecord({
    agentId: args.agentId,
    sessionId: args.sessionId,
  });

  if (!session) {
    throw notFound({ noun: 'Session', id: args.sessionId });
  }

  if (session.status === 'closed') {
    throw new DomainError(
      'SESSION_CLOSED',
      'The session is closed. Open a new session to continue.'
    );
  }

  await checkSessionExpiry(session);

  const sessionKey = `${args.agentId}#${args.sessionId}`;
  const concurrencyResult = checkConcurrency({ sessionKey, session });
  if (concurrencyResult) {
    throw new DomainError(
      'GENERATION_ALREADY_IN_PROGRESS',
      'Generation already in progress'
    );
  }

  const conversation = session.conversation as InstanceType<
    (typeof db)['Conversation']
  >;
  const agent = requireSessionAgent(session);
  // Both layers are caller-owned and a request value wins. The server-derived
  // identity keys are deliberately not pinned here — they are stamped at the
  // generation chokepoint, which covers every entry point uniformly;
  // the per-path pin that lived here left the sibling paths open.
  const mergedToolContext = {
    ...(session.toolContext ?? {}),
    ...(args.toolContext ?? {}),
  };

  const controller = new AbortController();
  sessionAbortControllers.set(sessionKey, controller);
  await session.update({ generatingAt: new Date() });
  emitGenerationStarted(session);

  let result: Awaited<ReturnType<typeof generateConversationMessage>>;

  try {
    result = await generateConversationMessage({
      conversationId: conversation.publicId,
      agentId: agent.publicId,
      model: args.model,
      toolContext: mergedToolContext,
      abortSignal: controller.signal,
      // The actor is derived from the session record, never read off
      // `mergedToolContext` — that bag is caller-overridable, so trusting it
      // would let a caller bill another actor.
      sessionId: session.publicId,
      authority: args.authority,
      authUser: args.authUser,
      initiatorGenerationId: args.initiatorGenerationId,
      maxContextMessages: session.maxContextMessages,
      onRecorded: args.onRecorded,
      onTextDelta: args.onTextDelta,
    });
  } finally {
    if (!controller.signal.aborted) {
      await session.update({ generatingAt: null });
    }
    if (sessionAbortControllers.get(sessionKey) === controller) {
      sessionAbortControllers.delete(sessionKey);
    }
  }

  return buildGenerationResult(result);
};

const findSessionAcceptingMessages = async (args: {
  agentId: number;
  sessionId: string;
}) => {
  const session = await findSessionRecord(args);

  if (!session) {
    throw notFound({ noun: 'Session', id: args.sessionId });
  }

  if (session.status === 'closed') {
    throw new DomainError(
      'SESSION_CLOSED',
      'The session is closed. Open a new session to continue.'
    );
  }

  if (session.status === 'expired') {
    throw new DomainError(
      'SESSION_EXPIRED',
      'The session has expired due to inactivity. Open a new session to continue.'
    );
  }

  return session;
};

export const addSessionMessage = async (args: {
  agentId: number;
  sessionId: string;
  message?: string;
  documentId?: string;
  fileIds?: string[];
  toolContext?: Record<string, string>;
  authUser: AuthUser | undefined;
  idempotencyKey?: string;
  // Forwarded to the auto-generation this message may trigger; see
  // `generateSessionResponse`.
  authority: WorkAuthority | null;
  // The generation this turn continues, when a resumption drove it (an
  // approval's continuation). Declares the chain so it is bounded and linked;
  // a person's own message leaves it unset.
  initiatorGenerationId?: string | null;
}) => {
  const session = await findSessionAcceptingMessages({
    agentId: args.agentId,
    sessionId: args.sessionId,
  });

  const conversation = session.conversation as InstanceType<
    (typeof db)['Conversation']
  >;
  const actor = (
    session as unknown as {
      actor?: InstanceType<(typeof db)['Actor']> | null;
    }
  ).actor;

  assertSessionMessageInput({
    message: args.message,
    documentId: args.documentId,
    fileIds: args.fileIds,
  });

  const { resolvedContent, userMsg } = await addResolvedSessionUserMessage({
    conversationId: conversation.publicId,
    projectId: conversation.projectId,
    actorId: actor?.publicId ?? null,
    message: args.message,
    documentId: args.documentId,
    fileIds: args.fileIds,
    authUser: args.authUser,
    idempotencyKey: args.idempotencyKey,
    // The request a key names: what the message says and what its tools see.
    idempotencyDigest: args.idempotencyKey
      ? stableDigest({
          message: args.message,
          documentId: args.documentId,
          fileIds: args.fileIds,
          toolContext: args.toolContext,
        })
      : undefined,
  });

  const savedContent = userMsg.content ?? resolvedContent.content;
  const savedDocumentId = userMsg.document_id ?? resolvedContent.documentId;

  if ((userMsg as { idempotent?: boolean }).idempotent) {
    return {
      role: 'user' as const,
      content: savedContent,
      document_id: savedDocumentId,
      idempotent: true as const,
    };
  }

  await session.update({ lastActivityAt: new Date() });

  return triggerOrScheduleGeneration({
    session,
    agentId: args.agentId,
    sessionId: args.sessionId,
    savedContent,
    savedDocumentId,
    toolContext: args.toolContext,
    authority: args.authority,
    authUser: args.authUser,
    generateFn: generateSessionResponse,
    initiatorGenerationId: args.initiatorGenerationId,
  });
};

export const sendSessionMessage = async (args: {
  agentId: number;
  sessionId: string;
  message: string;
  model?: string;
  toolContext?: Record<string, string>;
  authUser: AuthUser | undefined;
  // See `generateSessionResponse`. Threaded through both the auto-generation
  // `addSessionMessage` may trigger and the explicit turn below, so the
  // credential reaches whichever of the two actually runs.
  authority: WorkAuthority | null;
  // The generation this turn continues, when a resumption drove it (an
  // approval's continuation). Declares the chain so it is bounded and linked;
  // a person's own message leaves it unset.
  initiatorGenerationId?: string | null;
}) => {
  await addSessionMessage({
    agentId: args.agentId,
    sessionId: args.sessionId,
    message: args.message,
    toolContext: args.toolContext,
    authUser: args.authUser,
    authority: args.authority,
    initiatorGenerationId: args.initiatorGenerationId,
  });

  return generateSessionResponse({
    agentId: args.agentId,
    sessionId: args.sessionId,
    model: args.model,
    toolContext: args.toolContext,
    authority: args.authority,
    authUser: args.authUser,
    initiatorGenerationId: args.initiatorGenerationId,
  });
};

const fetchSessionAndConversation = async (args: {
  agentId: number;
  sessionId: string;
}) => {
  const session = await findSessionRecord({
    agentId: args.agentId,
    sessionId: args.sessionId,
  });

  if (!session) {
    throw notFound({ noun: 'Session', id: args.sessionId });
  }

  const conversation = session.conversation as InstanceType<
    (typeof db)['Conversation']
  >;
  const agent = requireSessionAgent(session);

  return { session, conversation, agent };
};

export const submitSessionToolOutputs = async (args: {
  agentId: number;
  agentPublicId: string;
  sessionId: string;
  generationId: string;
  toolOutputs: Array<{ toolCallId: string; output: unknown }>;
  // See `generateSessionResponse`.
  authority: WorkAuthority | null;
  // Who the resumed segment's tool calls are recorded as acting as.
  authUser: AuthUser | undefined;
}) => {
  const { conversation } = await fetchSessionAndConversation({
    agentId: args.agentId,
    sessionId: args.sessionId,
  });

  // Before any output is submitted, so a refused generation stays paused.
  await assertGenerationAnswersConversation({
    generationId: args.generationId,
    conversationId: conversation.id,
  });

  const result = await submitToolOutputs({
    agentId: args.agentPublicId,
    generationId: args.generationId,
    toolOutputs: args.toolOutputs,
    authority: args.authority,
  });

  const turn = await storeResumedConversationTurn({
    result,
    agentId: args.agentPublicId,
  });
  if (!turn) {
    throw notFound({
      noun: 'Conversation',
      id: conversation.publicId as string,
    });
  }
  return mapGeneratedTurn(turn);
};

export { getSessionTags, updateSessionTags } from './sessionTags';
