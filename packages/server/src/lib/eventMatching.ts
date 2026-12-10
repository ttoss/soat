import { db } from '../db';
import { DomainError } from '../errors';
import { type NaturaliEngineEvent, recordDroppedEvent } from './eventBus';
import {
  eventReadAction,
  isCatalogNamespace,
  listCatalogEventTypes,
  listEventReadGroups,
} from './eventCatalog';
import { eventPathAlias, eventTypeScope } from './eventPlacement';
import { policiesAllow, policiesCoverPattern } from './policiesAllow';
import type { GrantCarrier } from './policyCarrierRoles';
import {
  matchSrnPattern,
  srnPatternCovers,
  srnPatternError,
  srnPatternsOverlap,
} from './srn';
import {
  matchesStructuredFilter,
  readStructuredFilter,
} from './structuredFilter';
import { retryTransient } from './transientRetry';

/**
 * The event filter every bus subscriber that declares *which* events it wants
 * shares — event triggers and webhook subscriptions — so a field never means
 * something slightly different in one of them.
 */

/** Whether an event type matches any of `*`, `prefix.*` or an exact name. */
export const matchesEvent = (args: {
  patterns: readonly string[];
  eventType: string;
}): boolean => {
  return args.patterns.some((pattern) => {
    if (pattern === '*') return true;
    if (pattern === args.eventType) return true;
    if (pattern.endsWith('.*')) {
      const prefix = pattern.slice(0, -2);
      return args.eventType.startsWith(prefix + '.');
    }
    return false;
  });
};

/** `a`, `a.b`, `a.b.c` — dot-separated non-empty segments, no wildcard. */
const EVENT_NAME = /^[a-z0-9_]+(\.[a-z0-9_]+)*$/i;

const invalidPattern = (pattern: string, why: string): DomainError => {
  return new DomainError(
    'INVALID_EVENT_PATTERN',
    `Invalid events item '${pattern}': ${why}`,
    { event: pattern }
  );
};

/**
 * Validates one `events` pattern: `*`, `prefix.*`, or an exact event name.
 *
 * A pattern whose first segment names a catalog namespace, built-in or
 * deployment-registered, must resolve to at least one catalog event, so
 * `documents.ingsted` is refused.
 * A pattern in an unknown namespace (`orders.shipped`) is accepted: an
 * orchestration `emit_event` node emits names the platform does not own.
 */
export const validateEventPattern = (pattern: string): void => {
  if (pattern === '*') return;

  const isPrefix = pattern.endsWith('.*');
  const name = isPrefix ? pattern.slice(0, -2) : pattern;

  if (!EVENT_NAME.test(name)) {
    throw invalidPattern(
      pattern,
      "expected '*', 'prefix.*', or an event name like 'documents.ingested'."
    );
  }

  const namespace = name.split('.')[0];
  if (!isCatalogNamespace(namespace)) return;

  const catalog = listCatalogEventTypes();
  const matches = isPrefix
    ? catalog.some((type) => {
        return type.startsWith(name + '.');
      })
    : catalog.includes(name);

  if (!matches) {
    throw invalidPattern(
      pattern,
      `'${namespace}' is a platform event namespace and no registered event matches.`
    );
  }
};

/**
 * Which events a subscriber receives: a type matching any `events` item, a
 * resource matching any `eventResources` item (`null` is any resource in the
 * project), and `data` matching `eventData`.
 */
export type EventFilter = {
  events: readonly string[] | null;
  eventResources: readonly string[] | null;
  eventData: Record<string, unknown> | null;
};

/** The filter as lib args carry it: `undefined` not sent, `null` cleared. */
export type EventFilterArgs = {
  events?: string[] | null;
  eventResources?: string[] | null;
  eventData?: Record<string, unknown> | null;
};

/** The filter columns a new subscriber stores. */
export const storedEventFilter = (args: EventFilterArgs) => {
  return {
    events: args.events ?? null,
    eventResources: args.eventResources ?? null,
    eventData: args.eventData ?? null,
  };
};

const refuse = (message: string): never => {
  throw new DomainError('VALIDATION_FAILED', message);
};

export const isEventPatternList = (value: unknown): value is string[] => {
  return (
    Array.isArray(value) &&
    value.every((item) => {
      return typeof item === 'string' && item.length > 0;
    })
  );
};

const validateEventResources = (value: unknown): void => {
  if (!isEventPatternList(value)) {
    return refuse('event_resources must be a list of SRN patterns.');
  }
  for (const pattern of value) {
    const error = srnPatternError(pattern);
    if (error) {
      refuse(`Invalid event_resources item '${pattern}': ${error}.`);
    }
  }
};

/**
 * Validates the filter fields a write sends; `undefined` is a field not sent,
 * `null` one cleared. Whether `events` is required is the caller's rule.
 */
export const validateEventFilter = (args: {
  events?: unknown;
  eventResources?: unknown;
  eventData?: unknown;
}): void => {
  if (args.events !== undefined && args.events !== null) {
    if (!isEventPatternList(args.events) || args.events.length === 0) {
      refuse('events must be a non-empty list of event type patterns.');
    }
    for (const pattern of args.events as string[]) {
      validateEventPattern(pattern);
    }
  }
  if (args.eventResources !== undefined && args.eventResources !== null) {
    validateEventResources(args.eventResources);
  }
  readStructuredFilter({ name: 'event_data', value: args.eventData });
};

/** The names an event's resource is checked on: its name and current path. */
const currentNames = (event: NaturaliEngineEvent): string[] => {
  const alias = eventPathAlias({
    projectPublicId: event.projectPublicId,
    path: event.path,
  });
  return alias ? [event.name, alias] : [event.name];
};

/**
 * The names `event_resources` patterns match: the current ones, and on a move
 * the path left, so a subscription on a folder sees a resource leave it.
 */
const subscribedNames = (event: NaturaliEngineEvent): string[] => {
  const previous = eventPathAlias({
    projectPublicId: event.projectPublicId,
    path: event.previousPath,
  });
  return previous ? [...currentNames(event), previous] : currentNames(event);
};

/** Whether one event passes the filter, before the read guard. */
export const matchesEventFilter = (args: {
  filter: EventFilter;
  event: NaturaliEngineEvent;
}): boolean => {
  const { filter, event } = args;
  // Stryker disable next-line ArrayDeclaration: no event type is named 'Stryker was here', so any placeholder matches nothing.
  if (!matchesEvent({ patterns: filter.events ?? [], eventType: event.type })) {
    return false;
  }
  const names = subscribedNames(event);
  if (
    filter.eventResources !== null &&
    !filter.eventResources.some((pattern) => {
      return names.some((name) => {
        return matchSrnPattern({ pattern, name });
      });
    })
  ) {
    return false;
  }
  return matchesStructuredFilter({
    filter: readStructuredFilter({
      // Stryker disable next-line StringLiteral: a stored filter was validated on write, so the name never reaches an error.
      name: 'event_data',
      value: filter.eventData,
    }),
    data: event.data,
  });
};

/** A subscriber whose `policy_ids` grant what events it receives. */
type SubscriberCarrier = Extract<GrantCarrier, 'triggers' | 'webhooks'>;

/**
 * Whether `policyIds` may read the resource the event is about, on its name
 * and current path: a subscriber never learns of a resource its identity
 * cannot see, nor of one moved out of the path it may read.
 */
export const mayReadEventResource = (args: {
  carrier: SubscriberCarrier;
  policyIds: readonly string[] | null;
  event: NaturaliEngineEvent;
}): Promise<boolean> => {
  const { event } = args;
  const action = eventReadAction(event);
  if (action === undefined) return Promise.resolve(false);
  return policiesAllow({
    carrier: args.carrier,
    policyIds: args.policyIds,
    projectPublicId: event.projectPublicId,
    action,
    resources: currentNames(event),
  });
};

/**
 * The SRNs of one resource type a filter subscribes to: the whole type, or
 * each `event_resources` item reaching into it, narrowed to it.
 */
const subscribedSrns = (args: {
  typeScope: string;
  eventResources: readonly string[] | null;
}): string[] => {
  if (args.eventResources === null) return [args.typeScope];
  const srns = args.eventResources.flatMap((pattern) => {
    if (srnPatternCovers({ outer: pattern, inner: args.typeScope })) {
      return [args.typeScope];
    }
    return srnPatternsOverlap({ a: pattern, b: args.typeScope })
      ? [pattern]
      : [];
  });
  return [...new Set(srns)];
};

/** A read a subscriber's policies lack for the events of one namespace. */
export type UnreadEventNamespace = {
  namespace: string;
  action: string;
  resource: string;
};

/**
 * Each catalog read group the filter subscribes to whose events `policyIds`
 * cannot read on every name the subscription reaches, the action
 * {@link mayReadEventResource} checks per event. A name outside the catalog
 * is not checked.
 */
const unreadEventNamespaces = async (args: {
  carrier: SubscriberCarrier;
  projectPublicId: string;
  policyIds: readonly string[] | null;
  events: readonly string[];
  eventResources: readonly string[] | null;
}): Promise<UnreadEventNamespace[]> => {
  const unread: UnreadEventNamespace[] = [];
  for (const group of listEventReadGroups()) {
    const { namespace, resourceType, readAction: action } = group;
    const subscribed = group.eventTypes.some((eventType) => {
      return matchesEvent({ patterns: args.events, eventType });
    });
    if (!subscribed) continue;
    const srns = subscribedSrns({
      typeScope: eventTypeScope({
        projectPublicId: args.projectPublicId,
        resourceType,
      }),
      eventResources: args.eventResources,
    });
    for (const resource of srns) {
      const allowed = await policiesCoverPattern({
        carrier: args.carrier,
        policyIds: args.policyIds,
        projectPublicId: args.projectPublicId,
        action,
        pattern: resource,
      });
      if (!allowed) {
        unread.push({ namespace, action, resource });
        break;
      }
    }
  }
  return unread;
};

/** The event filter an update leaves: each field sent, else the stored one. */
export const effectiveEventFilter = (params: {
  stored: {
    events: string[] | null;
    eventResources: string[] | null;
    eventData: Record<string, unknown> | null;
  };
  args: EventFilterArgs;
}): EventFilterArgs => {
  const { stored, args } = params;
  return {
    events: args.events !== undefined ? args.events : stored.events,
    eventResources:
      args.eventResources !== undefined
        ? args.eventResources
        : stored.eventResources,
    eventData: args.eventData !== undefined ? args.eventData : stored.eventData,
  };
};

/**
 * Every subscriber write — trigger or webhook, create or update with the
 * filter it leaves — crosses this: a subscription wider than its
 * `policy_ids` read would have those events dropped by the delivery guard.
 */
export const assertSubscriberReadsEvents = async (args: {
  carrier: SubscriberCarrier;
  projectId: number;
  policyIds: readonly string[] | null;
  events: readonly string[];
  eventResources: readonly string[] | null;
}): Promise<void> => {
  const project = await db.Project.findByPk(args.projectId, {
    attributes: ['publicId'],
    rejectOnEmpty: true,
  });
  const unread = await unreadEventNamespaces({
    carrier: args.carrier,
    projectPublicId: project.publicId,
    policyIds: args.policyIds,
    events: args.events,
    eventResources: args.eventResources,
  });
  if (unread.length === 0) return;
  const namespaces = unread
    .map((entry) => {
      return entry.namespace;
    })
    .join(', ');
  throw new DomainError(
    'EVENTS_UNREADABLE',
    `policy_ids cannot read the events subscribed to in: ${namespaces}.`,
    { unread }
  );
};

/**
 * The filter, then the read guard against the subscriber's `policyIds`.
 *
 * Never rejects: it runs after the emitting write committed, so a policy read
 * that outlives its retries is a counted drop and the subscriber is not told.
 */
export const subscriberReceivesEvent = async (args: {
  carrier: SubscriberCarrier;
  filter: EventFilter;
  policyIds: readonly string[] | null;
  event: NaturaliEngineEvent;
}): Promise<boolean> => {
  if (!matchesEventFilter({ filter: args.filter, event: args.event })) {
    return false;
  }
  try {
    return await retryTransient({
      label: 'subscriberReceivesEvent.policyLookup',
      operation: () => {
        return mayReadEventResource({
          carrier: args.carrier,
          policyIds: args.policyIds,
          event: args.event,
        });
      },
    });
  } catch (error) {
    recordDroppedEvent({
      stage: 'policy_lookup',
      type: args.event.type,
      resourceId: args.event.resourceId,
      error,
    });
    return false;
  }
};
