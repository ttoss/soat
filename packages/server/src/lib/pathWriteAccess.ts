import { authorizationDenied, type RefusedBy } from './authorizationDenial';
import { projectPathSrn, projectSrn } from './srnNames';
import { buildRequestTagContext, buildResourceTagContext } from './tags';

/** The credential a path write is checked against, as every caller holds it. */
export type PathWriteIsAllowed = ((args: {
  projectPublicId: string;
  action: string;
  resource?: string;
  resources?: string[];
  resourceType?: string;
  context?: Record<string, string>;
}) => Promise<boolean>) & { refusedBy?: RefusedBy };

/**
 * Who writes a path and as which action. Required by every lib writer that
 * stores a caller path on a path-addressed type, so no site can skip the check.
 */
export type PathWrite = {
  isAllowed: PathWriteIsAllowed;
  action: string;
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
  try {
    return { path: args.key() };
  } catch (error) {
    return { path: null, refusal: error };
  }
};

/**
 * A write of a path-addressed resource at a path in a known project: a create
 * (judged with the tags it writes) or a move (judged with the moved resource's
 * tags), authorized on its type's collection and its path alias,
 * `srn:project/{project}/path/{path}`: a grant on either admits it.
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
  const resource = projectSrn({
    projectId: args.projectPublicId,
    type: args.resourceType,
  });
  const alias = key.path
    ? projectPathSrn({ projectId: args.projectPublicId, path: key.path })
    : null;
  const allowed = await args.pathWrite.isAllowed({
    projectPublicId: args.projectPublicId,
    action,
    resource,
    resources: alias ? [alias] : [],
    resourceType: args.resourceType,
    context:
      'resource' in args.tags
        ? buildResourceTagContext({
            resourceType: args.resourceType,
            tags: args.tags.resource,
          })
        : buildRequestTagContext(args.tags.request),
  });
  if (!allowed) {
    const denied = { action, resource: alias ?? resource };
    throw authorizationDenied({
      ...(args.pathWrite.isAllowed.refusedBy?.(denied) ?? {
        principal: { type: 'caller', id: null },
        denial: null,
      }),
      denied: [denied],
    });
  }
  if ('refusal' in key) throw key.refusal;
};
