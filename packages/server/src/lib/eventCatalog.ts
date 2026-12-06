/**
 * Every event a subscriber may name: the runtime's own (`NATURALI_ENGINE_EVENTS`) and
 * those a fronting deployment registers (`eventRegistrations.ts`). Pattern
 * validation, the read guard at delivery and the read check at a subscriber's
 * write all ask here, so a registered event is matched and guarded exactly as
 * a built-in one. The exported runtime catalog stays `NATURALI_ENGINE_EVENTS` alone.
 */
import { EVENT_READ_ACTIONS } from './eventReadActions';
import {
  type EventResourceType,
  NATURALI_ENGINE_EVENT_TYPES,
  NATURALI_ENGINE_EVENTS,
  type NaturaliEngineResourceType,
  type RegisteredEventName,
  type RegisteredResourceType,
} from './naturaliEngineEvents';

/** One event a deployment registered, and the read a subscriber must hold. */
export type RegisteredEvent = {
  event: RegisteredEventName;
  resourceType: RegisteredResourceType;
  readAction: string;
  description: string;
};

/** Events of one namespace that share a resource type and a read action. */
export type EventReadGroup = {
  namespace: string;
  resourceType: EventResourceType;
  readAction: string;
  eventTypes: readonly string[];
};

const registered = new Map<string, RegisteredEvent>();

const namespaceOf = (eventType: string): string => {
  return eventType.split('.')[0];
};

const BUILT_IN_EVENTS: ReadonlySet<string> = new Set(
  NATURALI_ENGINE_EVENT_TYPES
);

/** Built-in read groups: each namespace is one resource type's events. */
const BUILT_IN_GROUPS: readonly EventReadGroup[] = (
  Object.keys(NATURALI_ENGINE_EVENTS) as NaturaliEngineResourceType[]
).map((resourceType) => {
  const eventTypes = Object.keys(NATURALI_ENGINE_EVENTS[resourceType]);
  return {
    namespace: namespaceOf(eventTypes[0]),
    resourceType,
    readAction: EVENT_READ_ACTIONS[resourceType],
    eventTypes,
  };
});

/**
 * Adds a deployment's events. A name the runtime emits, or one already
 * registered, throws: two sources of one event could not both be guarded.
 */
export const registerEvents = (args: {
  events: readonly RegisteredEvent[];
}): void => {
  const staged = new Map<string, RegisteredEvent>();
  for (const entry of args.events) {
    if (BUILT_IN_EVENTS.has(entry.event)) {
      throw new Error(`event '${entry.event}' is a built-in event`);
    }
    if (registered.has(entry.event) || staged.has(entry.event)) {
      throw new Error(`event '${entry.event}' is already registered`);
    }
    staged.set(entry.event, entry);
  }
  for (const [event, entry] of staged) registered.set(event, entry);
};

/** Exists for tests, which must not leak a registration into another file. */
export const unregisterEvents = (args: { events: readonly string[] }) => {
  for (const event of args.events) registered.delete(event);
};

export const findRegisteredEvent = (
  eventType: string
): RegisteredEvent | undefined => {
  return registered.get(eventType);
};

/** Every event name, built-in and registered. */
export const listCatalogEventTypes = (): string[] => {
  return [...NATURALI_ENGINE_EVENT_TYPES, ...registered.keys()];
};

/** Whether `namespace` holds a built-in or registered event. */
export const isCatalogNamespace = (namespace: string): boolean => {
  return listCatalogEventTypes().some((eventType) => {
    return namespaceOf(eventType) === namespace;
  });
};

/** The built-in groups, then one per registered (namespace, type, action). */
export const listEventReadGroups = (): EventReadGroup[] => {
  const groups = new Map<string, EventReadGroup>();
  for (const entry of registered.values()) {
    const namespace = namespaceOf(entry.event);
    const key = `${namespace}\0${entry.resourceType}\0${entry.readAction}`;
    const group = groups.get(key);
    groups.set(key, {
      namespace,
      resourceType: entry.resourceType,
      readAction: entry.readAction,
      eventTypes: [...(group?.eventTypes ?? []), entry.event],
    });
  }
  return [...BUILT_IN_GROUPS, ...groups.values()];
};

const isNaturaliEngineResourceType = (
  value: string
): value is NaturaliEngineResourceType => {
  return value in EVENT_READ_ACTIONS;
};

/**
 * The action reading the resource an event is about: a registered event's
 * own when it is about the registered type, else its resource type's;
 * `undefined` when neither is known, which no policy allows.
 */
export const eventReadAction = (event: {
  type: string;
  resourceType: string;
}): string | undefined => {
  const entry = registered.get(event.type);
  if (entry && entry.resourceType === event.resourceType) {
    return entry.readAction;
  }
  return isNaturaliEngineResourceType(event.resourceType)
    ? EVENT_READ_ACTIONS[event.resourceType]
    : undefined;
};
