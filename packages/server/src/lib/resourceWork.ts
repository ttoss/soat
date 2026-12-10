import createDebug from 'debug';

import { db } from '../db';
import { workCaller } from '../middleware/auth';
import { narrowAuthority } from './authorityNarrowing';
import { actionNotHeld } from './authorizationDenial';
import { carriedResource } from './carriedResource';
import {
  type ActingResourceCarrier,
  RESOURCE_GRANT_PRINCIPALS,
} from './resourceGrantCarriers';
import { resourceGrantAuthority, type WorkAuthority } from './workAuthority';
import type { CarriedAction } from './writerRule';

const log = createDebug('naturali-engine:resourceWork');

type ResourceWork = {
  carrier: ActingResourceCarrier;
  id: string;
  projectPublicId: string;
  chain?: WorkAuthority | null;
};

const assertGrantStarts = async (
  args: ResourceWork & { starts: CarriedAction[] }
) => {
  const authUser = await workCaller({
    db,
    authority: resourceGrantAuthority(args),
    work: `The ${RESOURCE_GRANT_PRINCIPALS[args.carrier]} '${args.id}'`,
  });
  for (const start of args.starts) {
    const resource = await carriedResource({
      projectPublicId: args.projectPublicId,
      target: start,
    });
    const allowed = await authUser.isAllowed({
      projectPublicId: args.projectPublicId,
      action: start.action,
      resource,
    });
    if (allowed) continue;
    log('assertGrantStarts: %s %s refused %s', args.carrier, args.id, resource);
    throw actionNotHeld({
      refusedBy: authUser.isAllowed.refusedBy,
      action: start.action,
      resource,
      message: `The ${RESOURCE_GRANT_PRINCIPALS[args.carrier]}'s policy_ids do not allow ${start.action} on ${resource}.`,
    });
  }
};

/**
 * The authority a resource's work runs under, refused before anything starts
 * unless the resource's own grant allows every one of `starts`. Work a request
 * started runs under that request's authority held to the grant, so it never
 * widens, and whatever it starts is checked again under it at its entry
 * point; work the system started (`startedBy` null) runs under the
 * grant alone.
 */
export const resourceWorkAuthority = async (args: {
  carrier: ActingResourceCarrier;
  id: string;
  projectId: number;
  startedBy: WorkAuthority | null;
  chain?: WorkAuthority | null;
  starts: CarriedAction[];
}): Promise<WorkAuthority> => {
  log('resourceWorkAuthority: %s %s', args.carrier, args.id);
  const project = await db.Project.findByPk(args.projectId, {
    attributes: ['publicId'],
    rejectOnEmpty: true,
  });
  const work = { ...args, projectPublicId: project.publicId as string };
  if (args.starts.length > 0) await assertGrantStarts(work);
  if (!args.startedBy) return resourceGrantAuthority(work);
  return narrowAuthority({
    authority: args.startedBy,
    by: { grant: resourceGrantAuthority(work).grant, caps: [] },
  });
};
