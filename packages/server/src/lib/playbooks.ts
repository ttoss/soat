import createDebug from 'debug';

import { db } from '../db';
import { DomainError } from '../errors';
import type { IsAllowedFn } from '../middleware/authProjectResolvers';
import { type Page, paginatedList } from './pagination';
import { autoUpgradePlaybookCases } from './playbookAutoUpgrade';
import type { PlaybookDefinition } from './playbookDefinition';
import {
  assertWriterCanRun,
  executorReferenceProblems,
} from './playbookStarts';
import {
  playbookDependents,
  playbookUpstreamProblems,
} from './playbookUpstreams';
import {
  type PlaybookDefinitionProblem,
  validatePlaybookDefinition,
} from './playbookValidation';
import {
  buildPlaybookConfigSnapshot,
  playbookVersionStore,
} from './playbookVersionSnapshot';
import {
  parsePlaybookDefinition,
  throwPlaybookDefinitionProblems,
} from './playbookWire';
import { projectScopeWhere } from './projectScope';
import { makeResourceAccessor } from './resourceAccessor';
import { toResourceRef } from './resourceVersions';
import { rowSrn } from './srnNames';
import type { OwnStoredError, StoredError } from './storedError';
import type { VersionedWrite } from './writePrecondition';
import type { Writer } from './writerRule';

const log = createDebug('naturali-engine:playbooks');

export type PlaybookRow = InstanceType<(typeof db)['Playbook']> & {
  project: { publicId: string };
};

const playbookIncludes = () => {
  return [{ model: db.Project, as: 'project' }];
};

export const playbooks = makeResourceAccessor<PlaybookRow>({
  model: () => {
    return db.Playbook;
  },
  includes: playbookIncludes,
  label: 'Playbook',
});

export const mapPlaybook = (row: PlaybookRow) => {
  return {
    id: row.publicId,
    srn: rowSrn({ type: 'playbook', row }),
    project_id: row.project.publicId,
    name: row.name,
    description: row.description,
    version: row.version,
    definition: row.definition,
    policy_ids: row.policyIds ?? [],
    auto_upgrade: row.autoUpgrade,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
};

export type MappedPlaybook = ReturnType<typeof mapPlaybook>;

const validateName = (name: unknown): string => {
  if (typeof name !== 'string' || name.trim() === '') {
    throw new DomainError(
      'VALIDATION_FAILED',
      'name is required and must be a non-empty string.'
    );
  }
  return name;
};

/** The spec's type check has already refused anything but a string or null. */
const readDescription = (description: unknown): string | null => {
  return typeof description === 'string' ? description : null;
};

const assertNameAvailable = async (args: {
  projectId: number;
  name: string;
  excludeId?: number;
}): Promise<void> => {
  const existing = await db.Playbook.findOne({
    where: { projectId: args.projectId, name: args.name },
    attributes: ['id'],
  });
  if (!existing || existing.id === args.excludeId) return;
  throw new DomainError(
    'NAME_CONFLICT',
    `A playbook named '${args.name}' already exists in this project.`,
    { name: args.name }
  );
};

/**
 * Parses and validates a definition from the wire, its upstreams against the
 * project's playbooks; throws on any problem.
 */
const readDefinition = async (args: {
  definition: unknown;
  projectId: number;
  playbookId?: string;
}): Promise<PlaybookDefinition> => {
  const parsed = parsePlaybookDefinition({ definition: args.definition });
  throwPlaybookDefinitionProblems([
    ...validatePlaybookDefinition({ definition: parsed }),
    ...(await playbookUpstreamProblems({ ...args, definition: parsed })),
  ]);
  return parsed;
};

/**
 * What a write of `definition` would be told, without writing. A shape error
 * still throws: there is no graph to report on until the shape is read. The
 * upstreams and executors are checked only in a named `project`, as the
 * caller would author them there; `playbookId`, the playbook an update would
 * rewrite, must be one of its playbooks. The executors are checked against
 * `policyIds`, else that playbook's own; with neither, the grant is unchecked.
 */
export const validatePlaybook = async (args: {
  definition: unknown;
  project?: { id: number; publicId: string; isAllowed: IsAllowedFn };
  playbookId?: string;
  policyIds?: string[];
}): Promise<{ valid: boolean; problems: PlaybookDefinitionProblem[] }> => {
  const { project } = args;
  log('validatePlaybook: projectId=%s', project?.publicId);
  const definition = parsePlaybookDefinition({ definition: args.definition });
  const problems = validatePlaybookDefinition({ definition });
  if (project !== undefined) {
    let policyIds: string[] | null | undefined = args.policyIds;
    if (args.playbookId !== undefined) {
      const playbook = await playbooks.getByPublicId({
        id: args.playbookId,
        projectIds: [project.id],
      });
      policyIds ??= playbook.policyIds;
    }
    problems.push(
      ...(await playbookUpstreamProblems({
        definition,
        projectId: project.id,
        playbookId: args.playbookId,
      })),
      ...(await executorReferenceProblems({
        definition,
        policyIds,
        projectId: project.id,
        projectPublicId: project.publicId,
        isAllowed: project.isAllowed,
      }))
    );
  }
  return { valid: problems.length === 0, problems };
};

export const createPlaybook = async (
  args: {
    projectId: number;
    name: unknown;
    description?: unknown;
    definition: unknown;
    policyIds: string[] | null | undefined;
    autoUpgrade?: boolean;
    writer: Writer;
  } & VersionedWrite
): Promise<MappedPlaybook> => {
  log('createPlaybook: projectId=%d', args.projectId);

  const name = validateName(args.name);
  const description = readDescription(args.description);
  const definition = await readDefinition({
    definition: args.definition,
    projectId: args.projectId,
  });
  await assertNameAvailable({ projectId: args.projectId, name });
  const project = await db.Project.findByPk(args.projectId, {
    attributes: ['publicId'],
  });
  await assertWriterCanRun({
    definition,
    policyIds: args.policyIds,
    projectId: args.projectId,
    projectPublicId: project!.publicId as string,
    writer: args.writer,
  });

  const playbook = await db.Playbook.create({
    projectId: args.projectId,
    name,
    description,
    version: 1,
    definition,
    policyIds: args.policyIds,
    autoUpgrade: args.autoUpgrade ?? false,
  });
  const mapped = mapPlaybook(await playbooks.reload(playbook));

  // Version 1 is archived on create, so the first case has a pinned
  // definition to resolve.
  await playbookVersionStore.writeVersion({
    resourceDbId: playbook.id as number,
    version: 1,
    config: buildPlaybookConfigSnapshot(mapped),
    label: args.versionLabel,
    createdBy: args.createdBy,
  });

  log('createPlaybook: created id=%s', playbook.publicId);
  return mapped;
};

export const listPlaybooks = async (args: {
  projectIds?: number[];
  limit?: number;
  cursor?: string;
}): Promise<Page<MappedPlaybook>> => {
  log('listPlaybooks: projectIds=%o', args.projectIds);
  const where: Record<string, unknown> = {};
  Object.assign(where, projectScopeWhere({ projectIds: args.projectIds }));

  return paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: { projectIds: args.projectIds },
    where,
    order: [['createdAt', 'DESC']],
    query: ({ where: pageWhere, limit, order }) => {
      return db.Playbook.findAll({
        where: pageWhere,
        include: playbookIncludes(),
        order,
        limit,
      });
    },
    map: (row) => {
      return mapPlaybook(row as PlaybookRow);
    },
  });
};

export const getPlaybook = async (args: {
  projectIds?: number[];
  id: string;
}): Promise<MappedPlaybook> => {
  log('getPlaybook: id=%s', args.id);
  return mapPlaybook(await playbooks.getByPublicId(args));
};

export const updatePlaybook = async (
  args: {
    projectIds?: number[];
    id: string;
    name?: unknown;
    description?: unknown;
    definition?: unknown;
    policyIds?: string[] | null;
    autoUpgrade?: boolean;
    writer: Writer;
  } & VersionedWrite
): Promise<MappedPlaybook> => {
  log('updatePlaybook: id=%s', args.id);

  const playbook = await playbooks.getByPublicId({
    projectIds: args.projectIds,
    id: args.id,
  });
  const definition =
    args.definition === undefined
      ? undefined
      : await readDefinition({
          definition: args.definition,
          projectId: playbook.projectId,
          playbookId: playbook.publicId,
        });
  await assertWriterCanRun({
    definition:
      definition ??
      parsePlaybookDefinition({
        definition: playbook.definition,
      }),
    policyIds:
      args.policyIds === undefined ? playbook.policyIds : args.policyIds,
    projectId: playbook.projectId,
    projectPublicId: playbook.project.publicId,
    writer: args.writer,
  });

  // `save` mutates the instance in place, so this one reference yields both the
  // pre- and post-write definition.
  const before = buildPlaybookConfigSnapshot(mapPlaybook(playbook));
  if (args.name !== undefined) {
    const name = validateName(args.name);
    await assertNameAvailable({
      projectId: playbook.projectId,
      name,
      excludeId: playbook.id as number,
    });
    playbook.name = name;
  }
  if (args.description !== undefined) {
    playbook.description = readDescription(args.description);
  }
  if (definition !== undefined) playbook.definition = definition;
  if (args.policyIds !== undefined) playbook.policyIds = args.policyIds;
  if (args.autoUpgrade !== undefined) playbook.autoUpgrade = args.autoUpgrade;

  // Only a changed definition or grant bumps the version; a rename or an
  // identical rewrite leaves it where it is.
  const previousVersion = playbook.version;
  await playbookVersionStore.commitConfigChange({
    resource: toResourceRef(playbook),
    expectedVersion: args.expectedVersion,
    before,
    label: args.versionLabel,
    createdBy: args.createdBy,
    applyWrite: async ({ transaction }) => {
      await playbook.save({ transaction });
      return {
        row: playbook,
        after: buildPlaybookConfigSnapshot(mapPlaybook(playbook)),
      };
    },
  });

  const updated = await playbooks.reload(playbook);
  await autoUpgradePlaybookCases({
    playbook: updated,
    previousVersion,
    createdBy: args.createdBy,
  });
  return mapPlaybook(updated);
};

const casesOf = (playbook: PlaybookRow): Promise<number> => {
  return db.PlaybookCase.count({
    where: { playbookId: playbook.id as number },
  });
};

/**
 * Why deleting the playbook would refuse, or `null` when it would not: it has
 * cases, or another playbook's current definition declares it an upstream.
 */
const deletionBlocker = async (
  playbook: PlaybookRow
): Promise<OwnStoredError | null> => {
  const cases = await casesOf(playbook);
  if (cases > 0) {
    return {
      code: 'PLAYBOOK_HAS_CASES',
      message: `Playbook '${playbook.publicId}' has ${cases} case(s) and cannot be deleted.`,
      meta: { cases },
    };
  }
  const dependents = await playbookDependents({
    projectId: playbook.projectId,
    publicId: playbook.publicId,
  });
  if (dependents.length > 0) {
    return {
      code: 'PLAYBOOK_HAS_DEPENDENTS',
      message: `Playbook '${playbook.publicId}' is an upstream of ${dependents.length} playbook(s) and cannot be deleted.`,
      meta: { playbooks: dependents },
    };
  }
  return null;
};

export const findPlaybookDeletionBlocker = async (args: {
  id: string;
}): Promise<StoredError | null> => {
  log('findPlaybookDeletionBlocker: id=%s', args.id);
  return deletionBlocker(await playbooks.getByPublicId(args));
};

export const deletePlaybook = async (args: {
  projectIds?: number[];
  id: string;
}): Promise<void> => {
  log('deletePlaybook: id=%s', args.id);
  const playbook = await playbooks.getByPublicId(args);

  const blocker = await deletionBlocker(playbook);
  if (blocker) {
    throw new DomainError(blocker.code, blocker.message, blocker.meta);
  }

  await db.sequelize.transaction(async (transaction) => {
    await playbookVersionStore.deleteVersions({
      resourceDbId: playbook.id as number,
      transaction,
    });
    await playbook.destroy({ transaction });
  });
};
