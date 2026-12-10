import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';

import { db } from '../db';
import { outliveCaller } from './callerSignal';
import { currentCausationChain } from './eventCausation';
import {
  type EventPlacement,
  eventResourceName,
  readEventPlacement,
} from './eventPlacement';
import { loggableError } from './loggableError';
import type {
  EventResourceType,
  NaturaliEngineEventName,
  NaturaliEngineEventType,
  NaturaliEngineEventTypeFor,
  NaturaliEngineResourceType,
  RegisteredEventName,
  RegisteredResourceType,
} from './naturaliEngineEvents';
import { asCustomEventName } from './naturaliEngineEvents';
import { retryTransient } from './transientRetry';

/**
 * The envelope's own vocabulary, re-exported so an emit site imports the names
 * it may use from the same module it emits through.
 */
export type {
  CustomEventName,
  EventResourceType,
  NaturaliEngineEventName,
  NaturaliEngineEventType,
  NaturaliEngineEventTypeFor,
  NaturaliEngineResourceType,
} from './naturaliEngineEvents';

/**
 * The points between a committed domain write and a durable delivery row where
 * an event can still be lost, and where a failure is therefore never silent.
 *
 * Each stage is a database read or write that the pipeline retries (see
 * {@link retryTransient}); this counter records the events that did not survive
 * even that. Without it — a bare `catch {}`, a swallowed rejection — a lost
 * event is indistinguishable from an event nobody subscribed to.
 */
export type EventDropStage =
  | 'project_lookup'
  | 'webhook_lookup'
  | 'delivery_write'
  | 'activity_write'
  | 'trigger_lookup'
  | 'policy_lookup'
  | 'exception_file'
  | 'memory_rule_dispatch'
  | 'playbook_execution_settle'
  | 'generation_lookup'
  | 'record_lookup'
  | 'placement';

const droppedEvents = new Map<EventDropStage, number>();

/**
 * Records an event the pipeline could not recover, on the one path where the
 * operation that produced it has already committed and cannot be failed.
 *
 * Logged through `console.error` rather than `log`: `debug` output is disabled
 * in production, so a `debug`-only line would leave silent loss silent (`db.ts`
 * makes the same call for the same reason).
 */
export const recordDroppedEvent = (args: {
  stage: EventDropStage;
  type: string;
  resourceId: string;
  error: unknown;
}): void => {
  droppedEvents.set(args.stage, (droppedEvents.get(args.stage) ?? 0) + 1);
  // eslint-disable-next-line no-console
  console.error(
    `event dropped at ${args.stage}: ${args.type} (${args.resourceId})`,
    loggableError(args.error)
  );
};

/** How many events this process has dropped at a stage. */
export const droppedEventCount = (args: { stage: EventDropStage }): number => {
  return droppedEvents.get(args.stage) ?? 0;
};

/**
 * Runs a fire-and-forget subscriber write with {@link retryTransient}, and
 * counts the event as dropped via {@link recordDroppedEvent} only once the
 * retries are spent. Every bus subscriber's dispatch handler needs this exact
 * pairing around the write that happens after its own commit, so it is
 * written once here rather than once per subscriber.
 */
export const retryOrRecordDrop = (args: {
  stage: EventDropStage;
  label: string;
  event: Pick<NaturaliEngineEvent, 'type' | 'resourceId'>;
  operation: () => Promise<unknown>;
}): void => {
  void retryTransient({ label: args.label, operation: args.operation }).catch(
    (error: unknown) => {
      recordDroppedEvent({
        stage: args.stage,
        type: args.event.type,
        resourceId: args.event.resourceId,
        error,
      });
    }
  );
};

export interface NaturaliEngineEvent {
  /**
   * This emission's identity, minted once at the emit site.
   *
   * It exists so a subscriber that persists what it received can recognise the
   * same emission twice. `(type, resource_id, timestamp)` cannot: the stamp is
   * millisecond-resolution, so two events of one type on one resource in the
   * same millisecond are indistinguishable.
   */
  id: string;
  /**
   * A platform event name, a deployment-registered one (`eventCatalog.ts`),
   * or — for an orchestration `emit_event` node — the name the template
   * author wrote. See `naturaliEngineEvents.ts`.
   */
  type: NaturaliEngineEventName;
  projectId: number;
  projectPublicId: string;
  resourceType: EventResourceType;
  resourceId: string;
  /** The resource's identity name, nested under its parent for a child. */
  name: string;
  /** A path-addressed resource's path, and on a move the path it left. */
  path?: string;
  previousPath?: string;
  /**
   * The resource payload, carried as an opaque value: the bus never reads a key
   * of it, and neither does {@link emitResourceEvent}.
   */
  data: Record<string, unknown>;
  timestamp: string;
  /**
   * The trigger public ids whose firings led to this event, oldest first —
   * stamped from the ambient causation scope (`eventCausation.ts`). Absent (or
   * empty) for an event a caller caused directly.
   *
   * It exists so a subscriber that *starts work* can see whether it is already
   * inside a chain it began: an event trigger refuses to extend a chain that
   * already names it, or one that has run too deep. Nothing else reads it.
   */
  causationChain?: readonly string[];
  /**
   * The turn's assistant text, on `generations.completed` only, for the
   * memory rule dispatcher. In-process: no subscriber serializes it, and a
   * zero-retention turn stores no reply anywhere else.
   */
  assistantContent?: string;
}

/**
 * Look up the public ID for an internal project ID.
 * Returns an empty string when the project cannot be found.
 */
export const resolveProjectPublicId = async (args: {
  projectId: number;
}): Promise<string> => {
  const project = await db.Project.findByPk(args.projectId, {
    attributes: ['publicId'],
  });
  return project?.publicId ?? '';
};

class NaturaliEngineEventBus extends EventEmitter {}

const eventBus = new NaturaliEngineEventBus();

/** Subscribers' work outlives the emitter: it starts outside its caller. */
export const emitEvent = (event: NaturaliEngineEvent) => {
  outliveCaller(() => {
    return eventBus.emit('naturali-engine:event', event);
  });
};

/**
 * Subscribes to the bus. Pass `types` to declare which events the subscriber
 * cares about; omit it to receive every event.
 *
 * The filter is here rather than in each subscriber because the names it takes
 * are checked against the registry: a renamed event breaks the subscription at
 * compile time, where a hand-rolled `if (event.type === '…')` silently stops
 * matching. A subscriber that genuinely needs everything — the webhook
 * dispatcher, which forwards user-authored orchestration events too — omits
 * `types` and says so.
 */
export const onEvent = (args: {
  types?: readonly NaturaliEngineEventType[];
  handler: (event: NaturaliEngineEvent) => void;
}) => {
  const { types, handler } = args;

  if (!types) {
    eventBus.on('naturali-engine:event', handler);
    return;
  }

  const wanted = new Set<string>(types);

  eventBus.on('naturali-engine:event', (event: NaturaliEngineEvent) => {
    if (wanted.has(event.type)) handler(event);
  });
};

/**
 * The shared dispatch behind {@link emitResourceEvent} and
 * {@link emitCustomEvent}: the `timestamp`, the project public-id lookup, and
 * the `.catch()` on it.
 *
 * The lookup runs after the write committed, so it is retried and only a
 * failure outliving the retries drops, through {@link recordDroppedEvent}:
 * an emit never fails the operation behind it, nor crashes the process.
 *
 * `data` is forwarded as an opaque value, so no key-walking surface is added
 * (`case-convention.md`).
 */
const emitEnvelope = (args: {
  type: NaturaliEngineEventName;
  projectId: number;
  projectPublicId?: string;
  resourceType: NaturaliEngineResourceType;
  resourceId: string;
  parentId?: string;
  path?: string | null;
  previousPath?: string | null;
  data: object;
  /**
   * The moment the event describes, when that is not the moment it is emitted.
   * A threshold crossing and a quota breach are both detected against a clock
   * their caller holds, and stamping the wall clock instead would date them by
   * when the bus happened to be reached.
   */
  timestamp?: string;
  assistantContent?: string;
}): void => {
  // Captured here rather than inside `emit`, so the deferred branch below
  // stamps the chain in scope at the emit *site* even if the store were ever
  // to differ by the time the project lookup resolves.
  const causationChain = currentCausationChain();

  // Minted alongside the chain, for the same reason: the deferred branch must
  // carry the id this emission had at its site, not one per resolution.
  const id = randomUUID();

  // A child without its parent has no name to match or check: never emitted.
  const placement = readEventPlacement(args);
  if (placement === null) {
    recordDroppedEvent({
      stage: 'placement',
      type: args.type,
      resourceId: args.resourceId,
      error: new Error(`${args.resourceType} event carries no parent id`),
    });
    return;
  }

  const emit = (projectPublicId: string) => {
    emitEvent({
      id,
      type: args.type,
      projectId: args.projectId,
      projectPublicId,
      resourceType: args.resourceType,
      resourceId: args.resourceId,
      name: eventResourceName({
        projectPublicId,
        resourceType: args.resourceType,
        resourceId: args.resourceId,
        parentId: placement.parentId,
      }),
      ...(placement.path === undefined ? {} : { path: placement.path }),
      ...(placement.previousPath === undefined
        ? {}
        : { previousPath: placement.previousPath }),
      // TypeScript will not assign a mapper's return type to an index
      // signature even though every key is a string. Asserted once here so the
      // call sites carry no `as unknown` double casts; nothing reads a key.
      data: args.data as Record<string, unknown>,
      timestamp: args.timestamp ?? new Date().toISOString(),
      causationChain,
      ...(args.assistantContent === undefined
        ? {}
        : { assistantContent: args.assistantContent }),
    });
  };

  if (args.projectPublicId !== undefined) {
    emit(args.projectPublicId);
    return;
  }

  void retryTransient({
    label: 'emitEnvelope.resolveProjectPublicId',
    operation: () => {
      return resolveProjectPublicId({ projectId: args.projectId });
    },
  })
    .then(emit)
    .catch((error: unknown) => {
      // Reachable only once the retries are spent. The event is genuinely lost
      // — the public id is what builds the SRN a webhook policy evaluates
      // against — so it is counted and printed, not dropped on a `debug` line.
      recordDroppedEvent({
        stage: 'project_lookup',
        type: args.type,
        resourceId: args.resourceId,
        error,
      });
    });
};

/**
 * Emits a registered platform event.
 *
 * `type` is drawn from the registry entry for the `resourceType` given, so an
 * event name that does not belong to that resource — a typo, a rename that
 * missed a site, an event attached to the wrong resource — is a type error here
 * rather than a subscription that silently never matches again. A child's
 * parent and a path-addressed resource's path are required the same way
 * ({@link EventPlacement}).
 */
export const emitResourceEvent = <R extends NaturaliEngineResourceType>(
  args: EmitResourceEventArgs<R>
): void => {
  emitEnvelope(args);
};

export type EmitResourceEventArgs<R extends NaturaliEngineResourceType> = {
  type: NaturaliEngineEventTypeFor<R>;
  projectId: number;
  /** Pass when already loaded, to skip the lookup. */
  projectPublicId?: string;
  resourceType: R;
  resourceId: string;
  data: object;
  /** Pass when the event's moment is not the emit's; see {@link emitEnvelope}. */
  timestamp?: string;
  /** See {@link NaturaliEngineEvent.assistantContent}. */
  assistantContent?: string;
} & EventPlacement<R>;

/**
 * Emits an event whose name naturali engine does not own: an orchestration `emit_event`
 * node emits whatever the template author wrote, and a webhook subscribed to
 * that name delivers it. That name cannot be a registered literal, so this is
 * the deliberate escape hatch from {@link emitResourceEvent}'s union.
 *
 * It is deliberately the *only* one. A platform emit site that reached for this
 * would put an unregistered event on the bus with no compiler complaint and no
 * row in the generated webhook reference, so
 * `tests/unit/tests/lib/eventTypeContract.test.ts` pins the single call site.
 */
export const emitCustomEvent = <R extends NaturaliEngineResourceType>(
  args: {
    type: string;
    projectId: number;
    projectPublicId?: string;
    resourceType: R;
    resourceId: string;
    data: object;
  } & EventPlacement<R>
): void => {
  emitEnvelope({ ...args, type: asCustomEventName({ name: args.type }) });
};

/**
 * Emits an event a fronting deployment registered and published into a
 * project, and answers it. Its type is a project-held resource
 * (`eventRegistrations.ts`), so the name needs no parent or path.
 */
export const emitRegisteredEvent = (args: {
  type: RegisteredEventName;
  projectId: number;
  projectPublicId: string;
  resourceType: RegisteredResourceType;
  resourceId: string;
  /** Required by the caller exactly when the type is named under a parent. */
  parentId: string | undefined;
  data: Record<string, unknown>;
}): NaturaliEngineEvent => {
  const event: NaturaliEngineEvent = {
    id: randomUUID(),
    type: args.type,
    projectId: args.projectId,
    projectPublicId: args.projectPublicId,
    resourceType: args.resourceType,
    resourceId: args.resourceId,
    name: eventResourceName({
      projectPublicId: args.projectPublicId,
      resourceType: args.resourceType,
      resourceId: args.resourceId,
      parentId: args.parentId,
    }),
    data: args.data,
    timestamp: new Date().toISOString(),
    causationChain: currentCausationChain(),
  };
  emitEvent(event);
  return event;
};

export { eventBus };
