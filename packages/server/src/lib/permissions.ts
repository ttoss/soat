import {
  type AuthorizationCheck,
  createAuthorizer,
  createRefusals,
  type LabeledPolicySets as LibraryLabeledPolicySets,
} from '@ttoss/iam';
import createDebug from 'debug';

import type { DeniedPrincipal, RefusedBy } from './authorizationDenial';
import type { PolicyOwner } from './iam';
import { IAM_EVALUATOR } from './iamEngine';
import { buildSrn } from './srn';
import type { SrnChain, SrnLink } from './srnEvaluation';

const log = createDebug('naturali-engine:permissions');

/**
 * Rejects an authorization check that names no project.
 *
 * Every project authorization in the codebase funnels through
 * `createPolicySetsIsAllowed` below, which makes this the one place that can
 * make "the route failed to resolve a project" a **safe, uniform outcome** for
 * every module at once, instead of a per-module hazard.
 *
 * Without it the missing value flows onward: an admin's wildcard set allows
 * without ever inspecting `projectPublicId`, and the granted check then hands
 * `undefined` to the usage-attribution wrapper, whose `Project.findOne` throws
 * on the undefined `WHERE` binding — a raw 500 on a route that is otherwise
 * fine. Denying instead is the correct direction: a check that cannot
 * name its project has not proven access to one, so it gets `403`, no usage is
 * attributed, and the cause is logged rather than swallowed.
 *
 * This is a backstop, not the contract. `ProjectOwned` in `rest/v1/helpers.ts`
 * is what makes a resource missing `project_id` a compile error; this catches
 * the paths types cannot reach (an association that resolved empty, a project
 * deleted mid-request).
 */
const hasProjectPublicId = (args: {
  projectPublicId: string;
  action: string;
}): boolean => {
  if (typeof args.projectPublicId === 'string' && args.projectPublicId !== '') {
    return true;
  }
  log(
    'isAllowed: denying action=%s — no projectPublicId (got %o)',
    args.action,
    args.projectPublicId
  );
  return false;
};

/** Policy sets grouped by the principal they belong to, so a refusal names it. */
export type LabeledPolicySets = LibraryLabeledPolicySets<
  DeniedPrincipal,
  PolicyOwner
>;

export { unlabelPolicySets } from '@ttoss/iam';

type PolicySetsCheck = AuthorizationCheck & {
  projectPublicId: string;
  /** A shared resource of the same project the resource is reached through. */
  via?: string;
};

/**
 * Loads the live ancestor links of a name for the project a check acts in:
 * its project's current group, and the acting project when it accepted a
 * share of the resource.
 */
export type LoadSrnLinks = (args: {
  name: string;
  actingProjectPublicId?: string;
  via?: string;
}) => Promise<SrnLink[]>;

const { policyGroupsAllow: groupsAllow } = createRefusals({
  evaluator: IAM_EVALUATOR,
});

/**
 * Whether `groups` allow `check`, as the request evaluator decides it, but
 * neither recorded as a refusal nor audited: for asking what else a caller may
 * do once a check is already refused.
 */
export const policyGroupsAllow = (args: {
  groups: LabeledPolicySets;
  chain: SrnChain | null;
  action: string;
  context?: Record<string, string>;
}): boolean => {
  return groupsAllow(args);
};

/**
 * Authorizer over policy sets that must each allow the request, confined to
 * one project. `getSets` is read per check of its project, so a revoked policy
 * takes effect on the next one. `refusedBy` names the first group whose set
 * refused a check and its denial; a refusal by the project guards names none.
 */
export const createPolicySetsIsAllowed = (args: {
  /** Whose refusal a check no set recorded is: a project guard's. */
  principal: DeniedPrincipal;
  projectPublicId?: string;
  getSets: (projectPublicId: string) => Promise<LabeledPolicySets>;
  loadLinks: LoadSrnLinks;
}): ((reqArgs: PolicySetsCheck) => Promise<boolean>) & {
  refusedBy: RefusedBy;
} => {
  const authorizer = createAuthorizer<DeniedPrincipal, PolicySetsCheck>({
    evaluator: IAM_EVALUATOR,
    getSets: (check) => {
      return args.getSets(check.projectPublicId);
    },
    loadLinks: ({ name, check }) => {
      return args.loadLinks({
        name,
        actingProjectPublicId: check.projectPublicId,
        via: check.via,
      });
    },
    defaultResource: (check) => {
      return buildSrn({
        steps: [{ type: 'project', id: check.projectPublicId }],
      });
    },
  });
  const check = async (reqArgs: PolicySetsCheck): Promise<boolean> => {
    if (
      !hasProjectPublicId({
        projectPublicId: reqArgs.projectPublicId,
        action: reqArgs.action,
      })
    ) {
      return false;
    }

    // Hard project scope: a scoped credential never reaches another project.
    if (
      args.projectPublicId &&
      reqArgs.projectPublicId !== args.projectPublicId
    ) {
      return false;
    }

    return authorizer.isAllowed(reqArgs);
  };
  const refusedBy: RefusedBy = (query) => {
    return (
      authorizer.refusedBy(query) ?? { principal: args.principal, denial: null }
    );
  };
  return Object.assign(check, { refusedBy });
};

/**
 * `around` in place of `isAllowed`, still naming what `isAllowed` refused:
 * every wrapper of a request's authorizer goes through it.
 */
export const wrapIsAllowed = <Check>(args: {
  isAllowed: ((check: Check) => Promise<boolean>) & { refusedBy: RefusedBy };
  around: (check: Check) => Promise<boolean>;
}): ((check: Check) => Promise<boolean>) & { refusedBy: RefusedBy } => {
  return Object.assign(args.around, { refusedBy: args.isAllowed.refusedBy });
};
