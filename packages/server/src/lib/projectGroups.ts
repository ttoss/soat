import { Op } from '@ttoss/postgresdb';
import createDebug from 'debug';

import { db } from '../db';
import { DomainError, notFound } from '../errors';
import type { Transaction } from './dbTransaction';
import { paginatedList } from './pagination';
import { mapProject } from './projects';
import { resourceSrn } from './srnNames';
import { assertWriterHolds, type Writer } from './writerRule';

const log = createDebug('soat:project-groups');

type ProjectGroupRow = InstanceType<(typeof db)['ProjectGroup']>;

const mapProjectGroup = async (group: ProjectGroupRow) => {
  const [owner, projects] = await Promise.all([
    db.User.findByPk(group.ownerUserId, { attributes: ['publicId'] }),
    db.Project.findAll({
      where: { projectGroupId: group.id },
      attributes: ['publicId'],
      order: [['id', 'ASC']],
    }),
  ]);
  return {
    id: group.publicId,
    srn: resourceSrn({ type: 'project_group', id: group.publicId, root: null }),
    name: group.name,
    owner_id: owner?.publicId ?? null,
    policy_ids: group.policyIds,
    control_policy_ids: group.controlPolicyIds,
    project_ids: projects.map((project) => {
      return project.publicId;
    }),
    created_at: group.createdAt,
    updated_at: group.updatedAt,
  };
};

export type ProjectGroupRecord = Awaited<ReturnType<typeof mapProjectGroup>>;

export const projectGroupNotFound = (publicId: string): DomainError => {
  return notFound({ noun: 'Project group', id: publicId });
};

/** The project group named `publicId`, or `RESOURCE_NOT_FOUND`. */
export const findProjectGroup = async (args: {
  publicId: string;
}): Promise<ProjectGroupRow> => {
  const group = await db.ProjectGroup.findOne({
    where: { publicId: args.publicId },
  });
  if (!group) throw projectGroupNotFound(args.publicId);
  return group;
};

const requireName = (name: unknown): string => {
  if (typeof name !== 'string' || name.trim() === '') {
    throw new DomainError('VALIDATION_FAILED', 'name is required', {
      field: 'name',
    });
  }
  return name;
};

/**
 * The control policies stored as written once the writer holds them: global
 * ones only, so nobody but the operator edits them.
 */
const heldControlPolicyIds = async (args: {
  controlPolicyIds: unknown;
  writer: Writer;
}): Promise<string[]> => {
  const policies = await assertWriterHolds({
    carrier: 'projectGroups',
    writer: args.writer,
    projectId: null,
    carried: { policyIds: args.controlPolicyIds as string[] | undefined },
  });
  const rows = await db.Policy.findAll({
    where: {
      id: policies.map((policy) => {
        return policy.id;
      }),
    },
    attributes: ['publicId', 'projectId', 'projectGroupId'],
  });
  const scoped = rows.find((row) => {
    return row.projectId !== null || row.projectGroupId !== null;
  });
  if (scoped) {
    throw new DomainError(
      'VALIDATION_FAILED',
      `control_policy_ids names only global policies; '${scoped.publicId}' belongs to a project or a project group.`,
      { field: 'control_policy_ids' }
    );
  }
  return policies.map((policy) => {
    return policy.publicId;
  });
};

/**
 * The owner's policies once the writer holds them: global ones, the project
 * group's own, or policies of a project in the project group.
 */
const heldPolicyIds = async (args: {
  group: ProjectGroupRow | null;
  policyIds: unknown;
  writer: Writer;
}): Promise<string[]> => {
  const policies = await assertWriterHolds({
    carrier: 'projectGroups',
    writer: args.writer,
    projectId: null,
    projectGroupId: args.group?.id ?? null,
    carried: { policyIds: args.policyIds as string[] | undefined },
  });
  // A project group being created has no projects yet.
  const outside =
    args.group === null &&
    (await db.Policy.findOne({
      where: {
        id: policies.map((policy) => {
          return policy.id;
        }),
        projectId: { [Op.ne]: null },
      },
      attributes: ['publicId'],
    }));
  if (outside) {
    throw new DomainError(
      'POLICY_OUTSIDE_PROJECT',
      `Policy '${outside.publicId}' belongs to a project outside the project group.`,
      { policy_id: outside.publicId }
    );
  }
  return policies.map((policy) => {
    return policy.publicId;
  });
};

export const createProjectGroup = async (args: {
  name: unknown;
  ownerId: unknown;
  policyIds: unknown;
  controlPolicyIds: unknown;
  writer: Writer;
}): Promise<ProjectGroupRecord> => {
  const name = requireName(args.name);
  const owner =
    typeof args.ownerId === 'string'
      ? await db.User.findOne({ where: { publicId: args.ownerId } })
      : null;
  if (!owner) {
    throw new DomainError('VALIDATION_FAILED', 'owner_id must name a user', {
      field: 'owner_id',
    });
  }
  const group = await db.ProjectGroup.create({
    name,
    ownerUserId: owner.id,
    policyIds: await heldPolicyIds({
      group: null,
      policyIds: args.policyIds,
      writer: args.writer,
    }),
    controlPolicyIds: await heldControlPolicyIds({
      controlPolicyIds: args.controlPolicyIds,
      writer: args.writer,
    }),
  });
  log('createProjectGroup: %s owner=%s', group.publicId, owner.publicId);
  return mapProjectGroup(group);
};

export const getProjectGroup = async (args: {
  publicId: string;
}): Promise<ProjectGroupRecord> => {
  return mapProjectGroup(await findProjectGroup(args));
};

/** The public ids of every project group `ownerUserId` owns. */
export const listOwnedProjectGroupPublicIds = async (args: {
  ownerUserId: number;
}): Promise<string[]> => {
  const groups = await db.ProjectGroup.findAll({
    where: { ownerUserId: args.ownerUserId },
    attributes: ['publicId'],
  });
  return groups.map((group) => {
    return group.publicId as string;
  });
};

/** Every group, or the project groups `ownerUserId` owns. */
export const listProjectGroups = async (args: {
  ownerUserId?: number;
  limit?: number;
  cursor?: string;
}) => {
  const where =
    args.ownerUserId === undefined
      ? undefined
      : { ownerUserId: args.ownerUserId };
  return paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: { ownerUserId: args.ownerUserId },
    where,
    order: [['createdAt', 'DESC']],
    query: ({ where: pageWhere, limit, order }) => {
      return db.ProjectGroup.findAll({ where: pageWhere, order, limit });
    },
    map: mapProjectGroup,
  });
};

/**
 * Writes what the body names: `controlPolicyIds` only when the caller is the
 * operator, which the route decides.
 */
export const updateProjectGroup = async (args: {
  group: ProjectGroupRow;
  name?: unknown;
  policyIds?: unknown;
  controlPolicyIds?: unknown;
  writer: Writer;
}): Promise<ProjectGroupRecord> => {
  const updates: Record<string, unknown> = {};
  if (args.name !== undefined) updates.name = requireName(args.name);
  if (args.policyIds !== undefined) {
    updates.policyIds = await heldPolicyIds({
      group: args.group,
      policyIds: args.policyIds,
      writer: args.writer,
    });
  }
  if (args.controlPolicyIds !== undefined) {
    updates.controlPolicyIds = await heldControlPolicyIds({
      controlPolicyIds: args.controlPolicyIds,
      writer: args.writer,
    });
  }
  await args.group.update(updates);
  return mapProjectGroup(args.group);
};

/**
 * Runs `write` in one transaction holding the project group's row: `SHARE` to
 * put a project in it, `UPDATE` to delete it, so no project lands in a project
 * group being deleted. `RESOURCE_NOT_FOUND` once the project group is gone.
 */
const withProjectGroupLocked = <T>(args: {
  group: ProjectGroupRow;
  lock: 'share' | 'update';
  write: (transaction: Transaction) => Promise<T>;
}): Promise<T> => {
  return db.sequelize.transaction(async (transaction) => {
    const held = await db.ProjectGroup.findOne({
      where: { id: args.group.id },
      attributes: ['id'],
      transaction,
      lock:
        args.lock === 'share'
          ? transaction.LOCK.SHARE
          : transaction.LOCK.UPDATE,
    });
    if (!held) throw projectGroupNotFound(args.group.publicId as string);
    return args.write(transaction);
  });
};

/** Deletes a project group holding no project. */
export const deleteProjectGroup = async (args: {
  group: ProjectGroupRow;
}): Promise<void> => {
  await withProjectGroupLocked({
    group: args.group,
    lock: 'update',
    write: async (transaction) => {
      const projects = await db.Project.count({
        where: { projectGroupId: args.group.id },
        transaction,
      });
      if (projects > 0) {
        throw new DomainError(
          'PROJECT_GROUP_HAS_PROJECTS',
          'The project group holds projects.',
          { projects }
        );
      }
      await args.group.destroy({ transaction });
    },
  });
};

const findProject = async (args: {
  publicId: string;
  transaction: Transaction;
}) => {
  const project = await db.Project.findOne({
    where: { publicId: args.publicId },
    transaction: args.transaction,
    lock: args.transaction.LOCK.UPDATE,
  });
  if (!project) throw notFound({ noun: 'Project', id: args.publicId });
  return project;
};

/** Creates a project in the project group. */
export const createProjectGroupProject = async (args: {
  group: ProjectGroupRow;
  name: unknown;
}) => {
  const name = requireName(args.name);
  const project = await withProjectGroupLocked({
    group: args.group,
    lock: 'share',
    write: (transaction) => {
      return db.Project.create(
        { name, projectGroupId: args.group.id },
        { transaction }
      );
    },
  });
  return mapProject(project);
};

/**
 * Moves a project into the project group, out of any other it was in, in one
 * write: no read sees it in two project groups or, mid-move, in none.
 */
export const addProjectGroupProject = async (args: {
  group: ProjectGroupRow;
  projectPublicId: string;
}): Promise<void> => {
  await withProjectGroupLocked({
    group: args.group,
    lock: 'share',
    write: async (transaction) => {
      const project = await findProject({
        publicId: args.projectPublicId,
        transaction,
      });
      await project.update({ projectGroupId: args.group.id }, { transaction });
    },
  });
};

/** Takes a project of the project group out of it; one it is not in is `404`. */
export const removeProjectGroupProject = async (args: {
  group: ProjectGroupRow;
  projectPublicId: string;
}): Promise<void> => {
  await db.sequelize.transaction(async (transaction) => {
    const project = await findProject({
      publicId: args.projectPublicId,
      transaction,
    });
    if (project.projectGroupId !== args.group.id) {
      throw notFound({ noun: 'Project', id: args.projectPublicId });
    }
    await project.update({ projectGroupId: null }, { transaction });
  });
};
