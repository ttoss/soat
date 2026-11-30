import { generatePublicId, PUBLIC_ID_PREFIXES } from '@soat/postgresdb';
import type { LanguageModel, Tool } from 'ai';
import createDebug from 'debug';
import type { AuthUser } from 'src/Context';

import { DomainError, notFound } from '../errors';
import { type AgentAuthority, resolveAgentAuthority } from './agentAuthority';
import { buildAllMessages } from './agentGenerationHelpers';
import { resolveAgentForGeneration } from './agentGenerationRecovery';
import { ownerProjectId, type TypedAgent } from './agentGenerationTypes';
import { buildKnowledgeMessages } from './agentKnowledge';
import { readKnowledgeConfig } from './agentKnowledgeConfig';
import { resolveKnowledgePolicy } from './agentKnowledgeScopes';
import { resolveAgentModel } from './agentModelResolution';
import { assertSurfaceOffersNamedTools } from './agentNamedTools';
import {
  resolveServedAgentVersion,
  withOutputSchema,
} from './agentServedVersion';
import { normalizeToolChoice, type TurnToolChoice } from './agentStepRules';
import { readAgentToolBindings, splitToolBindings } from './agentToolBindings';
import { resolveAgentToolSurface } from './agentToolSurface';
import { withUnavailableToolsNote } from './agentToolUnavailable';
import {
  type AttachedSource,
  labelAttachedFiles,
} from './attachedFileCitations';
import { resolveCitationsEnabled, withCitationInstruction } from './citations';
import {
  type GenerationConversation,
  resolveServerToolContextIdentity,
} from './generationAttribution';
import {
  type GenerationInputMessage,
  resolveGenerationInputMessages,
} from './generationInputMessages';
import {
  countOf,
  createGenerationProvenance,
  type GenerationProvenance,
  NO_PROVENANCE,
  readGenerationProvenance,
  trackGenerationProvenance,
} from './generationProvenance';
import { readInputModalities } from './inputModalities';
import { assertModelAcceptsInput } from './inputModalityGate';
import {
  type GenerationClock,
  resolveGenerationClock,
  resolveInstructionTokens,
} from './instructionTemplates';
import type { KnowledgeRetrieval } from './knowledgeRetrievalRecord';
import { type SentSystemMessage, sentSystemMessages } from './modelMessages';
import { withPromptCacheBreakpoint } from './promptCaching';
import { type ReplayedWindow, replayedWindowOf } from './replayRefusal';
import { pinServerIdentityToolContext } from './toolContext';
import type { ToolSurface } from './toolSurfaceMeasure';
import { measureToolSurface } from './toolSurfaceMeasure';
import { callerNamedAuthority, turnAuthority } from './turnAuthority';
import type { WorkAuthority } from './workAuthority';

const log = createDebug('soat:generation');

export type GenerationContext = {
  typedAgent: TypedAgent;
  model: LanguageModel;
  resolvedTools: Record<string, Tool>;
  /** The agent's `policy_ids` for this turn, and what they are. */
  agentAuthority: AgentAuthority;
  /** The credential {@link GenerationContext.resolvedTools} call with. */
  toolsAuthority: WorkAuthority | null;
  /**
   * What {@link GenerationContext.resolvedTools} costs to send, measured before
   * the provider sees it. Stamped on the generation record; a resumed turn
   * re-resolves the same surface and does not rewrite the figure.
   */
  toolSurface: ToolSurface;
  allMessages: Array<{ role: string; content: unknown }>;
  /**
   * What `knowledge_config` retrieval injected into
   * {@link GenerationContext.allMessages}. Stamped on the generation record.
   */
  retrieval: KnowledgeRetrieval;
  /**
   * Whether the turn labelled its injected knowledge for citation and verifies
   * the citations its answer makes (`citations.ts`).
   */
  citesSources: boolean;
  /** The attached-file pages the turn labelled for citation. */
  attachedSources: AttachedSource[];
  /**
   * The caller's messages after content resolution, without the agent's
   * instructions or its knowledge injections — the replayable half of
   * {@link GenerationContext.allMessages}.
   *
   * This is what gets persisted on the generation, so a promoted dataset item
   * replays the turn's real input against whichever agent it is later run on,
   * and picks up that agent's own instructions and knowledge rather than a copy
   * of the original's.
   */
  inputMessages: Array<{ role: string; content: unknown }>;
  /** The system prompt {@link GenerationContext.allMessages} sends. */
  systemMessages: SentSystemMessage[] | null;
  generationId: string;
  toolContext?: Record<string, string> | null;
  remainingDepth?: number | null;
  /**
   * The agent config version this generation actually ran against — the live
   * row's version, or the version a staged rollout assigned to this request.
   * Stamped on the generation record so traces and evals can compare versions
   * after the fact.
   */
  agentVersion: number;
  /**
   * What the turn's context holds and where it came from, counted as results
   * enter it (`generationProvenance.ts`).
   */
  provenance: GenerationProvenance;
  /**
   * The tool choice this turn runs under — the agent's own, on a continuation
   * as much as on the turn that started the chain. Resolved once here so the
   * stream and non-stream paths cannot disagree about it.
   */
  toolChoice: TurnToolChoice;
  /** The conversation positions the turn replays, `null` outside a conversation. */
  replayed: ReplayedWindow | null;
  /** What the instructions' `{{generation:...}}` tokens rendered from. */
  clock: GenerationClock;
};

/**
 * A fresh generation cannot proceed without a model, so this path turns
 * {@link resolveAgentModel}'s reported failure into the `AI_PROVIDER_NOT_FOUND`
 * the API answers with. (The resumed path reports it as an unrecoverable
 * pending generation instead — the one thing the two chains never shared.)
 */
const resolveGenerationModel = async (args: {
  agentId: string;
  typedAgent: TypedAgent;
  /** The turn's input, refused here when the model declares it cannot read it. */
  messages: Array<{ role: string; content: unknown }>;
}): Promise<{ model: LanguageModel }> => {
  const resolution = await resolveAgentModel(args.typedAgent);

  /* istanbul ignore next -- see the failure docs on resolveAgentModel */
  if (resolution.failure) {
    throw new DomainError(
      'AI_PROVIDER_NOT_FOUND',
      resolution.failure === 'no_binding'
        ? `Agent '${args.agentId}' has neither an AI provider nor a model route.`
        : `AI provider for agent '${args.agentId}' could not be resolved.`
    );
  }

  assertModelAcceptsInput({
    model: resolution.model,
    required: readInputModalities(args.messages),
  });
  return { model: resolution.model };
};

const turnCites = (args: {
  typedAgent: TypedAgent;
  args: { citationConfig?: object };
}): boolean => {
  return resolveCitationsEnabled({
    stored: args.typedAgent.citationConfig,
    requested: args.args.citationConfig,
  });
};

/** The agent's instructions with their tokens resolved, then how to cite. */
const turnSystemInstructions = (args: {
  typedAgent: TypedAgent;
  clock: GenerationClock;
  citesSources: boolean;
}): string | null => {
  return withCitationInstruction({
    instructions: resolveInstructionTokens({
      instructions: args.typedAgent.instructions,
      clock: args.clock,
    }),
    citesSources: args.citesSources,
  });
};

const assembleContextMessages = async (args: {
  agentId: string;
  generationId: string;
  typedAgent: TypedAgent;
  resolvedMessages: Array<{ role: string; content: unknown }>;
  knowledgeConfig?: object;
  citesSources: boolean;
  authority: WorkAuthority | null;
  agentAuthority: AgentAuthority;
  unavailableToolNames: string[];
  /** The turn's end user, from the identity-pinned `tool_context`. */
  actorId?: string;
  clock: GenerationClock;
}): Promise<{
  allMessages: Array<{ role: string; content: unknown }>;
  retrieval: KnowledgeRetrieval;
  attachedSources: AttachedSource[];
}> => {
  const { typedAgent } = args;
  // The agent's own project (its owner's when shared), never the caller's
  // scope: a turn with no caller scope would otherwise search every project.
  const projectIds = [ownerProjectId(typedAgent)];
  const requestedConfig = readKnowledgeConfig(args.knowledgeConfig);
  const policyUnder = (authority: WorkAuthority | null) => {
    return resolveKnowledgePolicy({
      authority,
      projectIds,
      knowledgeProjectPublicId: (typedAgent.ownerProject ?? typedAgent.project)
        .publicId,
    });
  };
  const knowledge = await buildKnowledgeMessages({
    storedConfig: readKnowledgeConfig(typedAgent.knowledgeConfig),
    storedPolicy: await policyUnder(turnAuthority(args)),
    requested: requestedConfig
      ? {
          config: requestedConfig,
          policy: await policyUnder(callerNamedAuthority(args)),
        }
      : undefined,
    projectIds,
    embeddingBilling: {
      projectId: args.typedAgent.project.id,
      generationId: args.generationId,
    },
    messages: args.resolvedMessages,
    actorId: args.actorId,
    citesSources: args.citesSources,
  });

  log(
    'assembleContextMessages: agentId=%s knowledgeMessages=%d userMessages=%d',
    args.agentId,
    knowledge.messages.length,
    args.resolvedMessages.length
  );

  const attached = args.citesSources
    ? await labelAttachedFiles({
        messages: args.resolvedMessages,
        projectId: typedAgent.project.id,
      })
    : { messages: args.resolvedMessages, sources: [] };

  // The breakpoint is applied here, on the assembled history, rather than at
  // either provider call: this array is what a paused turn persists, so a
  // generation that resumes after an approval replays the same marked prefix
  // instead of re-deriving one from an agent that may since have been edited.
  const allMessages = withPromptCacheBreakpoint({
    promptCaching: args.typedAgent.promptCaching,
    // The note goes in before the breakpoint is placed: the mark belongs at the
    // end of the system block, and the note is part of it.
    messages: withUnavailableToolsNote({
      messages: buildAllMessages(turnSystemInstructions(args), [
        ...knowledge.messages,
        ...attached.messages,
      ]),
      unavailableToolNames: args.unavailableToolNames,
    }),
  });

  log('assembleContextMessages: allMessages=%o', allMessages);

  return {
    allMessages,
    retrieval: knowledge.retrieval,
    attachedSources: attached.sources,
  };
};

// The identity chokepoint: every fresh generation builds its context
// here, so pinning once makes the reserved `tool_context` keys unforgeable on
// every path, with no per-entry-point pin left to forget. The pinned bag is
// what `pendingState` persists, so a recovered generation resumes trusted.
const resolvePinnedToolContext = async (args: {
  toolContext?: Record<string, string>;
  sessionId?: string | null;
  actorId?: string | null;
}): Promise<Record<string, string> | undefined> => {
  return pinServerIdentityToolContext({
    toolContext: args.toolContext,
    identity: await resolveServerToolContextIdentity({
      sessionId: args.sessionId,
      actorId: args.actorId,
    }),
  });
};

export type BuildGenerationContextArgs = {
  agentId: string;
  projectIds?: number[];
  runProjectId?: number;
  messages: GenerationInputMessage[];
  authority: WorkAuthority | null;
  authUser?: AuthUser;
  toolContext?: Record<string, string>;
  traceId?: string;
  parentTraceId?: string | null;
  rootTraceId?: string | null;
  remainingDepth?: number;
  knowledgeConfig?: object;
  /** The request's own `citation_config`, over the agent's. */
  citationConfig?: object;
  guardrailContext?: Record<string, unknown> | null;
  sessionId?: string | null;
  /** An actor with no session — see `resolveGenerationEndUser`. */
  actorId?: string | null;
  /** Forces one archived agent version — see `resolveServedAgentVersion`. */
  pinnedAgentVersion?: number | null;
  /** Replaces the served output schema — see `withOutputSchema`. */
  outputSchemaOverride?: Record<string, unknown>;
  /** The generation this turn continues, whose counts it starts from. */
  initiatorGenerationId?: string | null;
  /** The conversation this turn answers, whose messages' counts it adds. */
  conversation?: GenerationConversation;
  /** Overrides the agent's `timezone` for this turn. */
  timezone?: unknown;
};

const requireLiveAgent = async (args: {
  agentId: string;
  projectIds?: number[];
  runProjectId?: number;
}): Promise<TypedAgent> => {
  const liveAgent = await resolveAgentForGeneration({
    agentId: args.agentId,
    projectIds: args.projectIds,
    runProjectId: args.runProjectId,
  });
  if (!liveAgent) throw notFound({ noun: 'Agent', id: args.agentId });
  return liveAgent;
};

/**
 * The config a turn runs against. Resolved before anything reads it: under a
 * staged rollout everything must come from the assigned archived version, not
 * the live row. The output schema is applied once, here, so the
 * structured-output request, the text-encoded tool-call check and the frozen
 * config a resumed turn reads see the schema that constrained the call.
 */
const resolveTurnAgent = async (
  args: BuildGenerationContextArgs
): Promise<{ typedAgent: TypedAgent; agentVersion: number }> => {
  const served = await resolveServedAgentVersion({
    agent: await requireLiveAgent(args),
    sessionId: args.sessionId,
    actorId: args.actorId,
    pinnedVersion: args.pinnedAgentVersion,
  });
  return {
    agentVersion: served.agentVersion,
    typedAgent: withOutputSchema({
      typedAgent: served.typedAgent,
      outputSchema: args.outputSchemaOverride,
    }),
  };
};

/**
 * A continuation's context is its chain's: it starts from what its initiator
 * had read. A conversation turn adds what the messages it is sent carry; one
 * that continues a chain inherits only what the initiator read beyond the
 * messages it was sent, since it is sent the conversation again.
 */
const turnProvenance = async (args: {
  initiatorGenerationId?: string | null;
  conversation?: GenerationConversation;
}): Promise<GenerationProvenance> => {
  const provenance = createGenerationProvenance(
    await readGenerationProvenance({
      generationId: args.initiatorGenerationId,
      withoutReplayed: args.conversation !== undefined,
    })
  );
  provenance.record(args.conversation?.replayed ?? NO_PROVENANCE);
  return provenance;
};

const boundToolIds = (typedAgent: TypedAgent): string[] => {
  return splitToolBindings(readAgentToolBindings(typedAgent)).toolIds;
};

/**
 * The authority the agent acts under and the messages it is sent, resolved
 * against that authority and the identity-pinned tool context.
 */
const resolveTurnInput = async (
  args: BuildGenerationContextArgs & {
    typedAgent: TypedAgent;
    toolContext: Awaited<ReturnType<typeof resolvePinnedToolContext>>;
    provenance: GenerationProvenance;
  }
) => {
  const { typedAgent, toolContext } = args;
  const agentAuthority = await resolveAgentAuthority({
    agentId: args.agentId,
    runAs: typedAgent.runAs,
    policyIds: typedAgent.policyIds,
    actorId: toolContext?.actor_id,
    projectPublicId: typedAgent.project.publicId,
    ownerProjectId: ownerProjectId(typedAgent),
  });

  const resolvedMessages = await resolveGenerationInputMessages({
    turnProjectId: typedAgent.project.id,
    projectIds: args.projectIds,
    messages: args.messages,
    authority: args.authority,
    authUser: args.authUser,
    allowedToolIds: boundToolIds(typedAgent),
    agentAuthority,
    toolContext, // identity-pinned, not the raw caller bag
    provenance: args.provenance,
  });
  return { agentAuthority, resolvedMessages };
};

export const buildGenerationContext = async (
  args: BuildGenerationContextArgs
): Promise<GenerationContext> => {
  const toolContext = await resolvePinnedToolContext(args);

  const { typedAgent, agentVersion } = await resolveTurnAgent(args);

  // Read before anything the turn starts, so a bad timezone refuses it whole.
  const clock = resolveGenerationClock({
    requestedTimezone: args.timezone,
    agentTimezone: typedAgent.timezone,
  });

  const provenance = await turnProvenance(args);

  const { agentAuthority, resolvedMessages } = await resolveTurnInput({
    ...args,
    typedAgent,
    toolContext,
    provenance,
  });
  const { model } = await resolveGenerationModel({
    agentId: args.agentId,
    typedAgent,
    messages: resolvedMessages,
  });

  // Generated up front (before tool resolution) so the approval gate can freeze
  // it onto any item it files — a tool-call approval's continuation is linked
  // back to this generation via `initiator_generation_id` — and so the knowledge
  // retrieval's embedding names the turn it was made for.
  const generationId = generatePublicId(PUBLIC_ID_PREFIXES.generation);

  const toolSurface = await resolveAgentToolSurface({
    agentId: args.agentId,
    generationId,
    projectIds: args.projectIds,
    typedAgent,
    agentAuthority,
    authority: args.authority,
    toolContext,
    traceId: args.traceId,
    parentTraceId: args.parentTraceId,
    rootTraceId: args.rootTraceId,
    remainingDepth: args.remainingDepth,
    guardrailContext: args.guardrailContext,
    sessionId: args.sessionId,
    provenance,
  });
  const resolvedTools = toolSurface.tools;
  assertSurfaceOffersNamedTools({ typedAgent, toolSurface });

  const citesSources = turnCites({ typedAgent, args });
  const { allMessages, retrieval, attachedSources } =
    await assembleContextMessages({
      agentId: args.agentId,
      generationId,
      typedAgent,
      resolvedMessages,
      knowledgeConfig: args.knowledgeConfig,
      citesSources,
      authority: args.authority,
      agentAuthority,
      unavailableToolNames: toolSurface.unavailableToolNames,
      actorId: toolContext?.actor_id,
      clock,
    });
  provenance.record(countOf('knowledge_results', retrieval?.length ?? 0));
  trackGenerationProvenance({ generationId, provenance });

  return {
    typedAgent,
    model,
    resolvedTools,
    agentAuthority,
    toolsAuthority: args.authority,
    toolSurface: await measureToolSurface({ tools: resolvedTools }),
    allMessages,
    retrieval,
    citesSources,
    attachedSources,
    inputMessages: resolvedMessages,
    systemMessages: sentSystemMessages(allMessages),
    generationId,
    toolContext: toolContext ?? null,
    remainingDepth: args.remainingDepth ?? null,
    agentVersion,
    provenance,
    toolChoice: normalizeToolChoice(typedAgent.toolChoice),
    replayed: replayedWindowOf(args.conversation),
    clock,
  };
};
