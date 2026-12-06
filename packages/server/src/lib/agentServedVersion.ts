import createDebug from 'debug';

import { db } from '../db';
import type { TypedAgent } from './agentGenerationTypes';
import { readAgentRunAs } from './agentRunAs';
import { configToolBindings } from './agentVersionSnapshot';
import {
  type GenerationEndUser,
  resolveGenerationEndUser,
} from './generationAttribution';
import {
  type ActiveRelease,
  assignReleaseVersion,
  parseActiveRelease,
} from './releaseAssignment';
import {
  configArray,
  configNumber,
  configObject,
  configString,
  configStringOrObject,
} from './resourceVersions';

const log = createDebug('naturali-engine:generation');

/**
 * Resolves which agent config a generation runs against (`modules/agents.md` —
 * Versioning and Staged Rollout).
 *
 * While an `active_release` is set the config comes from an archived
 * `AgentVersion`, never the live row, so edits during a rollout are drafts that
 * do not disturb a running split. `single_session_per_actor` and
 * `max_context_messages` are consumed outside this seam and always read live.
 */

/** Builds the `{ publicId }` shape `TypedAgent` uses for a provider/route join. */
const joinRef = (publicId: string | null): { publicId: string } | null => {
  return publicId === null ? null : { publicId };
};

/**
 * Rebuilds a `TypedAgent` from an archived config.
 *
 * Fields are enumerated rather than spread: the live value is a Sequelize model
 * instance whose attributes live behind prototype getters, so spreading it would
 * silently produce an object with none of them.
 *
 * Identity is never versioned — the project join and the row id come from the
 * live agent, only behavior comes from the snapshot.
 */
const buildTypedAgentFromConfig = (args: {
  live: TypedAgent;
  config: Record<string, unknown>;
}): TypedAgent => {
  const { live, config } = args;

  return {
    name: configString(config.name),
    instructions: configString(config.instructions),
    model: configString(config.model),
    // A version archived before the `tool_ids`/`tools` shorthands were removed
    // still carries them, but they were derived views of this same list, so
    // only `tool_bindings` is replayed.
    toolBindings: configToolBindings(config.tool_bindings),
    maxSteps: configNumber(config.max_steps),
    toolChoice: configStringOrObject(config.tool_choice),
    stopConditions: configArray<object>(config.stop_conditions),
    activeToolIds: configArray<string>(config.active_tool_ids),
    stepRules: configArray<object>(config.step_rules),
    policyIds: configArray<string>(config.policy_ids),
    runAs: readAgentRunAs(config.run_as),
    temperature: configNumber(config.temperature),
    maxOutputTokens: configNumber(config.max_output_tokens),
    reasoning: configObject(config.reasoning),
    knowledgeConfig: configObject(config.knowledge_config),
    outputSchema: configObject(config.output_schema),
    promptCaching: configObject(config.prompt_caching),
    timezone: configString(config.timezone),
    citationConfig: configObject(config.citation_config),
    // A shared agent's own guardrails name guardrails in its owner's project.
    guardrailIds: live.ownerProject
      ? null
      : configArray<string>(config.guardrail_ids),
    project: live.project,
    ownerProject: live.ownerProject,
    aiProvider: joinRef(configString(config.ai_provider_id)),
    modelRoute: joinRef(configString(config.model_route_id)),
    id: live.id,
    version: live.version,
    activeRelease: live.activeRelease,
  };
};

/**
 * The served config with its output schema replaced, for the one caller that
 * brings its own: a decider, whose question set compiles to the schema its
 * answer must satisfy. Enumerated like {@link buildTypedAgentFromConfig},
 * since the live agent is a model instance a spread would empty.
 */
export const withOutputSchema = (args: {
  typedAgent: TypedAgent;
  outputSchema?: Record<string, unknown>;
}): TypedAgent => {
  const { typedAgent, outputSchema } = args;
  if (outputSchema === undefined) return typedAgent;
  return {
    name: typedAgent.name,
    instructions: typedAgent.instructions,
    model: typedAgent.model,
    toolBindings: typedAgent.toolBindings,
    maxSteps: typedAgent.maxSteps,
    toolChoice: typedAgent.toolChoice,
    stopConditions: typedAgent.stopConditions,
    activeToolIds: typedAgent.activeToolIds,
    stepRules: typedAgent.stepRules,
    policyIds: typedAgent.policyIds,
    runAs: typedAgent.runAs,
    temperature: typedAgent.temperature,
    maxOutputTokens: typedAgent.maxOutputTokens,
    reasoning: typedAgent.reasoning,
    knowledgeConfig: typedAgent.knowledgeConfig,
    outputSchema,
    promptCaching: typedAgent.promptCaching,
    timezone: typedAgent.timezone,
    citationConfig: typedAgent.citationConfig,
    guardrailIds: typedAgent.guardrailIds,
    project: typedAgent.project,
    ownerProject: typedAgent.ownerProject,
    aiProvider: typedAgent.aiProvider,
    modelRoute: typedAgent.modelRoute,
    id: typedAgent.id,
    version: typedAgent.version,
    activeRelease: typedAgent.activeRelease,
  };
};

/**
 * The identity a rollout split is sticky on: the generation's actor where there
 * is one, else the session itself, else nothing (an anonymous one-shot,
 * which `assignReleaseVersion` splits randomly).
 *
 * Preferring the actor over the session means a returning end user keeps the
 * same prompt across separate conversations, not just within one.
 */
const resolveAssignmentKey = async (
  args: GenerationEndUser & { projectId: number }
): Promise<string | null> => {
  if (!args.sessionId && !args.actorId) return null;
  const { actor } = await resolveGenerationEndUser(args);
  return actor?.publicId ?? args.sessionId ?? null;
};

const loadArchivedConfig = async (args: {
  agentDbId: number;
  version: number;
}): Promise<Record<string, unknown> | null> => {
  const archived = await db.AgentVersion.findOne({
    where: { agentId: args.agentDbId, version: args.version },
  });

  if (!archived) return null;

  const config = archived.config;
  /* istanbul ignore next -- the column is NOT NULL and only ever written
     from buildAgentConfigSnapshot, so no entry point can produce a non-object
     here; the narrowing exists to keep the return type honest. */
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    return null;
  }
  return config as Record<string, unknown>;
};

export type ServedAgentVersion = {
  /** The config the generation must run against. */
  typedAgent: TypedAgent;
  /** The version number that config came from, stamped on the generation. */
  agentVersion: number;
};

/**
 * Picks the version this request is assigned to and returns the config to run.
 *
 * Degrades to the live row — never to an error — when there is no release, when
 * the release is malformed, or when the assigned version's archive is missing.
 * A generation refusing to run because a rollout pointer is inconsistent would
 * turn a bookkeeping problem into an outage; the returned `agentVersion` always
 * names whatever config actually ran, so the record stays truthful either way.
 */
export const resolveServedAgentVersion = async (args: {
  agent: TypedAgent;
  sessionId?: string | null;
  actorId?: string | null;
  /**
   * Forces one archived version, bypassing release assignment entirely.
   *
   * An eval run sets this so every item is measured against the same config
   * (the evaluations module doc — Version pinning): an eval generation has no
   * session, so its assignment key would be null and `assignReleaseVersion`
   * would bucket each item *randomly*, blending two versions into one score.
   * The caller validates the version exists before pinning; a missing archive
   * degrades to the live row here for the same reason every other lookup
   * failure does — a bookkeeping gap must not fail a generation — and the
   * returned `agentVersion` still names whatever config actually ran.
   */
  pinnedVersion?: number | null;
}): Promise<ServedAgentVersion> => {
  const agentDbId = args.agent.id;
  const version = args.agent.version ?? 1;

  if (args.pinnedVersion != null && agentDbId !== undefined) {
    if (args.pinnedVersion === version) {
      return { typedAgent: args.agent, agentVersion: version };
    }
    const pinned = await loadArchivedConfig({
      agentDbId,
      version: args.pinnedVersion,
    });
    if (pinned) {
      log('resolveServedAgentVersion: pinned version=%d', args.pinnedVersion);
      return {
        typedAgent: buildTypedAgentFromConfig({
          live: args.agent,
          config: pinned,
        }),
        agentVersion: args.pinnedVersion,
      };
    }
    log(
      'resolveServedAgentVersion: missing archive for pinned version=%d, serving live version=%d',
      args.pinnedVersion,
      version
    );
    return { typedAgent: args.agent, agentVersion: version };
  }

  const release: ActiveRelease | null = parseActiveRelease(
    args.agent.activeRelease
  );
  if (!release || agentDbId === undefined) {
    return { typedAgent: args.agent, agentVersion: version };
  }

  const key = await resolveAssignmentKey({
    projectId: args.agent.project.id as number,
    sessionId: args.sessionId,
    actorId: args.actorId,
  });

  const assignment = assignReleaseVersion({ release, key });

  // The live row already holds the assigned version's config, so there is
  // nothing to overlay and no archive read to pay for.
  if (assignment.version === version) {
    return { typedAgent: args.agent, agentVersion: version };
  }

  const config = await loadArchivedConfig({
    agentDbId,
    version: assignment.version,
  });

  /* istanbul ignore next -- unreachable through the API: setAgentRelease
     validates both versions exist, and archives are only deleted with their
     agent (which takes the release with it). Kept as a degradation path because
     the PRD's retention-pruning risk would make it reachable, and a generation
     must not fail on a bookkeeping inconsistency. */
  if (!config) {
    log(
      'resolveServedAgentVersion: missing archive for version=%d, serving live version=%d',
      assignment.version,
      version
    );
    return { typedAgent: args.agent, agentVersion: version };
  }

  log(
    'resolveServedAgentVersion: serving version=%d canary=%s',
    assignment.version,
    assignment.isCanary
  );

  return {
    typedAgent: buildTypedAgentFromConfig({ live: args.agent, config }),
    agentVersion: assignment.version,
  };
};
