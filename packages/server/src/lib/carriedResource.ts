import { db } from '../db';
import { findAcceptedShareOwners } from './shareLinks';
import { projectSrn, type SrnParent } from './srnNames';
import { findSrnType, WHOLE_ROOT } from './srnRegistry';

/** What an action a project carries acts on. */
export type CarriedTarget = {
  /** `WHOLE_ROOT` names the project itself. */
  resourceType: string;
  /** The parent a nested `resourceType` sits under. */
  parent?: SrnParent;
  /** Absent for the collection, as a start creating in it names. */
  resourceId?: string;
};

/**
 * The parent a target names: its own, else, for a type that sits only under
 * one other type, every parent of that type (`…/agent/<any>/session`).
 */
const parentOf = (target: CarriedTarget): SrnParent | undefined => {
  if (target.parent) return target.parent;
  const parents = findSrnType(target.resourceType)?.parents ?? [];
  const [only] = parents;
  return parents.length === 1 && only !== null && only !== 'project'
    ? { type: only }
    : undefined;
};

/** The publisher of `target`, when the carrier reaches it through a share. */
const publisherOf = async (args: {
  projectPublicId: string;
  resourceType: string;
  resourceId: string;
}): Promise<string | null> => {
  const carrier = await db.Project.findOne({
    where: { publicId: args.projectPublicId },
    attributes: ['id'],
  });
  if (!carrier) return null;
  const owners = await findAcceptedShareOwners({
    resourceType: args.resourceType,
    ids: [args.resourceId],
    projectId: carrier.id as number,
  });
  const ownerId = owners.get(args.resourceId);
  if (ownerId === undefined) return null;
  const owner = await db.Project.findByPk(ownerId, {
    attributes: ['publicId'],
  });
  return (owner?.publicId as string | undefined) ?? null;
};

/**
 * The one name of what an action carried by `projectPublicId` acts on: the
 * resource under its own project, which is the publisher's for a resource the
 * carrier reaches through an accepted share. The carrier's policies reach a
 * shared resource through its share link, so a check on that name holds a
 * policy naming the resource by its publisher name, as a direct call is held.
 * Every check of a carried action or a start reads its name here
 * (`tests/harness/carriedResource.test.mjs`).
 */
export const carriedResource = async (args: {
  projectPublicId: string;
  target: CarriedTarget;
}): Promise<string> => {
  const { resourceType, resourceId } = args.target;
  const parent = parentOf(args.target);
  if (resourceType === WHOLE_ROOT) {
    return projectSrn({ projectId: args.projectPublicId });
  }
  const publisher =
    parent === undefined && resourceId !== undefined
      ? await publisherOf({
          projectPublicId: args.projectPublicId,
          resourceType,
          resourceId,
        })
      : null;
  return projectSrn({
    projectId: publisher ?? args.projectPublicId,
    type: resourceType,
    parent,
    id: resourceId,
  });
};
