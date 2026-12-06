import { Op } from '@ttoss/postgresdb';
import createDebug from 'debug';

import { db } from '../db';
import { DomainError, notFound } from '../errors';
import type { Transaction } from './dbTransaction';
import { paginatedList } from './pagination';
import { mapProject } from './projects';
import { resourceSrn } from './srnNames';
import { assertWriterHolds, type Writer } from './writerRule';

const log = createDebug('naturali-engine:organizations');

type OrganizationRow = InstanceType<(typeof db)['Organization']>;

const mapOrganization = async (group: OrganizationRow) => {
  const [owner, projects] = await Promise.all([
    db.User.findByPk(group.ownerUserId, { attributes: ['publicId'] }),
    db.Project.findAll({
      where: { organizationId: group.id },
      attributes: ['publicId'],
      order: [['id', 'ASC']],
    }),
  ]);
  return {
    id: group.publicId,
    srn: resourceSrn({ type: 'organization', id: group.publicId, root: null }),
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

export type OrganizationRecord = Awaited<ReturnType<typeof mapOrganization>>;

export const organizationNotFound = (publicId: string): DomainError => {
  return notFound({ noun: 'Organization', id: publicId });
};

/** The organization named `publicId`, or `RESOURCE_NOT_FOUND`. */
export const findOrganization = async (args: {
  publicId: string;
}): Promise<OrganizationRow> => {
  const group = await db.Organization.findOne({
    where: { publicId: args.publicId },
  });
  if (!group) throw organizationNotFound(args.publicId);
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
    carrier: 'organizations',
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
    attributes: ['publicId', 'projectId', 'organizationId'],
  });
  const scoped = rows.find((row) => {
    return row.projectId !== null || row.organizationId !== null;
  });
  if (scoped) {
    throw new DomainError(
      'VALIDATION_FAILED',
      `control_policy_ids names only global policies; '${scoped.publicId}' belongs to a project or an organization.`,
      { field: 'control_policy_ids' }
    );
  }
  return policies.map((policy) => {
    return policy.publicId;
  });
};

/**
 * The owner's policies once the writer holds them: global ones, the project
 * organization's own, or policies of a project in the organization.
 */
const heldPolicyIds = async (args: {
  group: OrganizationRow | null;
  policyIds: unknown;
  writer: Writer;
}): Promise<string[]> => {
  const policies = await assertWriterHolds({
    carrier: 'organizations',
    writer: args.writer,
    projectId: null,
    organizationId: args.group?.id ?? null,
    carried: { policyIds: args.policyIds as string[] | undefined },
  });
  // An organization being created has no projects yet.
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
      `Policy '${outside.publicId}' belongs to a project outside the organization.`,
      { policy_id: outside.publicId }
    );
  }
  return policies.map((policy) => {
    return policy.publicId;
  });
};

export const createOrganization = async (args: {
  name: unknown;
  ownerId: unknown;
  policyIds: unknown;
  controlPolicyIds: unknown;
  writer: Writer;
}): Promise<OrganizationRecord> => {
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
  const group = await db.Organization.create({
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
  log('createOrganization: %s owner=%s', group.publicId, owner.publicId);
  return mapOrganization(group);
};

export const getOrganization = async (args: {
  publicId: string;
}): Promise<OrganizationRecord> => {
  return mapOrganization(await findOrganization(args));
};

/** The public ids of every organization `ownerUserId` owns. */
export const listOwnedOrganizationPublicIds = async (args: {
  ownerUserId: number;
}): Promise<string[]> => {
  const groups = await db.Organization.findAll({
    where: { ownerUserId: args.ownerUserId },
    attributes: ['publicId'],
  });
  return groups.map((group) => {
    return group.publicId as string;
  });
};

/** Every group, or the organizations `ownerUserId` owns. */
export const listOrganizations = async (args: {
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
      return db.Organization.findAll({ where: pageWhere, order, limit });
    },
    map: mapOrganization,
  });
};

/**
 * Writes what the body names: `controlPolicyIds` only when the caller is the
 * operator, which the route decides.
 */
export const updateOrganization = async (args: {
  group: OrganizationRow;
  name?: unknown;
  policyIds?: unknown;
  controlPolicyIds?: unknown;
  writer: Writer;
}): Promise<OrganizationRecord> => {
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
  return mapOrganization(args.group);
};

/**
 * Runs `write` in one transaction holding the organization's row: `SHARE` to
 * put a project in it, `UPDATE` to delete it, so no project lands in an
 * organization being deleted. `RESOURCE_NOT_FOUND` once the organization is gone.
 */
const withOrganizationLocked = <T>(args: {
  group: OrganizationRow;
  lock: 'share' | 'update';
  write: (transaction: Transaction) => Promise<T>;
}): Promise<T> => {
  return db.sequelize.transaction(async (transaction) => {
    const held = await db.Organization.findOne({
      where: { id: args.group.id },
      attributes: ['id'],
      transaction,
      lock:
        args.lock === 'share'
          ? transaction.LOCK.SHARE
          : transaction.LOCK.UPDATE,
    });
    if (!held) throw organizationNotFound(args.group.publicId as string);
    return args.write(transaction);
  });
};

/** Deletes an organization holding no project. */
export const deleteOrganization = async (args: {
  group: OrganizationRow;
}): Promise<void> => {
  await withOrganizationLocked({
    group: args.group,
    lock: 'update',
    write: async (transaction) => {
      const projects = await db.Project.count({
        where: { organizationId: args.group.id },
        transaction,
      });
      if (projects > 0) {
        throw new DomainError(
          'ORGANIZATION_HAS_PROJECTS',
          'The organization holds projects.',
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

/** Creates a project in the organization. */
export const createOrganizationProject = async (args: {
  group: OrganizationRow;
  name: unknown;
}) => {
  const name = requireName(args.name);
  const project = await withOrganizationLocked({
    group: args.group,
    lock: 'share',
    write: (transaction) => {
      return db.Project.create(
        { name, organizationId: args.group.id },
        { transaction }
      );
    },
  });
  return mapProject(project);
};

/**
 * Moves a project into the organization, out of any other it was in, in one
 * write: no read sees it in two organizations or, mid-move, in none.
 */
export const addOrganizationProject = async (args: {
  group: OrganizationRow;
  projectPublicId: string;
}): Promise<void> => {
  await withOrganizationLocked({
    group: args.group,
    lock: 'share',
    write: async (transaction) => {
      const project = await findProject({
        publicId: args.projectPublicId,
        transaction,
      });
      await project.update({ organizationId: args.group.id }, { transaction });
    },
  });
};

/** Takes a project of the organization out of it; one it is not in is `404`. */
export const removeOrganizationProject = async (args: {
  group: OrganizationRow;
  projectPublicId: string;
}): Promise<void> => {
  await db.sequelize.transaction(async (transaction) => {
    const project = await findProject({
      publicId: args.projectPublicId,
      transaction,
    });
    if (project.organizationId !== args.group.id) {
      throw notFound({ noun: 'Project', id: args.projectPublicId });
    }
    await project.update({ organizationId: null }, { transaction });
  });
};
