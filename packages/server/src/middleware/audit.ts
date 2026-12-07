import type {
  AuditCompletion,
  AuditFinalOutcome,
  AuditIntent,
  AuditIntentInput,
} from '@ttoss/audit';
import createDebug from 'debug';

import type { AuthUser, Context } from '../Context';
import { DomainError } from '../errors';
import type { ActsFor } from '../lib/actsFor';
import type { AuditPrincipalType } from '../lib/auditLog';
import { peekReadAuditEnabled, resolveAuditProject } from '../lib/auditLog';
import { beginAudited, recordAudited } from '../lib/auditor';
import { auditMetadata } from '../lib/auditSink';
import { loggableError } from '../lib/loggableError';
import { wrapIsAllowed } from '../lib/permissions';
import { isPlainObject } from '../lib/plainObject';
import { principalFromAuthUser } from '../lib/principals';
import { srnIdentityAndPath } from '../lib/srnNames';
import { credentialProjectPublicId } from '../rest/v1/helpers';
import {
  type AuditResourceHint,
  type RecordedCheck,
  resolvedResource,
  selectPrimaryIndex,
} from './auditTarget';
import { scopingPathSrn, scopingSrn } from './authProjectResolvers';

const log = createDebug('naturali-engine:audit');

/**
 * Lets a route hand the audit middleware the project/resource it resolved for
 * an item-scoped mutation authorized via `resolveProjectIds` with no explicit
 * `projectPublicId` (see {@link instrumentAuthUser}). Needed specifically for
 * routes whose success response carries no resource body to backfill from
 * (e.g. a `204 No Content` delete) — call it once the route has looked up the
 * resource, before performing the mutation.
 */
export const setAuditResourceHint = (
  ctx: Context,
  hint: AuditResourceHint
): void => {
  ctx.state = ctx.state ?? {};
  ctx.state.auditResource = hint;
};

/**
 * Records an authorization decision made *outside* `isAllowed`/
 * `resolveProjectIds` — a direct role or ownership comparison (`ctx.authUser
 * .role !== 'admin'`, an API key's owner check) that `instrumentAuthUser`
 * never sees because no wrapped function was called. Without this, a route
 * built entirely on such a comparison records zero `checks` and produces no
 * audit entry at all, even for a successful mutation.
 *
 * Call it with the actual decision being enforced — this does not itself
 * gate anything, it only makes an already-made decision visible to the audit
 * write hook. A no-op outside `/api/v1` or when the audit middleware never
 * ran for this request (`ctx.state.auditChecks` unset).
 */
export const recordAuthorizationDecision = (
  ctx: Context,
  args: {
    action: string;
    allowed: boolean;
    /** The name the decision was about, when it names one (a top-level name). */
    resource?: string | null;
  }
): void => {
  const checks = ctx.state?.auditChecks as RecordedCheck[] | undefined;
  if (!checks) return;
  checks.push({
    action: args.action,
    resource: args.resource ?? null,
    path: null,
    projectPublicId: undefined,
    allowed: args.allowed,
  });
};

/**
 * Drops the checks recorded so far: for a request that asks what its caller
 * may do rather than doing it, so no entry claims an action was performed.
 */
export const discardAuthorizationChecks = (ctx: Context): void => {
  const checks = ctx.state?.auditChecks as RecordedCheck[] | undefined;
  checks?.splice(0);
};

type Next = () => Promise<void>;

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Wraps `authUser.isAllowed` and `authUser.resolveProjectIds` so every
 * route-level authorization decision is recorded onto `checks`.
 *
 * Only route-level checks are captured: `resolveProjectIds` builds its internal
 * list-scoping `isAllowed` calls from the *unwrapped* function it closed over,
 * so wrapping the public one never sees them.
 *
 * The `resolveProjectIds` wrapper records two shapes: an explicit
 * `projectPublicId` (the create/write path), and no `projectPublicId` on a
 * *mutating* method — an item-scoped write authorizing against the caller's
 * allowed set before the target resource is resolved deeper in the lib layer,
 * whose project and SRN `recordEntry` recovers once the handler has run (see
 * {@link recoverMissingProject}).
 *
 * A no-`projectPublicId` call on a `GET` is the unscoped list-enumeration path
 * and is left unrecorded so the log is not flooded with read-scoping noise.
 */
const instrumentAuthUser = (
  authUser: AuthUser,
  checks: RecordedCheck[],
  method: string
): void => {
  const originalIsAllowed = authUser.isAllowed;
  authUser.isAllowed = wrapIsAllowed({
    isAllowed: originalIsAllowed,
    around: async (reqArgs) => {
      const allowed = await originalIsAllowed(reqArgs);
      const { name, path } = srnIdentityAndPath([
        reqArgs.resource,
        ...(reqArgs.resources ?? []),
      ]);
      checks.push({
        action: reqArgs.action,
        resource: name,
        path,
        projectPublicId: reqArgs.projectPublicId,
        allowed,
      });
      return allowed;
    },
  });

  const originalResolveProjectIds = authUser.resolveProjectIds;
  authUser.resolveProjectIds = async (reqArgs) => {
    const result = await originalResolveProjectIds(reqArgs);
    if (reqArgs.projectPublicId) {
      const target = {
        projectPublicId: reqArgs.projectPublicId,
        resourceType: reqArgs.resourceType,
        resourceParent: reqArgs.resourceParent,
        resourceId: reqArgs.resourceId,
      };
      checks.push({
        action: reqArgs.action,
        resource: scopingSrn(target),
        path: scopingPathSrn({ ...target, resourcePath: reqArgs.resourcePath }),
        projectPublicId: reqArgs.projectPublicId,
        resourceType: reqArgs.resourceType ?? null,
        allowed: result !== null,
      });
    } else if (MUTATING_METHODS.has(method)) {
      checks.push({
        action: reqArgs.action,
        resource: null,
        path: null,
        projectPublicId: undefined,
        resourceType: reqArgs.resourceType ?? null,
        allowed: result !== null,
      });
    }
    return result;
  };
};

/**
 * Adapts the shared principal rule to the audit log's own vocabulary. The
 * annotation is the point: `AuditPrincipalType` and `RequestPrincipal` agree
 * today, and if a third principal kind is ever added to the latter this stops
 * compiling — rather than silently writing a kind the audit schema cannot hold.
 */
const resolvePrincipal = (
  authUser: AuthUser
): {
  principalType: AuditPrincipalType;
  principalId: string;
  actsFor: ActsFor | null;
} => {
  return principalFromAuthUser(authUser);
};

const buildDetail = (args: {
  additional: RecordedCheck[];
  iamToken: AuthUser['iamToken'];
}): Record<string, unknown> | null => {
  const { additional, iamToken } = args;
  if (additional.length === 0 && !iamToken) return null;
  return {
    ...(additional.length > 0
      ? {
          additionalChecks: additional.map((c) => {
            return {
              action: c.action,
              resource: c.resource,
              allowed: c.allowed,
            };
          }),
        }
      : {}),
    // The token's own id, so every request one token made can be found.
    ...(iamToken ? { iamToken } : {}),
  };
};

const outcomeOf = (status: number): AuditFinalOutcome => {
  if (status === 401 || status === 403) return 'denied';
  return status > 0 && status < 400 ? 'success' : 'failure';
};

const actorOf = (authUser: AuthUser) => {
  const { principalType, principalId, actsFor } = resolvePrincipal(authUser);
  return { actor: { type: principalType, id: principalId }, actsFor };
};

/**
 * The project a request names before its handler resolves anything: its
 * `project_id`, else the project its credential is pinned to.
 */
const requestedProjectId = (args: {
  ctx: Context;
  authUser: AuthUser;
}): string | null => {
  const fromQuery = args.ctx.query?.project_id;
  if (typeof fromQuery === 'string' && fromQuery) return fromQuery;
  const body = args.ctx.request?.body as { project_id?: unknown } | undefined;
  const fromBody = isPlainObject(body) ? body.project_id : undefined;
  if (typeof fromBody === 'string' && fromBody) return fromBody;
  return credentialProjectPublicId(args.authUser) ?? null;
};

/** The request fields every entry of a request carries. */
const requestFields = (ctx: Context) => {
  return {
    requestId: ctx.state?.requestId ?? null,
    ip: ctx.ip ?? null,
    userAgent: ctx.headers?.['user-agent'] ?? null,
  };
};

/** The project fields of an entry's columns. */
const projectColumns = (
  project: Awaited<ReturnType<typeof resolveAuditProject>>
) => {
  return {
    projectId: project?.id ?? null,
    projectPublicId: project?.publicId ?? null,
  };
};

/** What the intent of a mutation knows before its handler runs. */
const intentInput = async (ctx: Context): Promise<AuditIntentInput> => {
  const authUser = ctx.authUser!;
  const { actor, actsFor } = actorOf(authUser);
  const project = await resolveAuditProject(
    requestedProjectId({ ctx, authUser })
  );
  return {
    action: `${ctx.method} ${ctx.path}`,
    actor,
    ...requestFields(ctx),
    metadata: auditMetadata({
      columns: {
        ...projectColumns(project),
        actsFor,
        onBehalfOf: authUser.onBehalfOf ?? null,
        resourceSrn: null,
        resourcePathSrn: null,
        resourcePublicId: null,
        status: null,
      },
      detail: buildDetail({ additional: [], iamToken: authUser.iamToken }),
    }),
  };
};

type ResultEntry = {
  input: AuditCompletion;
  project: Awaited<ReturnType<typeof resolveAuditProject>>;
};

/** The entry a completed request's authorization checks describe. */
const resultEntry = async (args: {
  ctx: Context;
  checks: RecordedCheck[];
  status: number;
}): Promise<ResultEntry> => {
  const { ctx, checks, status } = args;
  const authUser = ctx.authUser!;
  const { actor, actsFor } = actorOf(authUser);
  if (checks.length === 0) {
    return { input: { outcome: outcomeOf(status) }, project: null };
  }
  const primaryIndex = selectPrimaryIndex(checks, status);
  const primary = checks[primaryIndex];
  const target = resolvedResource({ ctx, primary, status });
  const project = await resolveAuditProject(target.projectPublicId);
  return {
    project,
    input: {
      outcome: outcomeOf(status),
      action: primary.action,
      actor,
      resource:
        target.resourceType && target.resourcePublicId
          ? { type: target.resourceType, id: target.resourcePublicId }
          : null,
      metadata: auditMetadata({
        columns: {
          ...projectColumns(project),
          actsFor,
          onBehalfOf: authUser.onBehalfOf ?? null,
          resourceSrn: target.resourceSrn,
          resourcePathSrn: target.resourcePathSrn,
          resourcePublicId: target.resourcePublicId,
          status,
        },
        detail: buildDetail({
          additional: checks.filter((_, i) => {
            return i !== primaryIndex;
          }),
          iamToken: authUser.iamToken,
        }),
      }),
    },
  };
};

/** Stores a mutation's result; never fails the request, its effect is done. */
const completeMutation = async (args: {
  ctx: Context;
  checks: RecordedCheck[];
  status: number;
  intent: AuditIntent;
}): Promise<void> => {
  let completion: AuditCompletion = { outcome: outcomeOf(args.status) };
  try {
    completion = (await resultEntry(args)).input;
  } catch (error) {
    log('auditMiddleware: result entry failed %o', loggableError(error));
  }
  await args.intent.complete(completion);
};

/**
 * Stores a read's entry when the project it names audits reads; throws
 * `AUDIT_UNAVAILABLE` when it cannot, so the read is not served unrecorded.
 */
const recordRead = async (args: {
  ctx: Context;
  checks: RecordedCheck[];
  status: number;
}): Promise<void> => {
  const { ctx, checks } = args;
  if (checks.length === 0) return;
  const projectPublicId = checks.find((c) => {
    return c.projectPublicId;
  })?.projectPublicId;
  if (!projectPublicId || peekReadAuditEnabled(projectPublicId) === false) {
    return;
  }
  const { input, project } = await resultEntry(args);
  if (!project?.auditReadsEnabled) return;
  await recordAudited({
    ...input,
    action: input.action ?? `${ctx.method} ${ctx.path}`,
    ...requestFields(ctx),
  });
};

const statusOfError = (error: unknown): number => {
  return error instanceof DomainError ? error.httpStatus : 500;
};

/**
 * Stores a mutation's intent, throwing `AUDIT_UNAVAILABLE` when it cannot, and
 * answers how the request's entry is settled once its status is known.
 */
const openEntry = async (args: {
  ctx: Context;
  checks: RecordedCheck[];
}): Promise<(status: number) => Promise<void>> => {
  const { ctx, checks } = args;
  if (!MUTATING_METHODS.has(ctx.method)) {
    return (status) => {
      return recordRead({ ctx, checks, status });
    };
  }
  const intent = await beginAudited(await intentInput(ctx));
  return (status) => {
    return completeMutation({ ctx, checks, status, intent });
  };
};

/**
 * Audit-log write hook. Mounted after `authMiddleware` (so `authUser` and its
 * `isAllowed` are attached) and wrapping the route handlers (so the response
 * status and body are final when it writes).
 *
 * A mutating `/api/v1` request stores an intent before its handler runs; when
 * the intent cannot be stored the request answers `503 AUDIT_UNAVAILABLE` and
 * does nothing. After the handler the result is stored, naming the intent; a
 * failure there never changes the response. A read is recorded only when the
 * project it names has opted in via `audit_reads_enabled`, and is not served
 * when its entry cannot be stored.
 */
export const auditMiddleware = async (ctx: Context, next: Next) => {
  if (!ctx.path.startsWith('/api/v1') || !ctx.authUser) {
    await next();
    return;
  }

  const checks: RecordedCheck[] = [];
  ctx.state = { ...ctx.state, auditChecks: checks };
  instrumentAuthUser(ctx.authUser, checks, ctx.method);

  const settle = await openEntry({ ctx, checks });
  try {
    await next();
  } catch (error) {
    // The outer middleware sets `ctx.status` after this one unwinds, so the
    // status comes from the error. The request already failed: an entry that
    // cannot be stored changes nothing it answers.
    await settle(statusOfError(error)).catch((auditError: unknown) => {
      log('auditMiddleware: entry not stored %o', loggableError(auditError));
    });
    throw error;
  }
  await settle(typeof ctx.status === 'number' ? ctx.status : 0);
};
