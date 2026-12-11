import { Router } from '@ttoss/http-server';
import type { Context } from 'src/Context';
import { notFound } from 'src/errors';
import { agents } from 'src/lib/agentAccessor';
import { callerDenied } from 'src/lib/authorizationDenial';
import { readsShowing } from 'src/lib/permissionCatalog';
import { readMaxContextMessages } from 'src/lib/sessionContextWindow';
import {
  createSession,
  deleteSession,
  findSessionAccess,
  getSession,
  listSessions,
  SESSION_STATUSES,
  updateSession,
} from 'src/lib/sessions';
import { projectSrn } from 'src/lib/srnNames';
import {
  assertNoSystemTagKeys,
  buildResourceTagContext,
  readTagBag,
  readTagQuery,
} from 'src/lib/tags';
import { setAuditResourceHint } from 'src/middleware/audit';

import {
  parseEnumListQuery,
  parseNullableToolContextBody,
  parsePagination,
  requireAuth,
  scopeSrn,
} from './helpers';
import { resolveListScope } from './listScope';
import { compileReadPolicy, namedListParent } from './readPolicy';
import { authorizeResource, requireAllowed } from './resourceAccess';
import { resourcePins } from './resourcePins';
import {
  assertServedActorItem,
  servedCreateActor,
  servedListActor,
} from './servedActor';
import { sessionSubResourcesRouter } from './sessionSubResources';
import { authorizeSharedUse } from './sharedAccess';
import { declareBodyTags } from './tagRoutes';

export const sessionsRouter = new Router<Context>();

/**
 * Resolves a session by its (globally unique) id and authorizes the action
 * against the session's own name under its agent,
 * `srn:project/<project>/agent/<agent>/session/<session>`, carrying its tags
 * as evaluation context: an `iam:ResourceTag/<key>` condition matches only
 * once the session is loaded.
 *
 * Throws `DomainError` with codes:
 *  - `UNAUTHORIZED`       – no authenticated user
 *  - `FORBIDDEN`          – no policy allows the action on this session
 *  - `RESOURCE_NOT_FOUND` – session does not exist
 */
const sessionSrn = (args: {
  access: { projectPublicId: string; agentPublicId: string };
  sessionId: string;
}): string => {
  return projectSrn({
    projectId: args.access.projectPublicId,
    type: 'session',
    parent: { type: 'agent', id: args.access.agentPublicId },
    id: args.sessionId,
  });
};

/**
 * The pin `listSessions` declares (`agent_id`), confining every
 * `/sessions/{session_id}` route: a `builtin` tool presetting it reaches no
 * session of another agent, whatever action it calls.
 */
const sessionPins = resourcePins({ listOperation: 'listSessions' });

export const checkSessionAccess = async (
  ctx: Context,
  action: string
): Promise<{
  agentId: number;
  agentPublicId: string;
  conversationPublicId: string;
  projectId: number;
  projectPublicId: string;
  tags: Record<string, string> | null;
}> => {
  requireAuth(ctx);

  const missing = () => {
    return notFound({ noun: 'Session', id: ctx.params.session_id });
  };
  const found = await findSessionAccess({ sessionId: ctx.params.session_id });
  const access = sessionPins.assertItem({
    ctx,
    item: found && { ...found, agent_id: found.agentPublicId },
    notFound: missing,
  });
  assertServedActorItem({
    ctx,
    actorId: access.actorPublicId,
    notFound: missing,
  });

  await requireAllowed({
    ctx,
    check: {
      projectPublicId: access.projectPublicId,
      action,
      resource: sessionSrn({ access, sessionId: ctx.params.session_id }),
      context: buildResourceTagContext({
        resourceType: 'session',
        tags: access.tags,
      }),
    },
    notFound: missing(),
  });

  return access;
};

// ── Create Session ───────────────────────────────────────────────────────

/**
 * The caller's own agent a session opens on, checked on that agent's
 * sessions, `…/agent/<agent_id>/session`.
 */
const resolveOwnAgentTarget = async (args: {
  ctx: Context;
  agentId: string;
}): Promise<{ projectId: number; agentId: number }> => {
  const { projectIds } = await authorizeResource({
    ctx: args.ctx,
    scope: await agents.findScope({ id: args.agentId }),
    resourceType: 'session',
    parent: { type: 'agent', id: args.agentId },
    shownBy: readsShowing({ module: 'agents', noun: 'Agent' }),
    action: 'agents:CreateSession',
    onDenied: 'refuse',
    label: 'Agent',
  });
  const agent = await agents.getByPublicId({ id: args.agentId, projectIds });
  return { projectId: agent.projectId, agentId: agent.id as number };
};

sessionsRouter.post('/sessions', async (ctx: Context) => {
  declareBodyTags(ctx);
  requireAuth(ctx);

  const body = ctx.request.body as {
    agent_id?: string;
    name?: string;
    tags?: unknown;
    actor_id?: string;
    auto_generate?: boolean;
    tool_context?: unknown;
    inactivity_ttl_seconds?: number;
    message_delay_seconds?: number | null;
    max_context_messages?: number | null;
  };

  // A credential confined to a grantee project opens the session there, on an
  // agent shared with it.
  const shared = await authorizeSharedUse({
    ctx,
    resourceType: 'agent',
    resourceId: String(body.agent_id),
    action: 'agents:CreateSession',
  });
  const target = shared
    ? { projectId: shared.projectId, agentId: shared.resourceDbId }
    : await resolveOwnAgentTarget({ ctx, agentId: String(body.agent_id) });

  const result = await createSession({
    projectId: target.projectId,
    agentId: target.agentId,
    name: body.name,
    tags: assertNoSystemTagKeys(readTagBag(body.tags)),
    actorId: servedCreateActor({ ctx, actorId: body.actor_id }),
    autoGenerate: body.auto_generate,
    toolContext: parseNullableToolContextBody({
      raw: body.tool_context,
      reservedPrefix: 'refuse',
    }),
    inactivityTtlSeconds: body.inactivity_ttl_seconds,
    messageDelaySeconds: body.message_delay_seconds,
    maxContextMessages: readMaxContextMessages(body.max_context_messages),
  });

  ctx.status = 201;
  ctx.body = result;
});

// ── List Sessions ────────────────────────────────────────────────────────

sessionsRouter.get('/sessions', async (ctx: Context) => {
  requireAuth(ctx);

  const agentId = sessionPins.read(ctx, 'agent_id');
  const { actor_id: actorId } = ctx.query as Record<string, string | undefined>;
  const tags = readTagQuery(ctx.query.tags);

  const { projectIds, projectPublicId } = await resolveListScope({
    ctx,
    action: 'agents:ListSessions',
    resourceType: 'session',
    resourceParent: { type: 'agent', id: agentId },
    projectSelector: 'optional',
  });

  // A list authorizes before it has rows, so the policy is compiled into the
  // query instead: `iam:ResourceTag` conditions become JSONB predicates on the
  // same column `?tags=` reads.
  const compiled = await compileReadPolicy({
    ctx,
    projectPublicId,
    projectIds,
    action: 'agents:ListSessions',
    resourceType: 'session',
    parent: namedListParent(agentId),
  });
  if (!compiled.hasAccess) {
    throw callerDenied({
      authUser: ctx.authUser,
      action: 'agents:ListSessions',
      resource: scopeSrn({
        projectPublicId,
        resourceType: 'session',
        resourceParent: { type: 'agent', id: agentId },
      }),
    });
  }
  const policyWhere = compiled.where;

  ctx.body = await listSessions({
    projectIds,
    agentId,
    actorId: servedListActor({ ctx, actorId }),
    statuses: parseEnumListQuery({
      ctx,
      name: 'status',
      allowed: SESSION_STATUSES,
    }),
    tags,
    policyWhere,
    ...parsePagination(ctx),
  });
});

// ── Get Session ──────────────────────────────────────────────────────────

sessionsRouter.get('/sessions/:session_id', async (ctx: Context) => {
  const { agentId } = await checkSessionAccess(ctx, 'agents:GetSession');

  ctx.body = await getSession({
    agentId,
    sessionId: ctx.params.session_id,
    includeUsage: true,
  });
});

// ── Update Session ───────────────────────────────────────────────────────

sessionsRouter.patch('/sessions/:session_id', async (ctx: Context) => {
  const { agentId } = await checkSessionAccess(ctx, 'agents:UpdateSession');

  const body = ctx.request.body as {
    name?: string | null;
    status?: string;
    auto_generate?: boolean;
    tool_context?: unknown;
    inactivity_ttl_seconds?: number;
    message_delay_seconds?: number | null;
    max_context_messages?: number | null;
  };

  ctx.body = await updateSession({
    agentId,
    sessionId: ctx.params.session_id,
    name: body.name,
    status: body.status,
    autoGenerate: body.auto_generate,
    toolContext: parseNullableToolContextBody({
      raw: body.tool_context,
      reservedPrefix: 'refuse',
    }),
    inactivityTtlSeconds: body.inactivity_ttl_seconds,
    messageDelaySeconds: body.message_delay_seconds,
    maxContextMessages: readMaxContextMessages(body.max_context_messages),
  });
});

// ── Delete Session ───────────────────────────────────────────────────────

sessionsRouter.delete('/sessions/:session_id', async (ctx: Context) => {
  const { agentId, agentPublicId, projectPublicId } = await checkSessionAccess(
    ctx,
    'agents:DeleteSession'
  );

  // The success response is `204 No Content`, so the audit middleware has no
  // body to backfill the project/SRN from — hand it the resolved resource
  // before the delete runs (see `setAuditResourceHint`).
  setAuditResourceHint(ctx, {
    projectPublicId,
    resourceSrn: sessionSrn({
      access: { projectPublicId, agentPublicId },
      sessionId: ctx.params.session_id,
    }),
    resourcePublicId: ctx.params.session_id,
  });

  await deleteSession({
    agentId,
    sessionId: ctx.params.session_id,
  });

  ctx.status = 204;
});

// ── Sub-resources (messages, generate, tool-outputs, tags) ─────────────────

sessionsRouter.use(sessionSubResourcesRouter.routes());
sessionsRouter.use(sessionSubResourcesRouter.allowedMethods());
