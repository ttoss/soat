import { Op } from '@ttoss/postgresdb';

import type { PolicySets } from './iam';
import {
  type CompiledPolicy,
  compilePolicy,
  type ListParent,
} from './policyCompiler';
import { findProjectPublicIds } from './projects';
import type { SrnLink } from './srnEvaluation';
import { projectSrn } from './srnNames';

export type ScopePolicySet = {
  projectPublicId: string;
  policies: PolicySets;
  links: readonly SrnLink[];
};

/**
 * The distinct policy sets a list or search spans: the named project's, or,
 * with no `project_id`, each resolved project's. `undefined` scope (an
 * unrestricted admin) spans none, so nothing narrows it.
 */
export const readScopePolicySets = async (args: {
  getPolicies: (projectPublicId: string) => Promise<PolicySets>;
  getSrnLinks: (name: string) => Promise<SrnLink[]>;
  projectPublicId: string | undefined;
  projectIds: number[] | undefined;
}): Promise<ScopePolicySet[]> => {
  const projectPublicIds = args.projectPublicId
    ? [args.projectPublicId]
    : await findProjectPublicIds({ ids: args.projectIds ?? [] });

  const sets = await Promise.all(
    projectPublicIds.map(async (projectPublicId) => {
      const [policies, links] = await Promise.all([
        args.getPolicies(projectPublicId),
        args.getSrnLinks(projectSrn({ projectId: projectPublicId })),
      ]);
      return { projectPublicId, policies, links };
    })
  );
  const distinct = new Map<string, ScopePolicySet>();
  for (const set of sets) {
    const key = JSON.stringify([set.policies, set.links]);
    if (!distinct.has(key)) distinct.set(key, set);
  }
  return [...distinct.values()];
};

/**
 * Compiles `action` against every set the read spans. Several sets are
 * combined fail-closed: each must grant access and every row must pass each
 * set's clause.
 */
export const compileAcrossPolicySets = (args: {
  policySets: ScopePolicySet[];
  action: string;
  resourceType: string;
  parent?: ListParent;
  columnRoot?: string;
}): CompiledPolicy => {
  const compiled = args.policySets.map((set) => {
    return compilePolicy({
      policies: set.policies,
      action: args.action,
      resourceType: args.resourceType,
      projectPublicId: set.projectPublicId,
      links: set.links,
      parent: args.parent,
      columnRoot: args.columnRoot,
    });
  });
  if (
    compiled.some((entry) => {
      return !entry.hasAccess;
    })
  ) {
    return { where: {}, hasAccess: false };
  }
  if (compiled.length === 0) return { where: {}, hasAccess: true };
  if (compiled.length === 1) return compiled[0];
  return {
    where: {
      [Op.and]: compiled.map((entry) => {
        return entry.where;
      }),
    },
    hasAccess: true,
  };
};
