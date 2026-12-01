/**
 * Accepted shares as live links: an accepted share makes the grantee project
 * an ancestor of the shared resource itself, for the acting project only,
 * carrying the actions its type's registry entry gives a share link.
 */
import createDebug from 'debug';

import { db } from '../db';
import { PUBLIC_GRANTEE } from './shares';
import { buildSrn } from './srn';
import type { SrnLink } from './srnEvaluation';
import { srnChain } from './srnNames';
import { findSrnType } from './srnRegistry';

const log = createDebug('soat:shareLinks');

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
 * The links an accepted share adds to `name` for `actingProjectPublicId`: the
 * grantee project and its own live links, each carrying only the type's
 * share-link actions. Empty unless `name` is one shareable resource of
 * another project that the acting project accepted a share of.
 */
export const loadShareLinks = async (args: {
  name: string;
  actingProjectPublicId: string;
  /** The acting project's own live links (its current group). */
  loadLinks: (name: string) => Promise<SrnLink[]>;
}): Promise<SrnLink[]> => {
  const target = sharedTarget(args);
  if (!target || target.root.id === args.actingProjectPublicId) return [];
  const { root, leaf, actions } = target;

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
    'loadShareLinks: name=%s acting=%s',
    args.name,
    args.actingProjectPublicId
  );

  const grantee = buildSrn({
    steps: [{ type: 'project', id: args.actingProjectPublicId }],
  });
  return [{ ancestor: grantee }, ...(await args.loadLinks(grantee))].map(
    (link) => {
      return { ancestor: link.ancestor, actions };
    }
  );
};
