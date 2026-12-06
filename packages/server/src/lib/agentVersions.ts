import createDebug from 'debug';

import { db } from '../db';
import { DomainError } from '../errors';
import { agents, type MappedAgent } from './agentAccessor';
import {
  recordPromotion,
  requireClaimsHeld,
  requirePromotionGate,
  resolvePromotionGate,
  resolveReleasedClaims,
  validatePromotionGateInput,
} from './agentPromotionGate';
import { readAgentRunAs } from './agentRunAs';
import { assertAgentWriterHolds, getAgent, updateAgent } from './agents';
import {
  type AgentConfigSnapshot,
  agentVersionStore,
  configToolBindings,
} from './agentVersionSnapshot';
import { DEFAULT_TIMEZONE } from './instructionTemplates';
import type { RequestPrincipal } from './principals';
import { type ActiveRelease, parseActiveRelease } from './releaseAssignment';
import {
  type ArchivedVersionRow,
  configArray,
  configBoolean,
  configNumber,
  configObject,
  configString,
  configStringOrObject,
  makeVersionArchive,
  mapArchivedVersionFields,
  toResourceRef,
} from './resourceVersions';
import { redactAgentToolSecrets } from './toolSecretRedaction';
import type { Writer } from './writerRule';

const log = createDebug('naturali-engine:agents');

/**
 * Agent version history and staged rollout operations
 * (the agents module doc — Versioning and Staged Rollout).
 *
 * The archive mechanics live in `resourceVersions.ts` and are shared with
 * guardrails; this module supplies the agent-specific adapters and owns the one
 * layer that is genuinely per resource — what a *release* means.
 *
 * Versions are never written from here — they are archived by the shared write
 * path in `agents.ts`. Restore, promote and abort all express themselves as an
 * ordinary agent update carrying an archived config, which is what keeps history
 * append-only: nothing in this module rewinds a counter or mutates a row.
 */

type AgentInstance = InstanceType<(typeof db)['Agent']>;

const CANARY_PERCENT_MAX = 100;

// ── Mapping ──────────────────────────────────────────────────────────────

/**
 * Reads the loaded `evalRun` association off an archived version.
 *
 * The shared archive row type stops at the columns every versioned resource
 * carries, so the agent's own association is narrowed here rather than widening
 * that type with a field guardrails have no notion of.
 */
const versionEvalRunId = (version: ArchivedVersionRow): string | null => {
  if (!('evalRun' in version)) return null;

  const evalRun = version.evalRun;
  if (typeof evalRun !== 'object' || evalRun === null) return null;
  if (!('publicId' in evalRun)) return null;

  return typeof evalRun.publicId === 'string' ? evalRun.publicId : null;
};

export const mapAgentVersion = (
  version: ArchivedVersionRow,
  agentPublicId: string
) => {
  const fields = mapArchivedVersionFields(version);
  return {
    agent_id: agentPublicId,
    ...fields,
    // Wire-only: a restore replays the stored row, never this projection.
    config: redactAgentToolSecrets(fields.config),
    eval_run_id: versionEvalRunId(version),
    released_claims: version.get('releasedClaims') ?? null,
  };
};

// ── Lookup helpers ───────────────────────────────────────────────────────

// Cross-project access resolves as "not found" rather than a 403 — that
// decision lives in `scopedWhere`, so it cannot differ from the CRUD module's
// answer for the same id.
const findAgentInstance = async (args: {
  projectIds?: number[];
  id: string;
}): Promise<AgentInstance> => {
  const agent = await db.Agent.findOne({
    where: agents.scopedWhere({ id: args.id, projectIds: args.projectIds }),
  });
  if (!agent) throw agents.notFound(args.id);
  return agent as AgentInstance;
};

/** The identity the promotion gate resolves its eval and runs against. */
const agentRef = (agent: AgentInstance) => {
  return {
    dbId: agent.id as number,
    publicId: agent.publicId,
    projectId: agent.projectId,
  };
};

// ── Applying an archived config ───────────────────────────────────────────

/**
 * Maps an archived config back to `updateAgent` arguments.
 *
 * Every field is passed explicitly, so applying an archived config is a *full
 * replacement*: a field the archived version left unset is written back as null
 * rather than inheriting whatever the live row happens to hold. That is what
 * makes a restore a real rollback instead of a merge.
 *
 * Only `tool_bindings` is replayed. An archived config may carry the
 * `tool_ids` / `tools` shorthands, but they are derived views of this same
 * list, so replaying them too would duplicate every tool — and a write does
 * not accept them.
 */
const archivedConfigToUpdateArgs = (config: AgentConfigSnapshot) => {
  return {
    aiProviderId: configString(config.ai_provider_id),
    modelRouteId: configString(config.model_route_id),
    name: configString(config.name),
    instructions: configString(config.instructions),
    model: configString(config.model),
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
    citationConfig: configObject(config.citation_config),
    maxContextMessages: configNumber(config.max_context_messages),
    singleSessionPerActor: configBoolean(config.single_session_per_actor),
    guardrailIds: configArray<string>(config.guardrail_ids),
    onApprovalExpiry: configString(config.on_approval_expiry),
    // A version archived with no timezone renders in UTC.
    timezone: configString(config.timezone) ?? DEFAULT_TIMEZONE,
  };
};

/**
 * The agent adapter over the shared archive. `applyConfig` routes through
 * `updateAgent` rather than touching columns, so a restore is re-validated and
 * archived by the same choke point as any other edit.
 */
const agentVersionArchive = makeVersionArchive({
  store: agentVersionStore,
  loadResource: async (args) => {
    return toResourceRef(await findAgentInstance(args));
  },
  mapVersion: mapAgentVersion,
  applyConfig: async (args): Promise<MappedAgent> => {
    return updateAgent({
      projectIds: args.projectIds,
      id: args.id,
      ...archivedConfigToUpdateArgs(args.config),
      versionLabel: args.label,
      createdBy: args.createdBy,
      writer: args.writer,
    });
  },
});

// ── Read endpoints ───────────────────────────────────────────────────────

export const listAgentVersions = async (args: {
  projectIds?: number[];
  agentId: string;
  limit?: number;
  cursor?: string;
}) => {
  return agentVersionArchive.listVersions({
    projectIds: args.projectIds,
    resourceId: args.agentId,
    limit: args.limit,
    cursor: args.cursor,
  });
};

export const getAgentVersion = async (args: {
  projectIds?: number[];
  agentId: string;
  version: number;
}) => {
  return agentVersionArchive.getVersion({
    projectIds: args.projectIds,
    resourceId: args.agentId,
    version: args.version,
  });
};

export const restoreAgentVersion = async (args: {
  projectIds?: number[];
  agentId: string;
  version: number;
  label?: string | null;
  createdBy: RequestPrincipal | null;
  writer: Writer;
}): Promise<MappedAgent> => {
  return agentVersionArchive.restoreVersion({
    projectIds: args.projectIds,
    resourceId: args.agentId,
    version: args.version,
    label: args.label,
    createdBy: args.createdBy,
    writer: args.writer,
  });
};

/** A release serves an archived version, so setting one writes its config. */
const assertWriterHoldsVersion = async (args: {
  agent: AgentInstance;
  version: number;
  writer: Writer;
}): Promise<void> => {
  const row = await agentVersionStore.findVersionRow({
    resource: toResourceRef(args.agent),
    version: args.version,
  });
  const config = archivedConfigToUpdateArgs(
    agentVersionStore.readArchivedConfig(row)
  );
  await assertAgentWriterHolds({
    writer: args.writer,
    projectId: args.agent.projectId as number,
    runAs: config.runAs,
    policyIds: config.policyIds,
    toolBindings: config.toolBindings,
  });
};

// ── Releases ─────────────────────────────────────────────────────────────

/**
 * The shape rules for a staged rollout, independent of transport. Returns an
 * error message, or null when the input is valid.
 */
export const validateReleaseInput = (args: {
  stableVersion: unknown;
  canaryVersion: unknown;
  canaryPercent: unknown;
  promotionGate?: unknown;
}): string | null => {
  const isVersion = (value: unknown): boolean => {
    return typeof value === 'number' && Number.isInteger(value) && value >= 1;
  };

  if (!isVersion(args.stableVersion)) {
    return 'stable_version must be a positive integer.';
  }
  if (!isVersion(args.canaryVersion)) {
    return 'canary_version must be a positive integer.';
  }
  if (args.stableVersion === args.canaryVersion) {
    // A canary identical to stable is not a split — it would report a rollout in
    // progress while every request served the same config.
    return 'canary_version must differ from stable_version.';
  }
  if (
    typeof args.canaryPercent !== 'number' ||
    !Number.isInteger(args.canaryPercent) ||
    args.canaryPercent < 0 ||
    args.canaryPercent > CANARY_PERCENT_MAX
  ) {
    return `canary_percent must be an integer between 0 and ${CANARY_PERCENT_MAX}.`;
  }
  return validatePromotionGateInput(args.promotionGate);
};

/**
 * Sets or replaces an agent's staged rollout.
 *
 * Takes the three fields as `unknown` and validates them here rather than
 * trusting a handler to have narrowed them: this is the only writer of the
 * column that the generation path reads on every request, so a malformed
 * release must be impossible to store, not merely unlikely.
 */
export const setAgentRelease = async (args: {
  projectIds?: number[];
  agentId: string;
  stableVersion: unknown;
  canaryVersion: unknown;
  canaryPercent: unknown;
  promotionGate?: unknown;
  releasedClaims?: unknown;
  writer: Writer;
}): Promise<MappedAgent> => {
  log(
    'setAgentRelease: agentId=%s stable=%o canary=%o percent=%o gate=%o',
    args.agentId,
    args.stableVersion,
    args.canaryVersion,
    args.canaryPercent,
    args.promotionGate
  );

  const message = validateReleaseInput({
    stableVersion: args.stableVersion,
    canaryVersion: args.canaryVersion,
    canaryPercent: args.canaryPercent,
    promotionGate: args.promotionGate,
  });
  if (message) throw new DomainError('VALIDATION_FAILED', message);

  const agent = await findAgentInstance({
    projectIds: args.projectIds,
    id: args.agentId,
  });

  // Validation above proved all three are integers, so these conversions are
  // identities that also satisfy the type checker without a cast.
  const release: ActiveRelease = {
    stable_version: Number(args.stableVersion),
    canary_version: Number(args.canaryVersion),
    canary_percent: Number(args.canaryPercent),
    // Resolved against this agent's own evals, so a gate that could never be
    // satisfied is a `400` here rather than a `409` at promotion time.
    promotion_gate: await resolvePromotionGate({
      agent: agentRef(agent),
      promotionGate: args.promotionGate,
    }),
    released_claims: await resolveReleasedClaims({
      agent: agentRef(agent),
      releasedClaims: args.releasedClaims,
    }),
  };

  await agentVersionStore.assertVersionsExist({
    resource: toResourceRef(agent),
    versions: [release.stable_version, release.canary_version],
  });
  for (const version of [release.stable_version, release.canary_version]) {
    await assertWriterHoldsVersion({ agent, version, writer: args.writer });
  }

  // `activeRelease` is a rollout pointer, not configuration: it is deliberately
  // outside the versioned surface, so setting one does not archive a version
  // (and cannot make the agent look edited).
  await agent.update({ activeRelease: release });

  return getAgent({ projectIds: args.projectIds, id: args.agentId });
};

const requireActiveRelease = (agent: AgentInstance): ActiveRelease => {
  const release = parseActiveRelease(agent.activeRelease);
  if (!release) {
    throw new DomainError(
      'NO_ACTIVE_RELEASE',
      `Agent '${agent.publicId}' has no active release.`
    );
  }
  return release;
};

/**
 * Ends a rollout by making one of its two versions the live config.
 *
 * The config is written **before** the release pointer is cleared, and the order
 * is load-bearing. While the release is set, traffic is served from archived
 * versions, so writing the winning config first is invisible to callers; the
 * moment the pointer clears, the live row already holds it. Clearing first would
 * open a window where every request served whatever draft the live row happened
 * to hold — which, during an abort, is the very config being rolled back.
 */
const settleRelease = async (args: {
  projectIds?: number[];
  agentId: string;
  version: number;
  label: string;
  createdBy: RequestPrincipal | null;
  writer: Writer;
  promotion?: Omit<
    Parameters<typeof recordPromotion>[0],
    'agentDbId' | 'version'
  >;
}): Promise<MappedAgent> => {
  await agentVersionArchive.applyArchivedVersion({
    projectIds: args.projectIds,
    resourceId: args.agentId,
    version: args.version,
    label: args.label,
    createdBy: args.createdBy,
    writer: args.writer,
  });

  // Re-read after the write: `applyArchivedVersion` goes through `updateAgent`,
  // so the instance loaded before it would hold a stale version counter.
  const agent = await findAgentInstance({
    projectIds: args.projectIds,
    id: args.agentId,
  });
  await agent.update({ activeRelease: null });

  // The version the apply left live — a freshly archived one, or the settled
  // version itself when the live row already held its config.
  if (args.promotion) {
    await recordPromotion({
      agentDbId: agent.id as number,
      version: agent.version,
      ...args.promotion,
    });
  }

  return getAgent({ projectIds: args.projectIds, id: args.agentId });
};

export const promoteAgentRelease = async (args: {
  projectIds?: number[];
  agentId: string;
  createdBy: RequestPrincipal | null;
  writer: Writer;
}): Promise<MappedAgent> => {
  const agent = await findAgentInstance({
    projectIds: args.projectIds,
    id: args.agentId,
  });
  const release = requireActiveRelease(agent);

  log(
    'promoteAgentRelease: agentId=%s canary=%d gate=%s',
    args.agentId,
    release.canary_version,
    release.promotion_gate
  );

  // Checked before anything is written: a blocked promotion must leave the
  // rollout exactly as it was, still serving the split.
  const evalRunDbId = await requirePromotionGate({
    gate: release.promotion_gate,
    agent: agentRef(agent),
    version: release.canary_version,
  });
  const claims = await requireClaimsHeld({
    agent: agentRef(agent),
    release,
  });

  // Pins the canary explicitly instead of assuming the live row still holds it:
  // an edit landing mid-rollout would otherwise get promoted in its place.
  return settleRelease({
    projectIds: args.projectIds,
    agentId: args.agentId,
    version: release.canary_version,
    label: `promoted v${release.canary_version}`,
    createdBy: args.createdBy,
    writer: args.writer,
    promotion: {
      evalRunDbId,
      claims,
      releasedClaims: release.released_claims,
    },
  });
};

export const abortAgentRelease = async (args: {
  projectIds?: number[];
  agentId: string;
  createdBy: RequestPrincipal | null;
  writer: Writer;
}): Promise<MappedAgent> => {
  const agent = await findAgentInstance({
    projectIds: args.projectIds,
    id: args.agentId,
  });
  const release = requireActiveRelease(agent);

  log(
    'abortAgentRelease: agentId=%s stable=%d',
    args.agentId,
    release.stable_version
  );

  return settleRelease({
    projectIds: args.projectIds,
    agentId: args.agentId,
    version: release.stable_version,
    label: `aborted to v${release.stable_version}`,
    createdBy: args.createdBy,
    writer: args.writer,
  });
};
