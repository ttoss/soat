import { normalizeDeclaredProperties } from './formationsProperties';
import type {
  FormationActionAuthorization,
  FormationPath,
  FormationTarget,
} from './formationsTypes';
import { isPlainObject } from './plainObject';

/** Whether every field a path derives from is declared by a literal value. */
const isLiteralPath = (args: {
  path: FormationPath;
  properties: Record<string, unknown>;
}): boolean => {
  return args.path.fields.every((field) => {
    const value = args.properties[field];
    return value === undefined || value === null || typeof value === 'string';
  });
};

/**
 * A path read by the store's own function: `undefined` when it resolves only
 * at deploy, where the apply asks on the resolved path; `null` when it cannot
 * be read, which is asked on the collection, as the apply asks it.
 */
const declaredPath = (args: {
  path: FormationPath;
  properties: Record<string, unknown>;
  read: () => string | null | undefined;
}): string | null | undefined => {
  if (!isLiteralPath(args)) return undefined;
  try {
    return args.read();
  } catch {
    return null;
  }
};

const declaredProperties = (properties: unknown): Record<string, unknown> => {
  return isPlainObject(properties)
    ? normalizeDeclaredProperties(properties)
    : {};
};

/** A stored resource, named by its id and, when path-addressed, its path. */
const storedTarget = async (args: {
  type: string;
  path: FormationPath | undefined;
  resourceId: string;
}): Promise<FormationTarget> => {
  const { type, resourceId } = args;
  const stored = args.path ? await args.path.stored(resourceId) : null;
  return stored?.path
    ? { type, id: resourceId, path: stored.path }
    : { type, id: resourceId };
};

/** A create, asked on the collection and the path it declares. */
const createTarget = (args: {
  type: string;
  path: FormationPath | undefined;
  properties: Record<string, unknown>;
}): FormationTarget => {
  const { type, path, properties } = args;
  if (!path) return { type };
  const created = declaredPath({
    path,
    properties,
    read: () => {
      return path.key(properties);
    },
  });
  return created ? { type, path: created } : { type };
};

/**
 * The one answer the pre-flight and the apply's admission give. A child is
 * named under its parent; with the parent not yet known (a reference resolved
 * at deploy, or a stored parent gone) it is asked on the parent's collection,
 * which reaches every child, and the apply asks again on the resolved name.
 */
export const formationTarget = async (args: {
  authorization: FormationActionAuthorization;
  /** The stored resource's physical id; `null` for a create. */
  resourceId: string | null;
  properties: unknown;
}): Promise<FormationTarget> => {
  const { authorization, resourceId } = args;
  const { parent, path, srnResourceType: type } = authorization;
  const properties = declaredProperties(args.properties);
  if (authorization.srnResourceId) {
    return { type, id: authorization.srnResourceId };
  }
  if (parent) {
    const parentId = resourceId
      ? await parent.stored(resourceId)
      : parent.declared(properties);
    if (!parentId) return { type: parent.type };
    return {
      parent: { type: parent.type, id: parentId },
      type,
      ...(resourceId ? { id: resourceId } : {}),
    };
  }
  if (resourceId) return storedTarget({ type, path, resourceId });
  return createTarget({ type, path, properties });
};

/**
 * Where an update of a stored path-addressed resource moves it, asked as the
 * apply asks a move; `null` when it states no move, or none known before deploy.
 */
export const formationMoveTarget = async (args: {
  authorization: FormationActionAuthorization;
  resourceId: string;
  properties: unknown;
}): Promise<FormationTarget | null> => {
  const { path, srnResourceType: type } = args.authorization;
  if (!path) return null;
  const stored = await path.stored(args.resourceId);
  if (!stored) return null;
  const properties = declaredProperties(args.properties);
  const moved = declaredPath({
    path,
    properties,
    read: () => {
      return path.moved({ properties, stored });
    },
  });
  if (moved === undefined) return null;
  return moved === null ? { type } : { type, path: moved };
};
