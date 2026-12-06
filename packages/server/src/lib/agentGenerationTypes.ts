/**
 * The types the agent-generation cluster is built from, and the round trip
 * between an agent's config and the snapshot a paused generation carries.
 *
 * This module is a **leaf**: it imports nothing from the cluster. A type living
 * next to one of its implementations is how an import cycle forms — a module
 * needing `TypedAgent` would have to import the 800-line helper file that
 * happens to declare it. Keeping the vocabulary here is what lets
 * `agentStepRules`, `agentToolSurface` and `agentModelResolution` be leaves too.
 */
import type { LanguageModel, LanguageModelUsage, Tool } from 'ai';

import { type AgentRunAs, readAgentRunAs } from './agentRunAs';
import type { TurnCitations } from './citations';
import type { GenerationProvenance } from './generationProvenance';
import type { ReplayedWindow } from './replayRefusal';
import type { PublicMessages, VendorOptions } from './vendorOptions';
import type { WorkAuthority } from './workAuthority';

/**
 * A client tool call the model proposed but the server did not execute — either
 * still pending, or released to the client by the guardrail gate. `input` is the
 * model's own arguments, copied as an opaque value.
 */
/** A generation's ids, as soon as its record exists. */
export type GenerationIds = { generationId: string; traceId: string };

export type ClientToolCall = {
  toolCallId: string;
  toolName: string;
  input: unknown;
};

/**
 * A tool result synthesized for a client call the gate did NOT release
 * (class D / tripwire / pending_approval).
 */
export type ClientToolResult = {
  toolCallId: string;
  toolName: string;
  output: unknown;
};

export type TypedAgent = {
  /** Names the participant a conversation turn speaks as. */
  name: string | null;
  instructions: string | null;
  model: string | null;
  toolBindings?: unknown;
  maxSteps: unknown;
  toolChoice: unknown;
  stopConditions: unknown;
  activeToolIds: unknown;
  stepRules: unknown;
  /** Resolved per turn by `resolveAttachedDocument`, never read raw. */
  policyIds: unknown;
  /** Read through `readAgentRunAs`, never raw. */
  runAs: unknown;
  temperature: unknown;
  maxOutputTokens: unknown;
  reasoning: unknown;
  knowledgeConfig: unknown;
  outputSchema: unknown;
  promptCaching: unknown;
  citationConfig: unknown;
  guardrailIds?: string[] | null;
  /** Read through `resolveGenerationClock`, never raw. */
  timezone?: unknown;
  /**
   * Internal row id of the live agent. Present on a row loaded from the DB;
   * absent on a config rebuilt from an archived version. Used to look up the
   * archive a staged rollout assigns (`agentServedVersion.ts`).
   */
  id?: number;
  /** Config version this agent is serving. */
  version?: number;
  /** Staged rollout pointer, read by the served-version resolver. */
  activeRelease?: unknown;
  /**
   * The project the turn runs in: its records, usage, quotas, pause state and
   * guardrails. The agent's own project, unless the agent is another
   * project's, reached through a share.
   */
  project: {
    id: number;
    publicId: string;
    guardrailIds?: string[] | null;
    maxChainGenerations?: number | null;
  };
  /**
   * The agent's own project, where its provider, model route, versions, tools
   * and knowledge resolve. Set only when it is not {@link TypedAgent.project};
   * read it through {@link ownerProjectId}.
   */
  ownerProject?: { id: number; publicId: string };
  // Exactly one of these is set (enforced on every agent write path by
  // `validateModelRouteExclusivity`): a pinned provider, or a model route whose
  // ordered targets resolve the completion model with failover.
  aiProvider: { publicId: string } | null;
  modelRoute?: { publicId: string } | null;
};

/**
 * The slice of an agent's config a paused generation freezes, so the turn that
 * resumes it runs against the config it started on rather than whatever the
 * agent has been edited into since. Built and read back by {@link toAgentConfig}
 * and {@link fromAgentConfig} — never spelled out again at a call site.
 */
export type PendingAgentConfig = {
  instructions: string | null;
  maxSteps: number;
  toolChoice: unknown;
  stopConditions: unknown;
  activeToolIds: string[] | null;
  stepRules: unknown;
  temperature: number | null;
  /** Absent on a paused turn that never stored it; reads as unset. */
  maxOutputTokens?: number | null;
  reasoning?: unknown;
  outputSchema: unknown;
  /**
   * The agent's `prompt_caching` as it stood when the turn started. Read by
   * `buildPrepareStep` alone: the resumed segment must make the same tool-block
   * decision as the segment it continues, and the live agent may have been
   * edited in between.
   */
  promptCaching: unknown;
  /**
   * The agent's `run_as` when the turn started: what the resumed segment's
   * `acted_as` names. Absent on a turn paused before it existed: `caller`.
   */
  runAs?: AgentRunAs;
};

/** The AI SDK's default step budget, applied when the agent names none. */
export const DEFAULT_MAX_STEPS = 20;

/**
 * Freezes an agent's config for a generation that is about to pause. One
 * literal for all three suspend points and the read back at the fourth: copied
 * per site, a field added to one and not the others would silently change
 * behavior between "paused on the initial turn" and "paused on a
 * continuation".
 */
export const toAgentConfig = (typedAgent: TypedAgent): PendingAgentConfig => {
  return {
    instructions: typedAgent.instructions,
    maxSteps: (typedAgent.maxSteps as number) ?? DEFAULT_MAX_STEPS,
    toolChoice: typedAgent.toolChoice,
    stopConditions: typedAgent.stopConditions,
    activeToolIds: typedAgent.activeToolIds as string[] | null,
    stepRules: typedAgent.stepRules,
    temperature: typedAgent.temperature as number | null,
    maxOutputTokens: typedAgent.maxOutputTokens as number | null,
    reasoning: typedAgent.reasoning,
    outputSchema: typedAgent.outputSchema,
    promptCaching: typedAgent.promptCaching,
    runAs: readAgentRunAs(typedAgent.runAs),
  };
};

/**
 * The inverse of {@link toAgentConfig}: the `TypedAgent` view a continuation
 * turn runs against. The model and tool surface are already resolved on the
 * pending state, so the binding fields a fresh generation would resolve from
 * are deliberately empty here.
 */
export const fromAgentConfig = (pending: PendingGeneration): TypedAgent => {
  return {
    // A paused conversation turn's persona is in the history it persisted.
    name: null,
    instructions: pending.agentConfig.instructions,
    model: null,
    maxSteps: pending.agentConfig.maxSteps,
    toolChoice: pending.agentConfig.toolChoice,
    stopConditions: pending.agentConfig.stopConditions,
    activeToolIds: pending.agentConfig.activeToolIds,
    stepRules: pending.agentConfig.stepRules,
    policyIds: null,
    runAs: pending.agentConfig.runAs ?? null,
    temperature: pending.agentConfig.temperature,
    maxOutputTokens: pending.agentConfig.maxOutputTokens ?? null,
    reasoning: pending.agentConfig.reasoning ?? null,
    knowledgeConfig: null,
    // The cache breakpoint was marked when the paused turn's history was
    // assembled and is persisted on it, so a continuation replays the mark
    // rather than re-deriving it from a config that may have changed since.
    promptCaching: null,
    // A continuation reads whether its turn cites from the generation record.
    citationConfig: null,
    outputSchema: pending.agentConfig.outputSchema,
    project: { id: pending.projectId, publicId: pending.projectPublicId },
    aiProvider: { publicId: '' },
  };
};

export type PendingGeneration = {
  agentId: string;
  projectId: number;
  projectPublicId: string;
  traceId: string;
  parentTraceId: string | null;
  rootTraceId: string | null;
  generationId: string;
  initiatorGenerationId: string | null;
  pendingToolCalls: Array<{
    toolCallId: string;
    toolName: string;
    args: unknown;
  }>;
  // Results the guardrail gate synthesized for client calls it did not release.
  // They share an assistant turn with `pendingToolCalls`, so they must be
  // injected alongside the client-submitted outputs when the loop resumes, or
  // the provider sees a tool call with no result.
  syntheticToolResults?: ClientToolResult[];
  messages: Array<unknown>;
  /**
   * How many trailing `messages` the turn itself produced before the pause.
   * Counted from the end because recovery may insert a note at the front.
   */
  turnMessageCount?: number;
  /** Steps the turn spent before the pause; their content is in the trace. */
  stepCount: number;
  resolvedModel: LanguageModel;
  /** Provider serving the frozen model, so the continuation reports it too. */
  aiProviderId?: string | null;
  agentConfig: PendingAgentConfig;
  resolvedTools: Record<string, Tool>;
  /**
   * The credential `resolvedTools` call with. A submitter presenting any other
   * rebuilds them on its own, so a continuation never borrows the starter's.
   */
  toolsAuthority: WorkAuthority | null;
  toolContext?: Record<string, string>;
  /** The turn's tally, the one `resolvedTools` count into. */
  provenance: GenerationProvenance;
  /** The conversation positions the turn replays; `null` when it replays none. */
  replayed: ReplayedWindow | null;
};

export type GenerationResult = {
  id: string;
  traceId: string;
  status: 'completed' | 'requires_action';
  /**
   * The AI provider that served `output.model`. A model string alone is not
   * translatable back to whatever public name a gateway in front of naturali engine
   * presents: two providers in one project can serve byte-identical strings,
   * so the value is only safe to rewrite once the provider behind it is known.
   * Null when the route that ran named no serving target.
   */
  aiProviderId?: string | null;
  output?: {
    model: string;
    content: string;
    finishReason: string;
    /** Full AI SDK response messages from this generation (tool calls, tool results, final text). */
    responseMessages?: PublicMessages;
    /** What a replay of `responseMessages` needs back (`vendorOptions.ts`). */
    vendorOptions?: VendorOptions;
    /** Structured object matching the agent's `outputSchema`, when configured. */
    object?: unknown;
    /** Present when the turn cites (`citations.ts`). */
    citations?: TurnCitations;
  };
  requiredAction?: {
    type: 'submit_tool_outputs';
    toolCalls: Array<{
      id: string;
      toolName: string;
      args: unknown;
    }>;
  };
};

/**
 * What a `generateText` turn returns, narrowed to the fields this cluster reads.
 * The initial turn and a tool-outputs continuation declared byte-identical
 * copies of this under two names; they are the same turn shape, so they are the
 * same type.
 */
export type AgentRunResult = {
  steps: unknown[];
  response: { modelId: string };
  /**
   * The whole turn's messages, every step's. `response.messages` holds only the
   * final step's, so it is left out of this type.
   */
  responseMessages: unknown[];
  text: string;
  finishReason: string;
  output?: unknown;
  usage?: LanguageModelUsage;
};

/** The project the agent's own resources resolve in. */
export const ownerProjectId = (typedAgent: TypedAgent): number => {
  return (typedAgent.ownerProject?.id ?? typedAgent.project.id) as number;
};
