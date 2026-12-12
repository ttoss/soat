import createDebug from 'debug';

import { db } from '../db';
import { DomainError } from '../errors';
import type { DeciderAgentRow } from './deciderAgent';
import {
  answererOf,
  answererStarts,
  resolveAnswerer,
  type ResolvedAnswerer,
} from './deciderAnswerer';
import {
  type DeciderEscalation,
  parseDeciderEscalation,
} from './deciderEscalation';
import {
  type DeciderQuestions,
  parseDeciderQuestions,
} from './deciderQuestions';
import type { DeciderToolRow } from './deciderTool';
import {
  buildDeciderConfigSnapshot,
  deciderVersionStore,
} from './deciderVersionSnapshot';
import { announceDecision, expireDeciderPending } from './decisionRecord';
import { type Page, paginatedList } from './pagination';
import { projectScopeWhere } from './projectScope';
import { makeResourceAccessor } from './resourceAccessor';
import { toResourceRef } from './resourceVersions';
import { rowSrn } from './srnNames';
import type { VersionedWrite } from './writePrecondition';
import { assertWriterHolds, type Writer } from './writerRule';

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
    answerer: answererOf(row),
    version: row.version,
    questions: row.questions,
    escalation: row.escalation,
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

/** Holds the writer to the answerer the decider starts and the grant it runs under. */
const assertWriterStartsAnswerer = (args: {
  writer: Writer;
  projectId: number;
  answerer: { agent: DeciderAgentRow | null; tool: DeciderToolRow | null };
  policyIds: string[] | null | undefined;
}): Promise<unknown> => {
  return assertWriterHolds({
    carrier: 'deciders',
    writer: args.writer,
    projectId: args.projectId,
    carried: {
      policyIds: args.policyIds,
      actions: answererStarts(args.answerer),
    },
  });
};

export const createDecider = async (
  args: {
    projectId: number;
    name: unknown;
    description?: unknown;
    answerer: unknown;
    escalation?: unknown;
    questions: unknown;
    policyIds: string[] | null | undefined;
    writer: Writer;
  } & VersionedWrite
): Promise<MappedDecider> => {
  log('createDecider: projectId=%d', args.projectId);

  const name = validateName(args.name);
  const description = validateDescription(args.description);
  const questions = parseDeciderQuestions(args.questions);
  const answerer = await resolveAnswerer(args);
  const escalation = parseDeciderEscalation({
    escalation: args.escalation,
    answererType: answerer.type,
  });
  await assertWriterStartsAnswerer({
    writer: args.writer,
    projectId: args.projectId,
    answerer,
    policyIds: args.policyIds,
  });
  await assertNameAvailable({ projectId: args.projectId, name });

  const decider = await db.Decider.create({
    projectId: args.projectId,
    name,
    description,
    agentId: answerer.agent?.id ?? null,
    toolId: answerer.tool?.id ?? null,
    version: 1,
    questions,
    escalation,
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

const applyAnswerer = (decider: DeciderRow, answerer: ResolvedAnswerer) => {
  decider.agentId = (answerer.agent?.id as number | undefined) ?? null;
  decider.agent = answerer.agent;
  decider.toolId = (answerer.tool?.id as number | undefined) ?? null;
  decider.tool = answerer.tool;
};

/**
 * The escalation an update leaves: the one it sends, else the current one,
 * checked against the answerer the update leaves.
 */
const escalationAfter = (args: {
  decider: DeciderRow;
  escalation: unknown;
}): DeciderEscalation | null => {
  return parseDeciderEscalation({
    escalation:
      args.escalation === undefined ? args.decider.escalation : args.escalation,
    answererType: answererOf(args.decider).type,
  });
};

/** Applies the metadata fields of an update to the row, validating each. */
const applyMetadata = async (args: {
  decider: DeciderRow;
  name?: unknown;
  description?: unknown;
  answerer?: unknown;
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
  if (args.answerer !== undefined) {
    applyAnswerer(
      decider,
      await resolveAnswerer({
        projectId: decider.projectId,
        answerer: args.answerer,
      })
    );
  }
};

export const updateDecider = async (
  args: {
    projectIds?: number[];
    id: string;
    name?: unknown;
    description?: unknown;
    answerer?: unknown;
    escalation?: unknown;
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
  const policyIds =
    args.policyIds === undefined ? decider.policyIds : args.policyIds;
  const escalation = escalationAfter({ decider, escalation: args.escalation });
  await assertWriterStartsAnswerer({
    writer: args.writer,
    projectId: decider.projectId,
    answerer: decider,
    policyIds,
  });
  if (questions !== undefined) decider.questions = questions;
  decider.escalation = escalation;
  if (args.policyIds !== undefined) decider.policyIds = args.policyIds;

  // Only a changed question set or escalation bumps the version; a rename, a
  // repoint or an identical rewrite leaves it where it is.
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

  // Decisions name the decider by public id and outlive it; a pending one
  // loses the questions it would be answered against, so it expires.
  const expired = await db.sequelize.transaction(async (transaction) => {
    const settled = await expireDeciderPending({
      deciderPublicId: decider.publicId,
      transaction,
    });
    await deciderVersionStore.deleteVersions({
      resourceDbId: decider.id as number,
      transaction,
    });
    await decider.destroy({ transaction });
    return settled;
  });
  for (const decisionDbId of expired) {
    await announceDecision({ decisionDbId });
  }
};
