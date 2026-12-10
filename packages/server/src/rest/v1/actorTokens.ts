import { Router } from '@ttoss/http-server';
import type { Context } from 'src/Context';
import { DomainError, notFound } from 'src/errors';
import {
  createActorToken,
  deleteActorToken,
  findActorTokenActorScope,
  findActorTokenScope,
  findRefreshTokenOwner,
  listActorTokens,
  refreshActorToken,
  validateActorTokenAudience,
} from 'src/lib/actorTokens';

import { parsePagination, requireAuth, resolveWriteProjectId } from './helpers';
import { resolveListScope } from './listScope';

const actorTokensRouter = new Router<Context>();

const queryString = (value: unknown): string | undefined => {
  return typeof value === 'string' && value ? value : undefined;
};

/**
 * @openapi
 * /api/v1/actor-tokens:
 *   get:
 *     $ref: 'openapi/v1/actor-tokens.yaml#/paths/~1api~1v1~1actor-tokens/get'
 */
actorTokensRouter.get('/actor-tokens', async (ctx: Context) => {
  requireAuth(ctx);
  const { projectIds } = await resolveListScope({
    ctx,
    action: 'actors:ListActorTokens',
    resourceType: 'actor',
    projectSelector: 'optional',
  });
  ctx.body = await listActorTokens({
    projectIds,
    actorId: queryString(ctx.query.actor_id),
    ...parsePagination(ctx),
  });
});

/**
 * @openapi
 * /api/v1/actor-tokens:
 *   post:
 *     $ref: 'openapi/v1/actor-tokens.yaml#/paths/~1api~1v1~1actor-tokens/post'
 */
actorTokensRouter.post('/actor-tokens', async (ctx: Context) => {
  requireAuth(ctx);
  const body = ctx.request.body as {
    actor_id?: unknown;
    audience?: unknown;
    policy_ids?: string[];
  };
  if (typeof body.actor_id !== 'string' || !body.actor_id) {
    throw new DomainError('VALIDATION_FAILED', 'actor_id is required.', {
      field: 'actor_id',
    });
  }
  const audience = validateActorTokenAudience(body.audience);
  const scope = await findActorTokenActorScope({ actorId: body.actor_id });
  await resolveWriteProjectId({
    ctx,
    projectPublicId: scope.projectPublicId,
    action: 'actors:CreateActorToken',
    resourceType: 'actor',
    resourceId: body.actor_id,
  });
  ctx.status = 201;
  ctx.body = await createActorToken({
    actorId: body.actor_id,
    audience,
    policyIds: body.policy_ids,
    writer: ctx.authUser,
  });
});

// Registered before `/:actor_token_id`.
/**
 * @openapi
 * /api/v1/actor-tokens/refresh:
 *   post:
 *     $ref: 'openapi/v1/actor-tokens.yaml#/paths/~1api~1v1~1actor-tokens~1refresh/post'
 */
actorTokensRouter.post('/actor-tokens/refresh', async (ctx: Context) => {
  requireAuth(ctx);
  const { refresh_token: refreshToken } = ctx.request.body as {
    refresh_token?: unknown;
  };
  const owner = await findRefreshTokenOwner({ refreshToken });
  await resolveWriteProjectId({
    ctx,
    projectPublicId: owner.projectPublicId,
    action: 'actors:RefreshActorToken',
    resourceType: 'actor',
    resourceId: owner.actorId,
  });
  ctx.body = await refreshActorToken({
    refreshToken: refreshToken as string,
  });
});

/**
 * @openapi
 * /api/v1/actor-tokens/{actor_token_id}:
 *   delete:
 *     $ref: 'openapi/v1/actor-tokens.yaml#/paths/~1api~1v1~1actor-tokens~1{actor_token_id}/delete'
 */
actorTokensRouter.delete(
  '/actor-tokens/:actor_token_id',
  async (ctx: Context) => {
    requireAuth(ctx);
    const id = ctx.params.actor_token_id;
    const scope = await findActorTokenScope({ id });
    if (!scope) {
      throw notFound({ noun: 'Actor token', id });
    }
    await resolveWriteProjectId({
      ctx,
      projectPublicId: scope.projectPublicId,
      action: 'actors:DeleteActorToken',
      resourceType: 'actor',
      resourceId: scope.actorId,
    });
    await deleteActorToken({ id });
    ctx.status = 204;
  }
);

export { actorTokensRouter };
