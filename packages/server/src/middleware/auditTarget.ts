import type { Context } from '../Context';
import { isSrnId } from '../lib/srn';
import {
  projectSrn,
  srnIdentityAndPath,
  srnLeaf,
  srnWithLeafId,
} from '../lib/srnNames';
import { findSrnType } from '../lib/srnRegistry';

/** A route-supplied hint for an item-scoped mutation's target project/resource. */
export type AuditResourceHint = {
  projectPublicId: string;
  resourceSrn?: string;
  resourcePublicId?: string;
};

/** One authorization decision captured during a request. */
export type RecordedCheck = {
  action: string;
  /** The identity name checked, never its path alias. */
  resource: string | null;
  /** The path alias checked, when the check named one. */
  path: string | null;
  projectPublicId?: string;
  resourceType?: string | null;
  allowed: boolean;
};

/**
 * Selects the primary check for the entry. On a `403` the denied pair is primary
 * — it is the check that actually blocked the request, so labeling the entry
 * with an earlier *allowed* action would misattribute the denial. Otherwise the
 * first recorded check is primary: it is the route's own permission check, made
 * before any mutation.
 */
export const selectPrimaryIndex = (
  checks: RecordedCheck[],
  status: number
): number => {
  if (status === 403) {
    const deniedIndex = checks.findIndex((c) => {
      return !c.allowed;
    });
    if (deniedIndex >= 0) return deniedIndex;
  }
  return 0;
};

const bodyId = (body: unknown): string | null => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const id = (body as { id?: unknown }).id;
  return typeof id === 'string' ? id : null;
};

const deriveResourcePublicId = (args: {
  resourceSrn: string | null;
  status: number;
  body: unknown;
}): string | null => {
  const leafId = srnLeaf(args.resourceSrn)?.id;
  if (leafId) return leafId;

  // Creates authorize before the resource exists (on the collection), so the
  // id is captured from the response body on success instead.
  const ok = args.status >= 200 && args.status < 300;
  return ok ? bodyId(args.body) : null;
};

/**
 * The name a check that named none was about, its id a hint only when it is
 * one; `null` when its type is unknown, since no name stands for it.
 */
const hintedSrn = (args: {
  projectPublicId: string;
  type: string | undefined;
  hint: string | null;
}): string | null => {
  const { type, hint } = args;
  if (!type) return null;
  const id = hint && isSrnId(hint) ? hint : undefined;
  return projectSrn({ projectId: args.projectPublicId, type, id });
};

const isCreate = (args: {
  method: string;
  status: number;
  pathNamesResource: boolean;
}): boolean => {
  const ok = args.status >= 200 && args.status < 300;
  return ok && args.method === 'POST' && !args.pathNamesResource;
};

/**
 * A create checked on its collection records the item it made: a successful
 * `POST` naming no resource in its path, whose body is that item.
 */
const createdItemSrn = (args: {
  resourceSrn: string | null;
  created: boolean;
  body: unknown;
}): string | null => {
  const leaf = srnLeaf(args.resourceSrn);
  const id = args.created ? bodyId(args.body) : null;
  if (!args.resourceSrn || !leaf || leaf.id !== undefined || !id) {
    return args.resourceSrn;
  }
  if (findSrnType(leaf.type)?.cardinality !== 'collection') {
    return args.resourceSrn;
  }
  return srnWithLeafId({ name: args.resourceSrn, id }) ?? args.resourceSrn;
};

/**
 * Recovers the project (and, where present, the resource id) for an
 * item-scoped mutation whose `resolveProjectIds` check ran with no
 * `projectPublicId` (see {@link instrumentAuthUser}). The response body is the
 * only place that project surfaces: on success, mapped resources always
 * include `project_id` (the external, already snake_cased contract — this
 * runs inside `restRouter` and therefore
 * unwinds *before* this middleware's `finally` block reads `ctx.body`).
 */
const backfillFromResponseBody = (
  body: unknown
): { projectPublicId: string; resourcePublicId: string | null } | null => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const projectId = (body as { project_id?: unknown }).project_id;
  if (typeof projectId !== 'string') return null;
  const id = (body as { id?: unknown }).id;
  return {
    projectPublicId: projectId,
    resourcePublicId: typeof id === 'string' ? id : null,
  };
};

/**
 * Best-effort resource id for a request whose project could not be recovered
 * at all (e.g. a denied item-scoped mutation, whose response body carries no
 * resource fields). Route path params are unnamed here — the middleware is
 * generic across every route — so this only applies when the route has
 * exactly one path param, the common shape for `/<resource>/:id`-style
 * routes; multi-param routes (nested sub-resources) are left unresolved
 * rather than guessing which segment is "the" resource.
 */
const deriveTargetIdFromParams = (ctx: Context): string | null => {
  const params = ctx.params as Record<string, unknown> | undefined;
  if (!params) return null;
  const values = Object.values(params).filter((v) => {
    return typeof v === 'string';
  });
  return values.length === 1 ? (values[0] as string) : null;
};

type RecoveredTarget = {
  projectPublicId: string;
  resourceSrn: string | null;
  resourcePublicIdHint: string | null;
};

/**
 * Recovers the project for a check that carried none (see
 * `instrumentAuthUser`), in order of precedence: a route-supplied hint (see
 * {@link setAuditResourceHint}) — needed for routes whose success response
 * has no body to read, e.g. a `204` delete — then the response body (mapped
 * resources always echo `project_id`). Returns `null` when neither source
 * resolves anything.
 */
const recoverMissingProject = (ctx: Context): RecoveredTarget | null => {
  const stateHint = ctx.state?.auditResource as AuditResourceHint | undefined;
  if (stateHint) {
    return {
      projectPublicId: stateHint.projectPublicId,
      resourceSrn: stateHint.resourceSrn ?? null,
      resourcePublicIdHint: stateHint.resourcePublicId ?? null,
    };
  }

  const backfilled = backfillFromResponseBody(ctx.body);
  if (backfilled) {
    return {
      projectPublicId: backfilled.projectPublicId,
      resourceSrn: null,
      resourcePublicIdHint: backfilled.resourcePublicId,
    };
  }

  return null;
};

/**
 * Resolves the project, resource SRN, and resource id for the primary check.
 * Extracted (with {@link recoverMissingProject}) so `recordEntry` stays under
 * the cyclomatic-complexity limit.
 */
const resolveEntryTarget = (
  ctx: Context,
  primary: RecordedCheck
): {
  projectPublicId: string | null;
  resourceSrn: string | null;
  resourcePathSrn: string | null;
  resourcePublicIdHint: string | null;
} => {
  let projectPublicId = primary.projectPublicId ?? null;
  let resourceSrn = primary.resource;
  let resourcePathSrn = primary.path;
  let resourcePublicIdHint: string | null = null;

  if (!projectPublicId) {
    const recovered = recoverMissingProject(ctx);
    if (recovered) {
      const hinted = srnIdentityAndPath([recovered.resourceSrn]);
      projectPublicId = recovered.projectPublicId;
      resourceSrn = resourceSrn ?? hinted.name;
      resourcePathSrn = resourcePathSrn ?? hinted.path;
      resourcePublicIdHint = recovered.resourcePublicIdHint;
    }
  }

  resourcePublicIdHint = resourcePublicIdHint ?? deriveTargetIdFromParams(ctx);

  if (!resourceSrn && projectPublicId) {
    resourceSrn = hintedSrn({
      projectPublicId,
      type: primary.resourceType ?? undefined,
      hint: resourcePublicIdHint,
    });
  }

  return {
    projectPublicId,
    resourceSrn,
    resourcePathSrn,
    resourcePublicIdHint,
  };
};

/** The project and resource a result entry names. */
export const resolvedResource = (args: {
  ctx: Context;
  primary: RecordedCheck;
  status: number;
}): {
  projectPublicId: string | null;
  resourceSrn: string | null;
  resourcePathSrn: string | null;
  resourcePublicId: string | null;
  resourceType: string | null;
} => {
  const { ctx, status } = args;
  const target = resolveEntryTarget(ctx, args.primary);
  const resourceSrn = createdItemSrn({
    resourceSrn: target.resourceSrn,
    created: isCreate({
      method: ctx.method,
      status,
      pathNamesResource: target.resourcePublicIdHint !== null,
    }),
    body: ctx.body,
  });
  return {
    projectPublicId: target.projectPublicId,
    resourceSrn,
    resourcePathSrn: target.resourcePathSrn,
    resourcePublicId:
      target.resourcePublicIdHint ??
      deriveResourcePublicId({ resourceSrn, status, body: ctx.body }),
    resourceType: srnLeaf(resourceSrn)?.type ?? null,
  };
};
