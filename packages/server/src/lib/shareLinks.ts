/**
 * Accepted shares as live links: an accepted share makes the grantee project
 * an ancestor of the shared resource, and of a resource a check reaches
 * through it, for the acting project only, carrying the actions the checked
 * type's registry entry gives a share link.
 */
import createDebug from 'debug';

import { db } from '../db';
import { PUBLIC_GRANTEE } from './shares';
import { buildSrn } from './srn';
import type { SrnLink } from './srnEvaluation';
import { srnChain } from './srnNames';
import { findSrnType } from './srnRegistry';

const log = createDebug('naturali-engine:shareLinks');

/**
 * The owner project of each id `projectId` uses through an accepted,
 * unsuspended, unrevoked share of `resourceType`, keyed by resource id.
 */
export const findAcceptedShareOwners = async (args: {
  resourceType: string;
  ids: string[];
  projectId: number;
}): Promise<Map<string, number>> => {
  const owners = new Map<string, number>();
  if (findSrnType(args.resourceType)?.shareActions === undefined) return owners;
  const project = await db.Project.findByPk(args.projectId, {
    attributes: ['publicId'],
  });
  if (!project) return owners;

  const shares = await db.Share.findAll({
    where: {
      resourceType: args.resourceType,
      resourceId: args.ids,
      grantee: [project.publicId, PUBLIC_GRANTEE],
      suspendedAt: null,
      revokedAt: null,
    },
    include: [
      {
        model: db.ShareAcceptance,
        as: 'acceptances',
        required: true,
        where: { projectId: args.projectId, status: 'active' },
      },
    ],
  });
  for (const share of shares) {
    if (share.projectId !== args.projectId) {
      owners.set(share.resourceId, share.projectId);
    }
  }
  return owners;
};

/** `name` as one resource of a shareable type in a project. */
const sharedTarget = (args: { name: string }) => {
  const [root, leaf, ...rest] = srnChain(args.name) ?? [];
  if (
    root?.type !== 'project' ||
    root.id === undefined ||
    leaf?.id === undefined ||
    rest.length > 0
  ) {
    return null;
  }
  const actions = findSrnType(leaf.type)?.shareActions;
  return actions === undefined
    ? null
    : {
        root: { id: root.id },
        leaf: { type: leaf.type, id: leaf.id },
        actions,
      };
};

/**
 * The links an accepted share of `shared` adds to `name` for
 * `actingProjectPublicId`: the grantee project and its own live links, each
 * carrying only `name`'s type's share-link actions. Empty unless `shared` is
 * one shareable resource of `name`'s project, another than the acting one,
 * that the acting project accepted a share of.
 */
const linksThrough = async (args: {
  name: string;
  shared: string;
  actingProjectPublicId: string;
  loadLinks: (name: string) => Promise<SrnLink[]>;
}): Promise<SrnLink[]> => {
  const checked = sharedTarget({ name: args.name });
  const target = sharedTarget({ name: args.shared });
  if (
    !checked ||
    !target ||
    target.root.id !== checked.root.id ||
    target.root.id === args.actingProjectPublicId
  ) {
    return [];
  }
  const { root, leaf } = target;

  const [owner, acting] = await Promise.all([
    db.Project.findOne({ where: { publicId: root.id }, attributes: ['id'] }),
    db.Project.findOne({
      where: { publicId: args.actingProjectPublicId },
      attributes: ['id'],
    }),
  ]);
  if (!owner || !acting) return [];
  const owners = await findAcceptedShareOwners({
    resourceType: leaf.type,
    ids: [leaf.id],
    projectId: acting.id as number,
  });
  if (owners.get(leaf.id) !== owner.id) return [];
  log(
    'loadShareLinks: name=%s shared=%s acting=%s',
    args.name,
    args.shared,
    args.actingProjectPublicId
  );

  const grantee = buildSrn({
    steps: [{ type: 'project', id: args.actingProjectPublicId }],
  });
  return [{ ancestor: grantee }, ...(await args.loadLinks(grantee))].map(
    (link) => {
      return { ancestor: link.ancestor, actions: checked.actions };
    }
  );
};

/**
 * The links accepted shares add to `name` for `actingProjectPublicId`: a
 * share of `name` itself, and one of `via`, a resource of the same project
 * `name` is reached through (a shared agent's own tool, through the agent).
 */
export const loadShareLinks = async (args: {
  name: string;
  actingProjectPublicId: string;
  via?: string;
  /** The acting project's own live links (its current group). */
  loadLinks: (name: string) => Promise<SrnLink[]>;
}): Promise<SrnLink[]> => {
  const { via, ...rest } = args;
  const [own, through] = await Promise.all([
    linksThrough({ ...rest, shared: args.name }),
    via === undefined ? [] : linksThrough({ ...rest, shared: via }),
  ]);
  return own.length > 0 ? own : through;
};
