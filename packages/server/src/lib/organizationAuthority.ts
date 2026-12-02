import { db } from '../db';
import { resolveAttachedPolicies } from './attachedPolicies';
import type { OwnedPolicy } from './iam';
import { listOrganizationActionPatterns } from './iamRegistrations';
import { projectOfName } from './policyProjectIds';
import { buildSrn } from './srn';
import type { SrnLink } from './srnEvaluation';

/** Where a check lands: a project, or an organization's own resources. */
export type CheckScope = { project: string } | { organization: string };

/** The organization a check's scope falls in, or null when it is in none. */
const organizationOfScope = async (
  scope: CheckScope
): Promise<{ id: number; publicId: string } | null> => {
  if ('organization' in scope) {
    const group = await db.Organization.findOne({
      where: { publicId: scope.organization },
      attributes: ['id', 'publicId'],
    });
    return group
      ? { id: group.id as number, publicId: group.publicId as string }
      : null;
  }
  const project = await db.Project.findOne({
    where: { publicId: scope.project },
    attributes: ['organizationId'],
    include: [
      { model: db.Organization, as: 'organization', attributes: ['publicId'] },
    ],
  });
  if (!project?.organizationId || !project.organization) return null;
  return {
    id: project.organizationId,
    publicId: project.organization.publicId as string,
  };
};

const groupRoot = (organizationPublicId: string): string => {
  return buildSrn({
    steps: [{ type: 'organization', id: organizationPublicId }],
  });
};

/** The live ancestor links of a name: the current group of the project it sits in. */
export const loadSrnLinks = async (name: string): Promise<SrnLink[]> => {
  const projectId = projectOfName(name);
  if (projectId === undefined) return [];
  const group = await organizationOfScope({ project: projectId });
  return group ? [{ ancestor: groupRoot(group.publicId) }] : [];
};

/**
 * The organization's attached policies, control and the owner's, as one set every
 * check in the organization must satisfy; `null` when the scope is in no organization or the
 * organization attaches none. A policy that no longer resolves allows nothing.
 */
export const loadOrganizationCap = async (args: {
  scope: CheckScope;
}): Promise<{ organization: string; policies: OwnedPolicy[] } | null> => {
  const found = await organizationOfScope(args.scope);
  if (!found) return null;
  const group = await db.Organization.findByPk(found.id, {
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
  return policies ? { organization: found.publicId, policies } : null;
};

/**
 * What the owner of an organization holds on it: every organization action, built-in or
 * registered, within the organization. Empty for a user owning none.
 */
export const loadOwnedOrganizationsGrant = async (args: {
  userPublicId: string;
}): Promise<OwnedPolicy[]> => {
  const groups = await db.Organization.findAll({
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
      owner: { kind: 'organization', id: group.publicId as string },
      document: {
        statement: [
          { effect: 'Allow', action: listOrganizationActionPatterns() },
        ],
      },
    };
  });
};

/**
 * Where an organization key acts: its organization's reach, which follows a
 * project joining or leaving it. An organization no longer stored allows nothing.
 */
export const loadOrganizationConfinement = async (args: {
  organizationId: number;
}): Promise<OwnedPolicy> => {
  const group = await db.Organization.findByPk(args.organizationId, {
    attributes: ['publicId'],
  });
  if (!group) {
    return {
      owner: { kind: 'top' },
      document: { statement: [{ effect: 'Deny', action: ['*'] }] },
    };
  }
  return {
    owner: { kind: 'organization', id: group.publicId as string },
    document: { statement: [{ effect: 'Allow', action: ['*'] }] },
  };
};
