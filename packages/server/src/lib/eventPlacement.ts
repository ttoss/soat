import type {
  EventResourceType,
  NaturaliEngineResourceType,
} from './naturaliEngineEvents';
import { projectPathSrn, projectSrn, type SrnParent } from './srnNames';

/**
 * The parent each child resource's events are named under, its one parent in
 * `srnRegistry.ts`; `eventPlacementContract.test.ts` keeps the two equal.
 */
export const EVENT_PARENT_TYPES = {
  eval_run: 'eval',
  memory: 'memory_store',
  orchestration_run: 'orchestration',
  session: 'agent',
  task: 'workflow',
} as const satisfies Partial<Record<NaturaliEngineResourceType, string>>;

/**
 * Event resource types named as another registered type, keyed by the event's
 * type: a conversation message is its document.
 */
export const EVENT_NAME_TYPES = {
  conversation_message: 'document',
} as const satisfies Partial<
  Record<NaturaliEngineResourceType, NaturaliEngineResourceType>
>;

/** Resource types addressed by a path as well as by their name. */
export const PATH_EVENT_TYPES = [
  'document',
  'file',
] as const satisfies readonly NaturaliEngineResourceType[];

type NameType<R> = R extends keyof typeof EVENT_NAME_TYPES
  ? (typeof EVENT_NAME_TYPES)[R]
  : R;
type ParentedType = keyof typeof EVENT_PARENT_TYPES;
type PathType = (typeof PATH_EVENT_TYPES)[number];

/**
 * What an emit site states beyond the resource's id: a child its parent's id,
 * a path-addressed resource its path (and the one it left, on a move).
 */
export type EventPlacement<R extends NaturaliEngineResourceType> =
  NameType<R> extends ParentedType
    ? { parentId: string | undefined; path?: never; previousPath?: never }
    : NameType<R> extends PathType
      ? {
          parentId?: never;
          path: string | null | undefined;
          previousPath?: string | null;
        }
      : { parentId?: never; path?: never; previousPath?: never };

/** The registered type an event about `resourceType` is named as. */
export const eventNameType = (resourceType: string): string => {
  return (
    (EVENT_NAME_TYPES as Readonly<Record<string, string>>)[resourceType] ??
    resourceType
  );
};

/** The parent type an event about `resourceType` is named under, if any. */
export const eventParentType = (resourceType: string): string | undefined => {
  return (EVENT_PARENT_TYPES as Readonly<Record<string, string>>)[
    eventNameType(resourceType)
  ];
};

const isPathType = (resourceType: string): boolean => {
  return (PATH_EVENT_TYPES as readonly string[]).includes(
    eventNameType(resourceType)
  );
};

/**
 * The placement an emit carries onto the bus, or `null` when a child arrives
 * without its parent: such an event has no name and is never emitted.
 */
export const readEventPlacement = (args: {
  resourceType: EventResourceType;
  parentId?: string;
  path?: string | null;
  previousPath?: string | null;
}): { parentId?: string; path?: string; previousPath?: string } | null => {
  if (eventParentType(args.resourceType) !== undefined) {
    return args.parentId ? { parentId: args.parentId } : null;
  }
  const { path, previousPath } = args;
  if (!isPathType(args.resourceType) || !path) return {};
  return previousPath && previousPath !== path
    ? { path, previousPath }
    : { path };
};

/** The identity name of the resource an event is about. */
export const eventResourceName = (args: {
  projectPublicId: string;
  resourceType: EventResourceType;
  resourceId: string;
  parentId?: string;
}): string => {
  // A project is the root of its own name, never an item under itself.
  if (args.resourceType === 'project') {
    return projectSrn({ projectId: args.projectPublicId });
  }
  const parentType = eventParentType(args.resourceType);
  return projectSrn({
    projectId: args.projectPublicId,
    type: eventNameType(args.resourceType),
    id: args.resourceId,
    parent:
      parentType === undefined
        ? undefined
        : { type: parentType, id: args.parentId },
  });
};

/** The collection of one resource type, across every parent of a child type. */
export const eventTypeScope = (args: {
  projectPublicId: string;
  resourceType: EventResourceType;
}): string => {
  const parentType = eventParentType(args.resourceType);
  const parent: SrnParent | undefined =
    parentType === undefined ? undefined : { type: parentType };
  return projectSrn({
    projectId: args.projectPublicId,
    type: eventNameType(args.resourceType),
    parent,
  });
};

/** The path alias of a stored path, `null` for none or the root. */
export const eventPathAlias = (args: {
  projectPublicId: string;
  path: string | undefined;
}): string | null => {
  return args.path
    ? projectPathSrn({ projectId: args.projectPublicId, path: args.path })
    : null;
};
