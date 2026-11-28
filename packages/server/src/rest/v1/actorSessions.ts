import { Router } from '@ttoss/http-server';
import type { Context } from 'src/Context';
import { DomainError } from 'src/errors';
import {
  createActorSession,
  deleteActorSession,
  findActorSessionActorScope,
  findActorSessionScope,
  findRefreshTokenSession,
  listActorSessions,
  refreshActorSession,
  validateActorSessionAudience,
} from 'src/lib/actorSessions';

import { parsePagination, requireAuth, resolveWriteProjectId } from './helpers';
import { resolveListScope } from './listScope';

const actorSessionsRouter = new Router<Context>();

const queryString = (value: unknown): string | undefined => {
  return typeof value === 'string' && value ? value : undefined;
};

/**
 * @openapi
 * /api/v1/actor-sessions:
 *   get:
 *     $ref: 'openapi/v1/actor-sessions.yaml#/paths/~1api~1v1~1actor-sessions/get'
 */
actorSessionsRouter.get('/actor-sessions', async (ctx: Context) => {
  requireAuth(ctx);
  const { projectIds } = await resolveListScope({
    ctx,
    action: 'actors:ListActorSessions',
    resourceType: 'actor',
    projectSelector: 'optional',
  });
  ctx.body = await listActorSessions({
    projectIds,
    actorId: queryString(ctx.query.actor_id),
    ...parsePagination(ctx),
  });
});

/**
 * @openapi
 * /api/v1/actor-sessions:
 *   post:
 *     $ref: 'openapi/v1/actor-sessions.yaml#/paths/~1api~1v1~1actor-sessions/post'
 */
actorSessionsRouter.post('/actor-sessions', async (ctx: Context) => {
  requireAuth(ctx);
  const body = ctx.request.body as { actor_id?: unknown; audience?: unknown };
  if (typeof body.actor_id !== 'string' || !body.actor_id) {
    throw new DomainError('VALIDATION_FAILED', 'actor_id is required.', {
      field: 'actor_id',
    });
  }
  const audience = validateActorSessionAudience(body.audience);
  const scope = await findActorSessionActorScope({ actorId: body.actor_id });
  await resolveWriteProjectId({
    ctx,
    projectPublicId: scope.projectPublicId,
    action: 'actors:CreateActorSession',
    resourceType: 'actor',
    resourceId: body.actor_id,
  });
  ctx.status = 201;
  ctx.body = await createActorSession({ actorId: body.actor_id, audience });
});

// Registered before `/:actor_session_id`.
/**
 * @openapi
 * /api/v1/actor-sessions/refresh:
 *   post:
 *     $ref: 'openapi/v1/actor-sessions.yaml#/paths/~1api~1v1~1actor-sessions~1refresh/post'
 */
actorSessionsRouter.post('/actor-sessions/refresh', async (ctx: Context) => {
  requireAuth(ctx);
  const { refresh_token: refreshToken } = ctx.request.body as {
    refresh_token?: unknown;
  };
  const session = await findRefreshTokenSession({ refreshToken });
  await resolveWriteProjectId({
    ctx,
    projectPublicId: session.projectPublicId,
    action: 'actors:RefreshActorSession',
    resourceType: 'actor',
    resourceId: session.actorId,
  });
  ctx.body = await refreshActorSession({
    refreshToken: refreshToken as string,
  });
});

/**
 * @openapi
 * /api/v1/actor-sessions/{actor_session_id}:
 *   delete:
 *     $ref: 'openapi/v1/actor-sessions.yaml#/paths/~1api~1v1~1actor-sessions~1{actor_session_id}/delete'
 */
actorSessionsRouter.delete(
  '/actor-sessions/:actor_session_id',
  async (ctx: Context) => {
    requireAuth(ctx);
    const id = ctx.params.actor_session_id;
    const scope = await findActorSessionScope({ id });
    if (!scope) {
      throw new DomainError(
        'RESOURCE_NOT_FOUND',
        `Actor session '${id}' does not exist.`
      );
    }
    await resolveWriteProjectId({
      ctx,
      projectPublicId: scope.projectPublicId,
      action: 'actors:DeleteActorSession',
      resourceType: 'actor',
      resourceId: scope.actorId,
    });
    await deleteActorSession({ id });
    ctx.status = 204;
  }
);

export { actorSessionsRouter };
