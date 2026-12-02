import { normalizeDeclaredProperties } from './formationsProperties';
import type {
  FormationCreatePath,
  FormationModuleAuthorization,
  FormationTarget,
} from './formationsTypes';
import { isPlainObject } from './plainObject';

type SrnAuthorization = Exclude<
  FormationModuleAuthorization,
  { operatorRegistered: true }
>;

/**
 * The path a create declares by literal values; `undefined` when it has none
 * or a value resolves only at deploy, where the apply asks on the resolved path.
 */
const declaredCreatePath = (args: {
  createPath: FormationCreatePath | undefined;
  properties: Record<string, unknown>;
}): string | undefined => {
  if (!args.createPath) return undefined;
  const { properties } = args;
  const literal = args.createPath.fields.every((field) => {
    const value = properties[field];
    return value === undefined || value === null || typeof value === 'string';
  });
  if (!literal) return undefined;
  try {
    return args.createPath.key(properties) ?? undefined;
  } catch {
    return undefined;
  }
};

/**
 * The one answer the pre-flight and the apply's admission give. A child is
 * named under its parent; with the parent not yet known (a reference resolved
 * at deploy, or a stored parent gone) it is asked on the parent's collection,
 * which reaches every child, and the apply asks again on the resolved name.
 */
export const formationTarget = async (args: {
  authorization: SrnAuthorization;
  /** The stored resource's physical id; `null` for a create. */
  resourceId: string | null;
  properties: unknown;
}): Promise<FormationTarget> => {
  const { authorization, resourceId } = args;
  const { parent, srnResourceType: type } = authorization;
  const properties = isPlainObject(args.properties)
    ? normalizeDeclaredProperties(args.properties)
    : {};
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
  if (resourceId) return { type, id: resourceId };
  const path = declaredCreatePath({
    createPath: authorization.createPath,
    properties,
  });
  return path === undefined ? { type } : { type, path };
};
