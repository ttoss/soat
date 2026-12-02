import { db } from '../db';
import { resolveAttachedPolicies } from './attachedPolicies';
import type { OwnedPolicy } from './iam';
import { listProjectGroupActionPatterns } from './iamRegistrations';
import { projectOfName } from './policyProjectIds';
import { buildSrn } from './srn';
import type { SrnLink } from './srnEvaluation';

/** Where a check lands: a project, or a project group's own resources. */
export type CheckScope = { project: string } | { projectGroup: string };

/** The project group a check's scope falls in, or null when it is in none. */
const projectGroupOfScope = async (
  scope: CheckScope
): Promise<{ id: number; publicId: string } | null> => {
  if ('projectGroup' in scope) {
    const group = await db.ProjectGroup.findOne({
      where: { publicId: scope.projectGroup },
      attributes: ['id', 'publicId'],
    });
    return group
      ? { id: group.id as number, publicId: group.publicId as string }
      : null;
  }
  const project = await db.Project.findOne({
    where: { publicId: scope.project },
    attributes: ['projectGroupId'],
    include: [
      { model: db.ProjectGroup, as: 'projectGroup', attributes: ['publicId'] },
    ],
  });
  if (!project?.projectGroupId || !project.projectGroup) return null;
  return {
    id: project.projectGroupId,
    publicId: project.projectGroup.publicId as string,
  };
};

const groupRoot = (projectGroupPublicId: string): string => {
  return buildSrn({
    steps: [{ type: 'project_group', id: projectGroupPublicId }],
  });
};

/** The live ancestor links of a name: the current group of the project it sits in. */
export const loadSrnLinks = async (name: string): Promise<SrnLink[]> => {
  const projectId = projectOfName(name);
  if (projectId === undefined) return [];
  const group = await projectGroupOfScope({ project: projectId });
  return group ? [{ ancestor: groupRoot(group.publicId) }] : [];
};

/**
 * The project group's attached policies, control and the owner's, as one set every
 * check in the project group must satisfy; `null` when the scope is in no project group or the
 * project group attaches none. A policy that no longer resolves allows nothing.
 */
export const loadProjectGroupCap = async (args: {
  scope: CheckScope;
}): Promise<{ projectGroup: string; policies: OwnedPolicy[] } | null> => {
  const found = await projectGroupOfScope(args.scope);
  if (!found) return null;
  const group = await db.ProjectGroup.findByPk(found.id, {
    attributes: ['policyIds', 'controlPolicyIds'],
  });
  const policyIds = [
    ...(group?.controlPolicyIds ?? []),
    ...(group?.policyIds ?? []),
  ];
  const policies = await resolveAttachedPolicies({
    policyIds,
    actorId: null,
  });
  return policies ? { projectGroup: found.publicId, policies } : null;
};

/**
 * What the owner of a project group holds on it: every project group action, built-in or
 * registered, within the project group. Empty for a user owning none.
 */
export const loadOwnedProjectGroupsGrant = async (args: {
  userPublicId: string;
}): Promise<OwnedPolicy[]> => {
  const groups = await db.ProjectGroup.findAll({
    attributes: ['publicId'],
    include: [
      {
        model: db.User,
        as: 'owner',
        attributes: [],
        where: { publicId: args.userPublicId },
      },
    ],
  });
  return groups.map((group) => {
    return {
      owner: { kind: 'project_group', id: group.publicId as string },
      document: {
        statement: [
          { effect: 'Allow', action: listProjectGroupActionPatterns() },
        ],
      },
    };
  });
};

/**
 * Where a project group key acts: its project group's reach, which follows a
 * project joining or leaving it. A project group no longer stored allows nothing.
 */
export const loadProjectGroupConfinement = async (args: {
  projectGroupId: number;
}): Promise<OwnedPolicy> => {
  const group = await db.ProjectGroup.findByPk(args.projectGroupId, {
    attributes: ['publicId'],
  });
  if (!group) {
    return {
      owner: { kind: 'top' },
      document: { statement: [{ effect: 'Deny', action: ['*'] }] },
    };
  }
  return {
    owner: { kind: 'project_group', id: group.publicId as string },
    document: { statement: [{ effect: 'Allow', action: ['*'] }] },
  };
};
