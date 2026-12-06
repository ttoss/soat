import createDebug from 'debug';

import { db } from '../db';
import type { TokenActor } from './actorIssuer';

const log = createDebug('naturali-engine:actorTokenSubject');

/** The actor a token names, read in the project it must belong to. */
export const findTokenActor = async (args: {
  actorId: string;
  projectId: number;
}): Promise<TokenActor | null> => {
  const actor = await db.Actor.findOne({
    where: { publicId: args.actorId, projectId: args.projectId },
    include: [{ model: db.Project, as: 'project', attributes: ['publicId'] }],
  });
  log('findTokenActor: actor=%s found=%s', args.actorId, !!actor);
  if (!actor?.project) return null;
  return {
    id: actor.publicId,
    externalId: actor.externalId ?? null,
    projectPublicId: actor.project.publicId,
  };
};
