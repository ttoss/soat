import type { Context } from '../Context';
import type { RefusedBy } from '../lib/authorizationDenial';
import type { PolicySets } from '../lib/iam';
import { extractProjectIdsFromPolicies } from '../lib/policyProjectIds';
import { isSrnId } from '../lib/srn';
import { projectPathSrn, projectSrn, type SrnParent } from '../lib/srnNames';

export type IsAllowedFn = ((args: {
  projectPublicId: string;
  action: string;
  resource?: string;
  resourceType?: string;
}) => Promise<boolean>) & { refusedBy?: RefusedBy };

/**
 * SRN a project probe asks on: the path or the resource a write names, else
 * the type's collection so resource-scoped policies are enforced, else the
 * project, used only where the project itself is the target. A named id no
 * name can hold is probed on its collection, and such a parent id on every
 * parent's, which allows no more.
 */
export type ScopingTarget = {
  resourceType?: string;
  /** The parent a nested `resourceType` sits under; with no `id`, every parent. */
  resourceParent?: SrnParent;
  /** The resource a write names, when its SRN is known before it exists. */
  resourceId?: string;
  /** The path a path-addressed write names. */
  resourcePath?: string;
};

const namedId = (id: unknown): string | undefined => {
  return typeof id === 'string' && isSrnId(id) ? id : undefined;
};

export const scopingSrn = (
  args: ScopingTarget & { projectPublicId: string }
): string => {
  const alias = args.resourcePath
    ? projectPathSrn({
        projectId: args.projectPublicId,
        path: args.resourcePath,
      })
    : null;
  return (
    alias ??
    projectSrn({
      projectId: args.projectPublicId,
      type: args.resourceType,
      parent: args.resourceParent && {
        type: args.resourceParent.type,
        id: namedId(args.resourceParent.id),
      },
      id: namedId(args.resourceId),
    })
  );
};

/** The project ids of `projectPublicIds` (every project when `null`) it may reach. */
const filterAccessibleProjects = async (args: {
  projectPublicIds: string[] | null;
  action: string;
  resourceType?: string;
  resourceParent?: SrnParent;
  resourceId?: string;
  resourcePath?: string;
  isAllowed: IsAllowedFn;
  db: Context['db'];
}): Promise<number[]> => {
  if (args.projectPublicIds?.length === 0) return [];
  const projects = await args.db.Project.findAll(
    args.projectPublicIds ? { where: { publicId: args.projectPublicIds } } : {}
  );
  const accessible: number[] = [];
  for (const proj of projects) {
    const allowed = await args.isAllowed({
      projectPublicId: proj.publicId as string,
      action: args.action,
      resourceType: args.resourceType,
      resource: scopingSrn({
        projectPublicId: proj.publicId as string,
        resourceType: args.resourceType,
        resourceParent: args.resourceParent,
        resourceId: args.resourceId,
        resourcePath: args.resourcePath,
      }),
    });
    if (allowed) accessible.push(proj.id as number);
  }
  return accessible;
};

/**
 * The projects a grant's sets name, or `null` when one names every project. A
 * grant reaches no project its own sets do not name, whatever caps it.
 */
const projectsNamedByGrant = (sets: PolicySets): string[] | null => {
  const named = new Set<string>();
  for (const docs of sets) {
    const ids = extractProjectIdsFromPolicies(docs);
    if (ids === undefined) return null;
    for (const id of ids) named.add(id);
  }
  return [...named];
};

/**
 * The project ids a request may read for `action`:
 * - a named project → `[id]` when allowed, else `null`;
 * - none named, pinned → the pinned project, probed the same way;
 * - none named, unrestricted → `undefined` (no project filter);
 * - none named otherwise → every project the grant names that it may reach.
 */
export const resolveReachableProjectIds = async (args: {
  projectPublicId?: string;
  action: string;
  resourceType?: string;
  resourceParent?: SrnParent;
  resourceId?: string;
  resourcePath?: string;
  pinned: string | null;
  unrestricted: boolean;
  grantSets: () => Promise<PolicySets>;
  isAllowed: IsAllowedFn;
  db: Context['db'];
}): Promise<number[] | null | undefined> => {
  const named = args.projectPublicId ?? args.pinned;
  if (named !== null) {
    if (args.pinned !== null && named !== args.pinned) return null;
    const [id] = await filterAccessibleProjects({
      ...args,
      projectPublicIds: [named],
    });
    return id === undefined ? null : [id];
  }
  if (args.unrestricted) return undefined;
  return filterAccessibleProjects({
    ...args,
    projectPublicIds: projectsNamedByGrant(await args.grantSets()),
  });
};
