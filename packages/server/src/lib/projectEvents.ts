import createDebug from 'debug';

import { db } from '../db';
import { DomainError, notFound } from '../errors';
import { emitRegisteredEvent } from './eventBus';
import { findRegisteredEvent } from './eventCatalog';
import { buildEventEnvelope, type EventEnvelope } from './eventEnvelope';
import { eventParentType } from './eventPlacement';
import { isObjectRecord } from './openapiSchemaFields';
import { isSrnId } from './srn';

const log = createDebug('naturali-engine:projectEvents');

/** `parent_id`, required exactly when the event's type is named under a parent. */
const readParentId = (args: {
  resourceType: string;
  parentId: string | undefined;
}): string | undefined => {
  const { resourceType, parentId } = args;
  const parentType = eventParentType(resourceType);
  if (parentType === undefined) {
    if (parentId === undefined) return undefined;
    throw new DomainError(
      'VALIDATION_FAILED',
      `parent_id is not accepted: a ${resourceType} is named in the project.`
    );
  }
  if (parentId === undefined) {
    throw new DomainError(
      'VALIDATION_FAILED',
      `parent_id is required: a ${resourceType} is named under its ${parentType}.`
    );
  }
  if (!isSrnId(parentId)) {
    throw new DomainError(
      'VALIDATION_FAILED',
      `parent_id '${parentId}' is not a resource id.`
    );
  }
  return parentId;
};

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
  parentId?: string;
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
  const parentId = readParentId({
    resourceType: registered.resourceType,
    parentId: args.parentId,
  });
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
    parentId,
    data: args.data ?? {},
  });
  return buildEventEnvelope({ event });
};
