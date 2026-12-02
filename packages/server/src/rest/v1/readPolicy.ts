import type { Context } from 'src/Context';
import type { CompiledPolicy, ListParent } from 'src/lib/policyCompiler';
import {
  compileAcrossPolicySets,
  readScopePolicySets,
} from 'src/lib/scopePolicySets';
import { isSrnId } from 'src/lib/srn';

import { type AuthenticatedContext, requireAuth } from './helpers';

/**
 * The row filter a list or search applies, whether or not the caller named
 * `project_id`: without it, the read spans several projects and the filter
 * must hold in each.
 */
export const compileReadPolicy = async (args: {
  ctx: AuthenticatedContext;
  projectPublicId: string | undefined;
  projectIds: number[] | undefined;
  action: string;
  resourceType: string;
  /** The parent every listed row sits under, for a nested type. */
  parent?: ListParent;
  columnRoot?: string;
}): Promise<CompiledPolicy> => {
  return compileAcrossPolicySets({
    policySets: await readScopePolicySets({
      getPolicies: args.ctx.authUser.getPolicies,
      getSrnLinks: args.ctx.authUser.getSrnLinks,
      projectPublicId: args.projectPublicId,
      projectIds: args.projectIds,
    }),
    action: args.action,
    resourceType: args.resourceType,
    parent: args.parent,
    columnRoot: args.columnRoot,
  });
};

/**
 * The one untagged parent a list names, else every parent: an id no name can
 * hold names no row, so the list's own filter already answers it.
 */
export const namedListParent = (id: unknown): ListParent | undefined => {
  return typeof id === 'string' && isSrnId(id) ? { id, tags: null } : undefined;
};

/**
 * One parent's children narrowed to the rows evaluation allows, once the
 * caller is allowed the list: `null` when it allows none.
 */
export const compileChildList = async (args: {
  ctx: Context;
  projectPublicId: string;
  action: string;
  resourceType: string;
  parentId: string;
}): Promise<Record<string, unknown> | null> => {
  requireAuth(args.ctx);
  const { where, hasAccess } = await compileReadPolicy({
    ctx: args.ctx,
    projectPublicId: args.projectPublicId,
    projectIds: undefined,
    action: args.action,
    resourceType: args.resourceType,
    parent: { id: args.parentId, tags: null },
  });
  return hasAccess ? where : null;
};
