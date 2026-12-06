/**
 * Deleting an agent, and the cascade a forced delete performs.
 *
 * Separate from `agents.ts`, which holds the CRUD, the mapping and the
 * cross-reference validation: the cascade shares nothing with the write paths
 * but the accessor, and together they exceed the module ceiling.
 */
import createDebug from 'debug';

import { db } from '../db';
import { DomainError } from '../errors';
import { agents } from './agentAccessor';
import { mapAgent } from './agents';
import { agentVersionStore } from './agentVersionSnapshot';
import { countConverterRules } from './converterRuleDependents';
import type { Transaction } from './dbTransaction';
import { countBackendDeciders } from './deciderDependents';
import { emitResourceEvent } from './eventBus';
import { countAcceptedShares, revokeResourceShares } from './shareLifecycle';
import type { StoredError } from './storedError';
import { SYSTEM_FILE_RELEASES } from './systemFileRelease';
import { redactAgentToolSecrets } from './toolSecretRedaction';
import { findTraceStepFiles } from './traceStepStore';

const log = createDebug('naturali-engine:agents');

// The agent's own records. A shared agent's records in another project belong
// to that project; its FK is `SET NULL`, so they outlive the agent.
const findDependentIds = async (args: {
  agentId: number;
  projectId: number;
}): Promise<{
  generationIds: number[];
  traceIds: number[];
  traces: Array<{ projectId: number; publicId: string }>;
  fileIds: number[];
}> => {
  const [generationRows, traceRows] = await Promise.all([
    db.Generation.findAll({
      where: { agentId: args.agentId, projectId: args.projectId },
      attributes: ['id'],
    }),
    db.Trace.findAll({
      where: { agentId: args.agentId, projectId: args.projectId },
      attributes: ['id', 'fileId', 'projectId', 'publicId'],
    }),
  ]);

  return {
    generationIds: generationRows.map((row) => {
      return row.id as number;
    }),
    traceIds: traceRows.map((row) => {
      return row.id as number;
    }),
    traces: traceRows.map((row) => {
      return { projectId: row.projectId, publicId: row.publicId };
    }),
    fileIds: traceRows
      .map((row) => {
        return row.fileId;
      })
      .filter((fileId): fileId is number => {
        return fileId !== null;
      }),
  };
};

// Cross-references from other agents' rows are nulled first, since those
// self-referencing FKs are RESTRICT. The traces' step files are released once
// the transaction commits. The agent's sessions in its own project go with it;
// a grantee's sessions on a shared agent keep their durable `agent_public_id`.
const destroyOwnSessions = async (args: {
  agent: InstanceType<typeof db.Agent>;
  transaction?: Transaction;
}): Promise<void> => {
  await db.Session.destroy({
    where: { agentId: args.agent.id, projectId: args.agent.projectId },
    transaction: args.transaction,
  });
};

const forceDeleteAgentWithDependents = async (args: {
  agent: InstanceType<typeof db.Agent>;
  agentId: number;
}): Promise<void> => {
  const { generationIds, traceIds, traces, fileIds } = await findDependentIds({
    agentId: args.agentId,
    projectId: args.agent.projectId,
  });

  await db.sequelize.transaction(async (transaction) => {
    if (generationIds.length > 0) {
      await db.Generation.update(
        { initiatorGenerationId: null },
        { where: { initiatorGenerationId: generationIds }, transaction }
      );
    }
    if (traceIds.length > 0) {
      await db.Trace.update(
        { parentTraceId: null },
        { where: { parentTraceId: traceIds }, transaction }
      );
      await db.Trace.update(
        { rootTraceId: null },
        { where: { rootTraceId: traceIds }, transaction }
      );
    }

    await db.Generation.destroy({ where: { id: generationIds }, transaction });
    await db.Trace.destroy({ where: { id: traceIds }, transaction });
    // Archived configs are owned by the agent; remove them before the parent so
    // no orphan version rows are left behind.
    await agentVersionStore.deleteVersions({
      resourceDbId: args.agentId,
      transaction,
    });
    await destroyOwnSessions({ agent: args.agent, transaction });
    await args.agent.destroy({ transaction });
  });

  // Listed after the commit: a step writer finding its trace gone deletes what
  // it wrote, so nothing lands after this listing.
  const stepFiles = await findTraceStepFiles({ traces });
  await SYSTEM_FILE_RELEASES.traces({
    fileIds: [
      ...fileIds,
      ...stepFiles.map((file) => {
        return file.id as number;
      }),
    ],
  });
};

const countAgentDependents = async (args: {
  agent: InstanceType<typeof db.Agent>;
  /** Rules a formation teardown deletes alongside the agent. */
  excludingPublicIds: ReadonlySet<string>;
}): Promise<{
  generationCount: number;
  traceCount: number;
  acceptedShareCount: number;
  ingestionRuleCount: number;
}> => {
  const { agent } = args;
  const own = { agentId: agent.id as number, projectId: agent.projectId };
  const [generationCount, traceCount, acceptedShareCount, ingestionRuleCount] =
    await Promise.all([
      db.Generation.count({ where: own }),
      db.Trace.count({ where: own }),
      countAcceptedShares({
        resourceType: 'agent',
        resourceId: agent.publicId,
      }),
      countConverterRules({
        converter: { agentId: own.agentId },
        projectId: own.projectId,
        excludingPublicIds: args.excludingPublicIds,
      }),
    ]);
  return {
    generationCount,
    traceCount,
    acceptedShareCount,
    ingestionRuleCount,
  };
};

const hasDependents = (counts: Record<string, number>): boolean => {
  return Object.values(counts).some((count) => {
    return count > 0;
  });
};

/**
 * Why an unforced `deleteAgent` would refuse, or `null` when it would succeed.
 *
 * Exported so a caller that deletes an agent as one step of a larger, ordered
 * teardown — formation stack deletion — can learn the answer *before* it starts
 * destroying anything. Reaching the refusal by attempting the delete is too
 * late there: the resources ordered ahead of the agent are already gone by then,
 * leaving a partial teardown.
 *
 * The count logic is shared with `deleteAgent` rather than restated, so the
 * pre-flight can never disagree with the delete it predicts.
 */
/**
 * Deciders are configuration that names the agent, so unlike generations and
 * traces `force` does not cascade them: deleting the agent would take away the
 * judge their decisions were answered by.
 */
const assertNoDeciders = async (args: {
  agentId: number;
  publicId: string;
}): Promise<void> => {
  const deciderCount = await countBackendDeciders({
    backend: { agentId: args.agentId },
    excludingPublicIds: new Set(),
  });
  if (deciderCount === 0) return;
  throw new DomainError(
    'AGENT_HAS_DEPENDENTS',
    `Agent '${args.publicId}' is the agent of ${String(deciderCount)} decider(s), which block its deletion.`,
    { decider_count: deciderCount }
  );
};

export const findAgentDeletionBlocker = async (args: {
  projectIds?: number[];
  id: string;
  /** Physical ids deleted alongside the agent; a decider among them blocks nothing. */
  alsoDeleting: ReadonlySet<string>;
}): Promise<StoredError | null> => {
  const agent = await agents.getByPublicId(args);
  const deciderCount = await countBackendDeciders({
    backend: { agentId: agent.id as number },
    excludingPublicIds: args.alsoDeleting,
  });
  if (deciderCount > 0) {
    return {
      code: 'AGENT_HAS_DEPENDENTS',
      message: `Agent '${args.id}' is the agent of ${String(deciderCount)} decider(s), so it cannot be deleted.`,
      meta: { decider_count: deciderCount },
    };
  }
  const counts = await countAgentDependents({
    agent,
    excludingPublicIds: args.alsoDeleting,
  });
  if (!hasDependents(counts)) return null;

  return {
    code: 'AGENT_HAS_DEPENDENTS',
    message:
      `Agent '${args.id}' has ${String(counts.generationCount)} dependent generation(s), ` +
      `${String(counts.traceCount)} trace(s), ${String(counts.acceptedShareCount)} accepted ` +
      `share(s) and ${String(counts.ingestionRuleCount)} ingestion rule(s), so it cannot be deleted.`,
  };
};

export const deleteAgent = async (args: {
  projectIds?: number[];
  id: string;
  force?: boolean;
}): Promise<void> => {
  log('deleteAgent: id=%s force=%s', args.id, Boolean(args.force));

  const agent = await agents.getByPublicId(args);

  const agentId = agent.id as number;

  await assertNoDeciders({ agentId, publicId: args.id });

  const counts = await countAgentDependents({
    agent,
    excludingPublicIds: new Set(),
  });
  const { generationCount, traceCount } = counts;

  if (!args.force && hasDependents(counts)) {
    throw new DomainError(
      'AGENT_HAS_DEPENDENTS',
      `Agent '${args.id}' has dependent generations, traces, accepted shares or ingestion rules and cannot be deleted without force=true.`,
      {
        generation_count: generationCount,
        trace_count: traceCount,
        accepted_share_count: counts.acceptedShareCount,
        ingestion_rule_count: counts.ingestionRuleCount,
      }
    );
  }

  // Mapped before the delete: the event carries the agent as it stood.
  const record = redactAgentToolSecrets(mapAgent(agent));

  await revokeResourceShares({ resourceType: 'agent', resourceId: args.id });

  if (generationCount > 0 || traceCount > 0) {
    log(
      'deleteAgent: force-cascading id=%s generations=%d traces=%d',
      args.id,
      generationCount,
      traceCount
    );

    await forceDeleteAgentWithDependents({ agent, agentId });
  } else {
    // Archived configs are owned by the agent, so they go first (the FK is
    // RESTRICT); Actor.agentId is cleared automatically by the DB via
    // onDelete: 'SET NULL' on its own FK.
    await db.AgentVersion.destroy({ where: { agentId } });
    await destroyOwnSessions({ agent });
    await agent.destroy();
  }

  emitResourceEvent({
    type: 'agents.deleted',
    projectId: agent.projectId,
    resourceType: 'agent',
    resourceId: args.id,
    data: record,
  });
};
