import createDebug from 'debug';

import { db } from '../db';
import { DomainError, notFound } from '../errors';
import { emitRegisteredEvent } from './eventBus';
import { findRegisteredEvent } from './eventCatalog';
import { buildEventEnvelope, type EventEnvelope } from './eventEnvelope';
import { isObjectRecord } from './openapiSchemaFields';
import { isSrnId } from './srn';

const log = createDebug('naturali-engine:projectEvents');

/**
 * Publishes one occurrence of a deployment-registered event into a project:
 * event triggers and webhooks receive it as they receive a platform event.
 * The causation chain in scope (a request's signed causation header) is
 * stamped on it, so a trigger whose work led here is not re-entered.
 */
export const publishProjectEvent = async (args: {
  projectPublicId: string;
  event: string;
  resourceId: string;
  data: unknown;
}): Promise<EventEnvelope> => {
  log(
    'publishProjectEvent: project=%s event=%s resource=%s',
    args.projectPublicId,
    args.event,
    args.resourceId
  );
  const registered = findRegisteredEvent(args.event);
  if (!registered) {
    throw new DomainError(
      'EVENT_NOT_REGISTERED',
      `Event '${args.event}' is not registered by this deployment.`,
      { event: args.event }
    );
  }
  if (!isSrnId(args.resourceId)) {
    throw new DomainError(
      'VALIDATION_FAILED',
      `resource_id '${args.resourceId}' is not a resource id.`
    );
  }
  if (args.data !== undefined && !isObjectRecord(args.data)) {
    throw new DomainError('VALIDATION_FAILED', 'data must be an object.');
  }
  const project = await db.Project.findOne({
    where: { publicId: args.projectPublicId },
    attributes: ['id', 'publicId'],
  });
  if (!project) {
    throw notFound({ noun: 'Project', id: args.projectPublicId });
  }
  const event = emitRegisteredEvent({
    type: registered.event,
    projectId: project.id as number,
    projectPublicId: project.publicId as string,
    resourceType: registered.resourceType,
    resourceId: args.resourceId,
    data: args.data ?? {},
  });
  return buildEventEnvelope({ event });
};
