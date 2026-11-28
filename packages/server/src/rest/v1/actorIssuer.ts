import { Router } from '@ttoss/http-server';
import type { Context } from 'src/Context';
import { DomainError } from 'src/errors';
import { getActorIssuer } from 'src/lib/actorIssuer';

import {
  isProjectPublicId,
  serveActorIssuerDocument,
} from '../actorIssuerKeys';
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

/** The issuer documents take no credential: a verifier holds none. */
const queriedProject = (ctx: Context): string => {
  const projectPublicId = ctx.query.project_id;
  if (!isProjectPublicId(projectPublicId)) {
    throw new DomainError(
      'VALIDATION_FAILED',
      'project_id is required and must be a project id (proj_...).'
    );
  }
  return projectPublicId;
};

/**
 * @openapi
 * /api/v1/actor-issuer/.well-known/jwks.json:
 *   get:
 *     $ref: 'openapi/v1/actor-issuer.yaml#/paths/~1api~1v1~1actor-issuer~1.well-known~1jwks.json/get'
 */
actorIssuerRouter.get('/actor-issuer/.well-known/jwks.json', (ctx: Context) => {
  serveActorIssuerDocument({
    ctx,
    projectPublicId: queriedProject(ctx),
    document: 'jwks.json',
  });
});

/**
 * @openapi
 * /api/v1/actor-issuer/.well-known/openid-configuration:
 *   get:
 *     $ref: 'openapi/v1/actor-issuer.yaml#/paths/~1api~1v1~1actor-issuer~1.well-known~1openid-configuration/get'
 */
actorIssuerRouter.get(
  '/actor-issuer/.well-known/openid-configuration',
  (ctx: Context) => {
    serveActorIssuerDocument({
      ctx,
      projectPublicId: queriedProject(ctx),
      document: 'openid-configuration',
    });
  }
);

export { actorIssuerRouter };
