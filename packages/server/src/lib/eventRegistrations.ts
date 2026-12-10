/**
 * Deployment-registered events: the `events` of the `IAM_REGISTRATIONS_CONFIG`
 * file. A fronting deployment names each event it publishes into a project,
 * the resource type it is about (a project type, or a child the event
 * placement names under its parent) and the action that reads that
 * resource, so event triggers and webhooks hear it under the same read guard
 * as the runtime's own events. Writable through no route.
 */
import createDebug from 'debug';

import { type RegisteredEvent, registerEvents } from './eventCatalog';
import { eventParentType } from './eventPlacement';
import {
  findActionResourceTypes,
  readIamRegistrationFile,
} from './iamRegistrations';
import type {
  RegisteredEventName,
  RegisteredResourceType,
} from './naturaliEngineEvents';
import { isObjectRecord } from './openapiSchemaFields';
import { findSrnType } from './srnRegistry';

const log = createDebug('naturali-engine:eventRegistrations');

/** `<namespace>.<verb>`, the runtime's own event grammar. */
const EVENT_NAME = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;

const fail = (args: { source: string; message: string }): never => {
  throw new Error(
    `Invalid IAM registrations config (${args.source}): ${args.message}`
  );
};

/**
 * A type a project names directly, or a child the event placement names under
 * its parent, so an event on it has one SRN.
 */
const readResourceType = (args: {
  value: unknown;
  source: string;
  at: string;
}): RegisteredResourceType => {
  const { value, source, at } = args;
  if (
    typeof value !== 'string' ||
    !(
      findSrnType(value)?.parents.includes('project') ||
      eventParentType(value) !== undefined
    )
  ) {
    return fail({
      source,
      message: `${at}resource type '${String(value)}' is no SRN type an event is named on`,
    });
  }
  // Checked against the SRN registry just above.
  return value as RegisteredResourceType;
};

const readReadAction = (args: {
  value: unknown;
  resourceType: string;
  source: string;
  at: string;
}): string => {
  const { value, resourceType, source, at } = args;
  if (
    typeof value !== 'string' ||
    !findActionResourceTypes(value)?.types.has(resourceType)
  ) {
    return fail({
      source,
      message: `${at}read action '${String(value)}' is no action checked on '${resourceType}'`,
    });
  }
  return value;
};

const readEvents = (args: {
  value: unknown;
  resourceType: RegisteredResourceType;
  readAction: string;
  source: string;
  at: string;
}): RegisteredEvent[] => {
  const { value, source, at } = args;
  if (!Array.isArray(value) || value.length === 0) {
    return fail({
      source,
      message: `${at}\`events\` must be a non-empty array`,
    });
  }
  return value.map((entry) => {
    const event = isObjectRecord(entry) ? entry.event : undefined;
    if (typeof event !== 'string' || !EVENT_NAME.test(event)) {
      return fail({
        source,
        message: `${at}event '${String(event)}' must be <namespace>.<verb>`,
      });
    }
    const description = isObjectRecord(entry) ? entry.description : undefined;
    return {
      // Spelled as an event name just above; collisions are the catalog's.
      event: event as RegisteredEventName,
      resourceType: args.resourceType,
      readAction: args.readAction,
      description: typeof description === 'string' ? description : '',
    };
  });
};

/**
 * Parses the file's `events`, after its IAM types and modules are registered:
 * each entry's type and read action are checked against those registries.
 */
export const parseEventRegistrations = (args: {
  config: unknown;
  source: string;
}): RegisteredEvent[] => {
  const { source } = args;
  const value = isObjectRecord(args.config) ? args.config.events : undefined;
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    return fail({ source, message: '`events` must be an array' });
  }
  return value.flatMap((entry, index) => {
    const at = `events[${index}]: `;
    const record = isObjectRecord(entry) ? entry : {};
    const resourceType = readResourceType({
      value: record.resource_type,
      source,
      at,
    });
    const readAction = readReadAction({
      value: record.read_action,
      resourceType,
      source,
      at,
    });
    return readEvents({
      value: record.events,
      resourceType,
      readAction,
      source,
      at,
    });
  });
};

/** Called once at boot, after `initIamRegistrations`; any problem fails the boot. */
export const initEventRegistrations = (): void => {
  const file = readIamRegistrationFile({ env: process.env });
  if (!file) return;
  const events = parseEventRegistrations(file);
  registerEvents({ events });
  log('initEventRegistrations: registered %d event(s)', events.length);
};
