import createDebug from 'debug';

import { db } from '../db';
import { DomainError } from '../errors';
import {
  assertDeciderAgentToolLess,
  type DeciderAgentRow,
  findDeciderAgent,
} from './deciderAgent';
import {
  type DeciderQuestions,
  parseDeciderQuestions,
} from './deciderQuestions';
import {
  assertDeciderToolCallable,
  type DeciderToolRow,
  findDeciderTool,
} from './deciderTool';
import {
  buildDeciderConfigSnapshot,
  deciderVersionStore,
} from './deciderVersionSnapshot';
import { type Page, paginatedList } from './pagination';
import { projectScopeWhere } from './projectScope';
import { makeResourceAccessor } from './resourceAccessor';
import { toResourceRef } from './resourceVersions';
import { rowSrn } from './srnNames';
import type { VersionedWrite } from './writePrecondition';
import {
  assertWriterHolds,
  type CarriedAction,
  startOf,
  type Writer,
} from './writerRule';

const log = createDebug('naturali-engine:deciders');

export type DeciderRow = InstanceType<(typeof db)['Decider']> & {
  project: { publicId: string };
  agent: DeciderAgentRow | null;
  tool: DeciderToolRow | null;
};

const deciderIncludes = () => {
  return [
    { model: db.Project, as: 'project' },
    { model: db.Agent, as: 'agent' },
    { model: db.Tool, as: 'tool' },
  ];
};

export const deciders = makeResourceAccessor<DeciderRow>({
  model: () => {
    return db.Decider;
  },
  includes: deciderIncludes,
  label: 'Decider',
});

/** The stored question set, as it was validated on write. */
export const deciderQuestionsOf = (row: DeciderRow): DeciderQuestions => {
  return parseDeciderQuestions(row.questions);
};

export const mapDecider = (row: DeciderRow) => {
  return {
    id: row.publicId,
    srn: rowSrn({ type: 'decider', row }),
    project_id: row.project.publicId,
    name: row.name,
    description: row.description,
    agent_id: row.agent?.publicId ?? null,
    tool_id: row.tool?.publicId ?? null,
    version: row.version,
    questions: row.questions,
    policy_ids: row.policyIds ?? [],
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
};

export type MappedDecider = ReturnType<typeof mapDecider>;

const validateName = (name: unknown): string => {
  if (typeof name !== 'string' || name.trim() === '') {
    throw new DomainError(
      'VALIDATION_FAILED',
      'name is required and must be a non-empty string.'
    );
  }
  return name;
};

const validateDescription = (description: unknown): string | null => {
  if (description === undefined || description === null) return null;
  if (typeof description !== 'string') {
    throw new DomainError('VALIDATION_FAILED', 'description must be a string.');
  }
  return description;
};

const assertNameAvailable = async (args: {
  projectId: number;
  name: string;
  excludeId?: number;
}): Promise<void> => {
  const existing = await db.Decider.findOne({
    where: { projectId: args.projectId, name: args.name },
    attributes: ['id'],
  });
  if (!existing || existing.id === args.excludeId) return;
  throw new DomainError(
    'NAME_CONFLICT',
    `A decider named '${args.name}' already exists in this project.`,
    { name: args.name }
  );
};

type DeciderBackend =
  | { agent: DeciderAgentRow; tool: null }
  | { agent: null; tool: DeciderToolRow };

/**
 * Why a write's backend fields are unusable, or null. Naming both is always
 * refused; naming neither only on a create, since an update that names no
 * backend keeps the current one. Shared by the route and the formation module.
 */
export const deciderBackendNamingError = (args: {
  namesAgent: boolean;
  namesTool: boolean;
  forUpdate: boolean;
}): string | null => {
  if (args.namesAgent && args.namesTool) {
    return 'Name exactly one of agent_id and tool_id, not both.';
  }
  if (!args.namesAgent && !args.namesTool && !args.forUpdate) {
    return 'Name exactly one of agent_id and tool_id.';
  }
  return null;
};

/**
 * The one backend a decider write or an inline decision names: a tool-less
 * agent or a callable tool, in the project.
 */
export const resolveDeciderBackend = async (args: {
  projectId: number;
  agentId?: unknown;
  toolId?: unknown;
}): Promise<DeciderBackend> => {
  // `null` names nothing: a write clearing one backend names the other.
  const namesAgent = args.agentId != null;
  const namingError = deciderBackendNamingError({
    namesAgent,
    namesTool: args.toolId != null,
    forUpdate: false,
  });
  if (namingError) throw new DomainError('VALIDATION_FAILED', namingError);
  if (namesAgent) {
    const agent = await findDeciderAgent({
      projectId: args.projectId,
      agentPublicId: args.agentId,
    });
    assertDeciderAgentToolLess(agent);
    return { agent, tool: null };
  }
  const tool = await findDeciderTool({
    projectId: args.projectId,
    toolPublicId: args.toolId,
  });
  assertDeciderToolCallable(tool);
  return { agent: null, tool };
};

/** What answering through the backend starts. */
export const deciderStarts = (args: {
  agent: { publicId: string } | null;
  tool: { publicId: string } | null;
}): CarriedAction[] => {
  return args.agent
    ? [startOf({ type: 'agent', id: args.agent.publicId })]
    : [startOf({ type: 'tool', id: args.tool!.publicId })];
};

/** Holds the writer to the backend the decider starts and the grant it runs under. */
const assertWriterStartsBackend = (args: {
  writer: Writer;
  projectId: number;
  backend: { agent: DeciderAgentRow | null; tool: DeciderToolRow | null };
  policyIds: string[] | null | undefined;
}): Promise<unknown> => {
  const { agent, tool } = args.backend;
  return assertWriterHolds({
    carrier: 'deciders',
    writer: args.writer,
    projectId: args.projectId,
    carried: {
      policyIds: args.policyIds,
      actions: deciderStarts({ agent, tool }),
    },
  });
};

export const createDecider = async (
  args: {
    projectId: number;
    name: unknown;
    description?: unknown;
    agentId?: unknown;
    toolId?: unknown;
    questions: unknown;
    policyIds: string[] | null | undefined;
    writer: Writer;
  } & VersionedWrite
): Promise<MappedDecider> => {
  log('createDecider: projectId=%d', args.projectId);

  const name = validateName(args.name);
  const description = validateDescription(args.description);
  const questions = parseDeciderQuestions(args.questions);
  const backend = await resolveDeciderBackend(args);
  await assertWriterStartsBackend({
    writer: args.writer,
    projectId: args.projectId,
    backend,
    policyIds: args.policyIds,
  });
  await assertNameAvailable({ projectId: args.projectId, name });

  const decider = await db.Decider.create({
    projectId: args.projectId,
    name,
    description,
    agentId: backend.agent?.id ?? null,
    toolId: backend.tool?.id ?? null,
    version: 1,
    questions,
    policyIds: args.policyIds,
  });
  const mapped = mapDecider(await deciders.reload(decider));

  // Version 1 is archived on create, so the criteria behind the first decision
  // are as readable as those behind any later one.
  await deciderVersionStore.writeVersion({
    resourceDbId: decider.id as number,
    version: 1,
    config: buildDeciderConfigSnapshot(mapped),
    label: args.versionLabel,
    createdBy: args.createdBy,
  });

  log('createDecider: created id=%s', decider.publicId);
  return mapped;
};

export const listDeciders = async (args: {
  projectIds?: number[];
  limit?: number;
  cursor?: string;
}): Promise<Page<MappedDecider>> => {
  log('listDeciders: projectIds=%o', args.projectIds);
  const where: Record<string, unknown> = {};
  Object.assign(where, projectScopeWhere({ projectIds: args.projectIds }));

  return paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: {
      projectIds: args.projectIds,
    },
    where,
    order: [['createdAt', 'DESC']],
    query: ({ where: pageWhere, limit, order }) => {
      return db.Decider.findAll({
        where: pageWhere,
        include: deciderIncludes(),
        order,
        limit,
      });
    },
    map: (row) => {
      return mapDecider(row as DeciderRow);
    },
  });
};

export const getDecider = async (args: {
  projectIds?: number[];
  id: string;
}): Promise<MappedDecider> => {
  log('getDecider: id=%s', args.id);
  return mapDecider(await deciders.getByPublicId(args));
};

/** Applies the metadata fields of an update to the row, validating each. */
const applyMetadata = async (args: {
  decider: DeciderRow;
  name?: unknown;
  description?: unknown;
  agentId?: unknown;
  toolId?: unknown;
}): Promise<void> => {
  const { decider } = args;
  if (args.name !== undefined) {
    const name = validateName(args.name);
    await assertNameAvailable({
      projectId: decider.projectId,
      name,
      excludeId: decider.id as number,
    });
    decider.name = name;
  }
  if (args.description !== undefined) {
    decider.description = validateDescription(args.description);
  }
  if (args.agentId !== undefined || args.toolId !== undefined) {
    // Naming one backend replaces the other.
    const backend = await resolveDeciderBackend({
      projectId: decider.projectId,
      agentId: args.agentId,
      toolId: args.toolId,
    });
    decider.agentId = (backend.agent?.id as number | undefined) ?? null;
    decider.agent = backend.agent;
    decider.toolId = (backend.tool?.id as number | undefined) ?? null;
    decider.tool = backend.tool;
  }
};

export const updateDecider = async (
  args: {
    projectIds?: number[];
    id: string;
    name?: unknown;
    description?: unknown;
    agentId?: unknown;
    toolId?: unknown;
    questions?: unknown;
    policyIds?: string[] | null;
    writer: Writer;
  } & VersionedWrite
): Promise<MappedDecider> => {
  log('updateDecider: id=%s', args.id);

  const decider = await deciders.getByPublicId({
    projectIds: args.projectIds,
    id: args.id,
  });
  const questions =
    args.questions === undefined
      ? undefined
      : parseDeciderQuestions(args.questions);

  // `save` mutates the instance in place, so this one reference yields both the
  // pre- and post-write question set.
  const before = buildDeciderConfigSnapshot(mapDecider(decider));
  await applyMetadata({ decider, ...args });
  await assertWriterStartsBackend({
    writer: args.writer,
    projectId: decider.projectId,
    backend: decider,
    policyIds:
      args.policyIds === undefined ? decider.policyIds : args.policyIds,
  });
  if (questions !== undefined) decider.questions = questions;
  if (args.policyIds !== undefined) decider.policyIds = args.policyIds;

  // Only a changed question set bumps the version; a rename, a repoint or an
  // identical rewrite leaves it where it is.
  await deciderVersionStore.commitConfigChange({
    resource: toResourceRef(decider),
    expectedVersion: args.expectedVersion,
    before,
    label: args.versionLabel,
    createdBy: args.createdBy,
    applyWrite: async ({ transaction }) => {
      await decider.save({ transaction });
      return {
        row: decider,
        after: buildDeciderConfigSnapshot(mapDecider(decider)),
      };
    },
  });

  return mapDecider(await deciders.reload(decider));
};

export const deleteDecider = async (args: {
  projectIds?: number[];
  id: string;
}): Promise<void> => {
  log('deleteDecider: id=%s', args.id);
  const decider = await deciders.getByPublicId(args);

  // Decisions name the decider by public id and outlive it.
  await db.sequelize.transaction(async (transaction) => {
    await deciderVersionStore.deleteVersions({
      resourceDbId: decider.id as number,
      transaction,
    });
    await decider.destroy({ transaction });
  });
};
