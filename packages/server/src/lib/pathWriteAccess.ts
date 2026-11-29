import {
  authorizationDenied,
  type DeniedPrincipal,
  type RefusedBy,
} from './authorizationDenial';
import { buildSrn } from './iam';
import { pathAddressedResourceTypes } from './policyCompiler';
import { buildRequestTagContext, buildResourceTagContext } from './tags';

/** The credential a path write is checked against, as every caller holds it. */
export type PathWriteIsAllowed = ((args: {
  projectPublicId: string;
  action: string;
  resource?: string;
  context?: Record<string, string>;
}) => Promise<boolean>) & { refusedBy?: RefusedBy };

/**
 * Who writes a path and as which action. Required by every lib writer that
 * stores a caller path on a path-addressed type, so no site can skip the check.
 */
export type PathWrite = {
  isAllowed: PathWriteIsAllowed;
  action: string;
  /** Whom a refusal names when the authorizer recorded none. */
  principal?: DeniedPrincipal;
};

/**
 * The key a write names, read before it is authorized. A write with no path,
 * or a key that cannot be read, is judged on `{type}:*`, so a caller without
 * the action learns nothing about it; the refusal is thrown once allowed.
 */
export const readPathKey = (args: {
  resourceType: string;
  key: () => string | null;
}): { path: string | null; refusal?: unknown } => {
  if (!pathAddressedResourceTypes().includes(args.resourceType)) {
    throw new Error(`'${args.resourceType}' declares no pathColumn`);
  }
  try {
    return { path: args.key() };
  } catch (error) {
    return { path: null, refusal: error };
  }
};

/**
 * A write of a path-addressed resource at a path in a known project: a create
 * (judged with the tags it writes) or a move (judged with the moved resource's
 * tags), authorized on `srn:{project}:{type}:{path}`.
 */
export const assertPathWriteAllowed = async (args: {
  pathWrite: PathWrite;
  projectPublicId: string;
  resourceType: string;
  key: () => string | null;
  tags:
    | { resource: Record<string, string> | null | undefined }
    | { request: Record<string, string> };
}): Promise<void> => {
  const key = readPathKey(args);
  const { action } = args.pathWrite;
  const resource = buildSrn({
    projectPublicId: args.projectPublicId,
    resourceType: args.resourceType,
    resourceId: key.path ?? '*',
  });
  const allowed = await args.pathWrite.isAllowed({
    projectPublicId: args.projectPublicId,
    action,
    resource,
    context:
      'resource' in args.tags
        ? buildResourceTagContext({
            resourceType: args.resourceType,
            tags: args.tags.resource,
          })
        : buildRequestTagContext(args.tags.request),
  });
  if (!allowed) {
    const denied = { action, resource };
    throw authorizationDenied({
      ...(args.pathWrite.isAllowed.refusedBy?.(denied) ?? {
        principal: args.pathWrite.principal ?? { type: 'caller', id: null },
        denial: null,
      }),
      denied: [denied],
    });
  }
  if ('refusal' in key) throw key.refusal;
};
