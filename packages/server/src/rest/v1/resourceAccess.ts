/**
 * The authorization preamble every route that acts on **one** resource shares.
 *
 * The check names the resource, never the project wildcard. Probing a policy
 * with `srn:project/<project>/<type>` is something a statement naming one resource
 * can never match, so a policy scoped to one tool or one eval would reach
 * *nothing* while an action-only one reached every sibling in the project.
 * Naming the resource is also what lets an agent `policy_ids` be scoped to
 * one of them, since a boundary may only promise the granularity the caller
 * path enforces.
 *
 * The two refusals are a deliberate contract rather than an accident of which
 * helper each route reached for:
 *
 * - a **read** a caller may not perform is `404`, so a resource in a project
 *   they cannot see — or one their policy does not name — does not announce its
 *   existence, unless a policy's declared `denial` refused it or another read
 *   the caller holds already shows them the resource: that answers as a write
 *   does (see {@link readRefusal});
 * - a **write** is `403`, so a caller who can read a resource is told plainly
 *   that changing it is refused — unless the resource is in a project
 *   they reach for nothing, where that would leak existence and it is `404`
 *   instead. See {@link beyondReach}.
 *
 * Which one a route picks follows what its **action** does, not which helper it
 * reaches for: a cross-project read answered `403` would announce across a
 * tenant boundary that the resource exists.
 *
 * An id that names nothing at all is `404` under both.
 *
 * `actors.ts` and `secrets.ts` are the exception, and say so at their own call
 * sites: they answer `403` on a denied read inside a project the caller
 * reaches, so they share the preamble at that shape.
 *
 * A resource outside the caller's credential is `404` under every shape, for
 * the reason {@link beyondReach} gives.
 */
import type { AuthUser, Context } from 'src/Context';
import {
  type DomainError,
  notFound as notFoundError,
  type NotFoundCode,
} from 'src/errors';
import { callerDenied, requestRefusal } from 'src/lib/authorizationDenial';
import { policySetsConcernProject } from 'src/lib/iam';
import { policyGroupsAllow } from 'src/lib/permissions';
import type { ResourceScope } from 'src/lib/resourceAccessor';
import { findSharedUse } from 'src/lib/resourceReferences';
import { findGranteeScope } from 'src/lib/shares';
import { isSrnId } from 'src/lib/srn';
import { projectSrn, type SrnParent } from 'src/lib/srnNames';
import { buildResourceTagContext } from 'src/lib/tags';
import { recordAuthorizationDecision } from 'src/middleware/audit';

import {
  assertCredentialProjectScope,
  type AuthenticatedContext,
  requireAuth,
} from './helpers';

/**
 * What the route hands its lib calls afterwards. Authorization is settled by
 * then, and narrowing to the resource's own project keeps a later lookup from
 * reaching past it.
 */
export type ResourceAccess = { projectIds: number[]; projectPublicId: string };

/**
 * Whether nothing the caller holds concerns the resource's project.
 *
 * A write refusal names a resource, so on its own it doubles as an existence
 * oracle: `403` for a resource that is there, `404` for an id that is not. That
 * is the right trade *inside* a project the caller's policies concern — being
 * told plainly that a tool is off limits tells them nothing they could not
 * already work out — and the wrong one across a tenant boundary, where
 * it confirms a resource exists to someone with no business knowing it does.
 *
 * The question is which **project** the caller's policy set is about, not which
 * action it permits there. `resolveProjectIds` answers the second and cannot
 * stand in for the first: a statement naming one tool matches no type-level
 * probe, so it reports zero reachable projects while plainly concerning the
 * project that tool is in. Reading that as a tenant boundary would hide a
 * sibling the caller *can* see — the very refusal that must be stated plainly.
 *
 * `policySetsConcernProject` asks the first question directly, over the
 * effective policy sets for this request, matching each project segment as
 * `isAllowed` does — `*`, a glob, or an unrestricted grant.
 *
 * A caller whose policies name **no** project is beyond every boundary rather
 * than inside none: nothing they hold concerns this project, so the least
 * privileged caller there is gets the same `404` as a made-up id.
 *
 * The net effect is that a denied write never says more than a denied read of
 * the same resource would. What must never happen is the two *disagreeing* — a
 * write answering `404` while the caller's own `GET` answers `200`. The `403`
 * itself is not the problem: a caller who can read a resource still gets it
 * when they may not change it.
 *
 * Asked only once a call is already refused, so the permitted path pays nothing
 * for it.
 */
const beyondReach = async (args: {
  ctx: AuthenticatedContext;
  projectPublicId: string;
}): Promise<boolean> => {
  const { authUser } = args.ctx;
  const [sets, links] = await Promise.all([
    authUser.getPolicies(args.projectPublicId),
    authUser.getSrnLinks(projectSrn({ projectId: args.projectPublicId })),
  ]);
  return !policySetsConcernProject({
    sets,
    projectPublicId: args.projectPublicId,
    links,
  });
};

/**
 * Whether the caller's credential is pinned to a project other than the
 * resource's. Such a credential reaches nothing there whatever its owner's
 * role, so the resource is beyond it exactly as it is beyond a caller whose
 * policies name no project there.
 */
const outsideCredential = (args: {
  ctx: AuthenticatedContext;
  projectPublicId: string;
}): boolean => {
  const { authUser } = args.ctx;
  const scopedProject =
    authUser.apiKeyProjectPublicId ?? authUser.oauthProjectPublicId;
  return !!scopedProject && scopedProject !== args.projectPublicId;
};

/**
 * Whether a share makes the resource visible from the credential's own
 * project: a tool or agent an accepted share reaches, or a share addressed to
 * it. The grantee already reads it there, so a refusal on its own route states
 * the binding: a `404` would contradict the grantee's own `GET`.
 */
const sharedWithCredential = async (args: {
  ctx: AuthenticatedContext;
  resourceType: string;
  resourceId: string;
}): Promise<boolean> => {
  const { authUser } = args.ctx;
  const projectPublicId =
    authUser.apiKeyProjectPublicId ?? authUser.oauthProjectPublicId;
  if (!projectPublicId) return false;
  if (args.resourceType === 'share') {
    const scope = await findGranteeScope({
      shareId: args.resourceId,
      projectPublicId,
    });
    return scope !== null;
  }
  if (args.resourceType !== 'tool' && args.resourceType !== 'agent') {
    return false;
  }
  const shared = await findSharedUse({
    resourceType: args.resourceType,
    id: args.resourceId,
    projectPublicId,
  });
  return shared !== null;
};

/**
 * The error for a caller refused an action on one resource they addressed by
 * id: the module's own `notFound` when the resource is outside their
 * credential or {@link beyondReach}, `FORBIDDEN` otherwise. The caller named
 * the resource, never its project, so naming that project back — or answering
 * anything but the `404` a made-up id gets — confirms the resource exists.
 *
 * Every by-id refusal goes through here, so the line between `403` and `404`
 * is drawn once.
 */
export const resourceRefusal = async (args: {
  ctx: Context;
  projectPublicId: string;
  notFound: DomainError;
  action: string;
  resource: string;
}): Promise<DomainError> => {
  const { ctx, projectPublicId } = args;
  requireAuth(ctx);
  if (
    outsideCredential({ ctx, projectPublicId }) ||
    (await beyondReach({ ctx, projectPublicId }))
  ) {
    return args.notFound;
  }
  return callerDenied({
    authUser: ctx.authUser,
    action: args.action,
    resource: args.resource,
  });
};

/**
 * A refusal a policy's declared `denial` decided: a read it refuses answers
 * as a write does, since the denial is a statement for the caller to read.
 */
const refusedWithDenial = (args: {
  ctx: Context & { authUser: AuthUser };
  args: { action: string };
  resource: string;
}): boolean => {
  return (
    requestRefusal({
      authUser: args.ctx.authUser,
      action: args.args.action,
      resource: args.resource,
    }).denial !== null
  );
};

/**
 * Whether a read in `shownBy` the caller holds on `resource` already shows
 * it to them. Asked through `policyGroupsAllow` rather than `isAllowed`, so
 * the probe is neither audited nor admitted as a check of its own.
 */
const shownToCaller = async (args: {
  ctx: AuthenticatedContext;
  projectPublicId: string;
  resource: string;
  context: Record<string, string>;
  shownBy: readonly string[];
}): Promise<boolean> => {
  if (args.shownBy.length === 0) return false;
  const { authUser } = args.ctx;
  const [groups, links] = await Promise.all([
    authUser.getLabeledPolicies(args.projectPublicId),
    authUser.getSrnLinks(args.resource),
  ]);
  const chain = { name: args.resource, links, tagBags: [] };
  return args.shownBy.some((action) => {
    return policyGroupsAllow({
      groups,
      chain,
      action,
      context: args.context,
    });
  });
};

/**
 * The error for a refused read of one resource: its `notFound`, unless a
 * policy's declared `denial` refused it or a read in `shownBy` already shows
 * the resource to the caller. Then the `404` would contradict what the caller
 * reads elsewhere, so it is {@link resourceRefusal}'s answer.
 */
export const readRefusal = async (args: {
  ctx: Context;
  projectPublicId: string;
  notFound: DomainError;
  action: string;
  resource: string;
  context: Record<string, string>;
  /** The reads that list or get this same resource. */
  shownBy: readonly string[];
}): Promise<DomainError> => {
  const { ctx } = args;
  requireAuth(ctx);
  const stated =
    refusedWithDenial({ ctx, args, resource: args.resource }) ||
    (await shownToCaller({ ...args, ctx }));
  if (!stated) return args.notFound;
  return resourceRefusal(args);
};

/**
 * One by-id check: returns when the caller may perform it, else throws
 * {@link resourceRefusal}'s answer for it.
 */
export const requireAllowed = async (args: {
  ctx: Context;
  check: Parameters<AuthUser['isAllowed']>[0] & { resource: string };
  notFound: DomainError;
}): Promise<void> => {
  const { ctx, check } = args;
  requireAuth(ctx);
  if (await ctx.authUser.isAllowed(check)) return;
  throw await resourceRefusal({
    ctx,
    projectPublicId: check.projectPublicId,
    notFound: args.notFound,
    action: check.action,
    resource: check.resource,
  });
};

const missingIdOf = (args: {
  missingId?: string;
  resourceId?: string;
  parent?: SrnParent;
}): string => {
  return args.missingId ?? args.resourceId ?? args.parent?.id ?? '';
};

/**
 * The tags come off the same row the SRN names — `scope`, not a second
 * lookup — so a `iam:ResourceTag/<key>` condition can never be evaluated
 * against one resource while the SRN names another.
 */
const checkContext = (args: {
  resourceType: string;
  scope: ResourceScope;
  actionContext?: Record<string, string>;
}): Record<string, string> => {
  return {
    ...buildResourceTagContext({
      resourceType: args.resourceType,
      tags: args.scope.tags,
    }),
    ...args.actionContext,
  };
};

export const authorizeResource = async (args: {
  ctx: Context;
  /**
   * Where the resource lives and what it is tagged with, from the module's
   * `accessor.findScope` — or its **parent's**, for a nested resource that
   * carries no project of its own. `null` means the id names nothing, which is
   * the `404` below.
   */
  scope: ResourceScope | null;
  /** The type the SRN names. */
  resourceType: string;
  /** The parent a nested `resourceType` sits under. */
  parent?: SrnParent;
  /**
   * The reads that show the caller what it asked for, from `readsShowing`
   * (a run's, not its orchestration's); see {@link readRefusal}. Read only
   * when `onDenied` is `hide`.
   */
  shownBy: readonly string[];
  /** The id the SRN names; absent for the collection. */
  resourceId?: string;
  action: string;
  /** What a refusal reads as; see the module comment. */
  onDenied: 'hide' | 'refuse';
  /**
   * The noun a `404` names, e.g. `Tool`. Usually the scope's own noun: on a
   * nested route whose parent id is in the path, the parent is what could not
   * be reached — a child that is simply missing is the lib's own `404`.
   */
  label: string;
  /** The id a `404` names, when it is not the one the SRN names. */
  missingId?: string;
  /**
   * The module's own not-found code, where it has one
   * (`ORCHESTRATION_RUN_NOT_FOUND`). Defaults to `RESOURCE_NOT_FOUND`, and must
   * match what the module's accessor throws — a preamble that answers a
   * different code for the same absence is the shape split
   * `errorShapeContract.test.ts` exists to prevent.
   */
  errorCode?: NotFoundCode;
  /** The action keys the check carries, beside the resource's tags. */
  actionContext?: Record<string, string>;
}): Promise<ResourceAccess> => {
  const { ctx } = args;
  requireAuth(ctx);

  const notFound = notFoundError({
    noun: args.label,
    id: missingIdOf(args),
    code: args.errorCode,
  });

  if (!args.scope) throw notFound;

  // Refused before `isAllowed`, which an admin-owned key would pass, and
  // recorded here because nothing else records it.
  if (outsideCredential({ ctx, projectPublicId: args.scope.projectPublicId })) {
    const shared =
      args.resourceId !== undefined &&
      (await sharedWithCredential({
        ctx,
        resourceType: args.resourceType,
        resourceId: args.resourceId,
      }));
    if (shared) {
      assertCredentialProjectScope({
        ctx,
        requestedProjectPublicId: args.scope.projectPublicId,
        action: args.action,
      });
    }
    recordAuthorizationDecision(ctx, { action: args.action, allowed: false });
    throw notFound;
  }

  const resource = projectSrn({
    projectId: args.scope.projectPublicId,
    type: args.resourceType,
    parent: args.parent,
    id: args.resourceId,
  });
  const context = checkContext({ ...args, scope: args.scope });
  const allowed = await ctx.authUser.isAllowed({
    projectPublicId: args.scope.projectPublicId,
    action: args.action,
    resource,
    context,
  });

  if (!allowed) {
    if (args.onDenied === 'hide') {
      throw await readRefusal({
        ctx,
        projectPublicId: args.scope.projectPublicId,
        notFound,
        action: args.action,
        resource,
        context,
        shownBy: args.shownBy,
      });
    }
    throw await resourceRefusal({
      ctx,
      projectPublicId: args.scope.projectPublicId,
      notFound,
      action: args.action,
      resource,
    });
  }

  return {
    projectIds: [args.scope.projectId],
    projectPublicId: args.scope.projectPublicId,
  };
};

/** What an item route hands {@link makeItemRouteAuthorizer} per call. */
type ItemRouteArgs = {
  ctx: Context;
  action: string;
  actionContext?: Record<string, string>;
};

/**
 * The binding of {@link authorizeResource} to one module: where the scope comes
 * from, what the SRN calls the resource, which path parameter names it, and the
 * noun a `404` uses. Most modules need exactly that and nothing else, so the
 * repetition lives here instead of once per module.
 *
 * A **nested** type binds its **parent**, which carries the project:
 * `/evals/:eval_id/runs/:eval_run_id` loads the eval's scope and authorizes
 * against `…/eval/<eval_id>/eval_run/<eval_run_id>`, or the runs collection
 * on a route naming no run. A child id no name can hold is checked on the
 * collection, which allows no more.
 */
export const makeItemRouteAuthorizer = (config: {
  /** Usually `<accessor>.findScope` from the module's `lib/` accessor. */
  findScope: (args: { id: string }) => Promise<ResourceScope | null>;
  /** The type the SRN names. */
  resourceType: string;
  /** For a nested type, its parent's: `param` then names the parent. */
  parentType?: string;
  /** For a nested type, the `ctx.params` key carrying the child's id. */
  childParam?: string;
  /** The `ctx.params` key carrying the public id, e.g. `tool_id`. */
  param: string;
  label: string;
  /** See {@link authorizeResource}'s `errorCode`. */
  errorCode?: NotFoundCode;
  /** See {@link authorizeResource}'s `shownBy`. */
  shownBy: readonly string[];
}) => {
  const authorize = async (
    args: ItemRouteArgs & { onDenied: 'hide' | 'refuse' }
  ): Promise<ResourceAccess> => {
    const id: string = args.ctx.params[config.param];
    const childId: unknown = config.childParam
      ? args.ctx.params[config.childParam]
      : undefined;
    const nested = config.parentType
      ? {
          parent: { type: config.parentType, id },
          resourceId:
            typeof childId === 'string' && isSrnId(childId)
              ? childId
              : undefined,
          missingId: id,
        }
      : { resourceId: id };

    return authorizeResource({
      ctx: args.ctx,
      scope: await config.findScope({ id }),
      resourceType: config.resourceType,
      ...nested,
      label: config.label,
      errorCode: config.errorCode,
      shownBy: config.shownBy,
      action: args.action,
      onDenied: args.onDenied,
      actionContext: args.actionContext,
    });
  };

  return {
    /** A read: a refusal is indistinguishable from absence. */
    authorizeRead: (args: ItemRouteArgs): Promise<ResourceAccess> => {
      return authorize({ ...args, onDenied: 'hide' });
    },
    /** Anything that changes the resource or runs it: a refusal says so. */
    authorizeWrite: (args: ItemRouteArgs): Promise<ResourceAccess> => {
      return authorize({ ...args, onDenied: 'refuse' });
    },
    /**
     * The refusal named outright, for the module whose existing contract does
     * not follow the read/write rule — `secrets.ts` answers `403` on a denied
     * read, and preserving that is not the same decision as making a read hide.
     */
    authorize,
  };
};
