import { Router } from '@ttoss/http-server';
import type { Context } from 'src/Context';
import { getActorIssuer } from 'src/lib/actorIssuer';

import { requireProjectAccess, resolveWriteProjectPublicId } from './helpers';

const actorIssuerRouter = new Router<Context>();

/**
 * @openapi
 * /api/v1/actor-issuer:
 *   get:
 *     $ref: 'openapi/v1/actor-issuer.yaml#/paths/~1api~1v1~1actor-issuer/get'
 */
actorIssuerRouter.get('/actor-issuer', async (ctx: Context) => {
  const projectPublicId = resolveWriteProjectPublicId({
    ctx,
    projectPublicId:
      typeof ctx.query.project_id === 'string'
        ? ctx.query.project_id
        : undefined,
  });
  await requireProjectAccess({
    ctx,
    projectPublicId,
    action: 'actors:GetActorIssuer',
    resourceType: 'actor',
  });
  ctx.body = getActorIssuer({ projectPublicId });
});

export { actorIssuerRouter };
