import { Router } from '@ttoss/http-server';
import type { Context } from 'src/Context';
import {
  ACTOR_ISSUERS_PATH,
  actorIssuerJwks,
  actorIssuerMetadata,
} from 'src/lib/actorIssuer';

/**
 * Each project's actor issuer documents: its key set and discovery document,
 * for the tenant's API to verify actor tokens (`lib/actorIssuer.ts`). Served
 * without a credential here, outside `/api/v1`, and under
 * `/api/v1/actor-issuer/.well-known/*` for a gateway relaying the API.
 */
const actorIssuerKeysRouter = new Router<Context>();

const DOCUMENTS = {
  'jwks.json': () => {
    return actorIssuerJwks();
  },
  'openid-configuration': (projectPublicId: string) => {
    return actorIssuerMetadata({ projectPublicId });
  },
};

export const isProjectPublicId = (value: unknown): value is string => {
  return typeof value === 'string' && /^proj_[A-Za-z0-9_-]+$/.test(value);
};

// Short enough that a rotated key reaches a caching verifier within minutes.
const CACHE_CONTROL = 'public, max-age=300';

export const serveActorIssuerDocument = (args: {
  ctx: Context;
  projectPublicId: string;
  document: keyof typeof DOCUMENTS;
}): void => {
  args.ctx.set('Cache-Control', CACHE_CONTROL);
  args.ctx.body = DOCUMENTS[args.document](args.projectPublicId);
};

actorIssuerKeysRouter.get(
  `${ACTOR_ISSUERS_PATH}/:project_id/.well-known/jwks.json`,
  (ctx: Context) => {
    const projectPublicId = ctx.params.project_id;
    if (!isProjectPublicId(projectPublicId)) return;
    serveActorIssuerDocument({ ctx, projectPublicId, document: 'jwks.json' });
  }
);

actorIssuerKeysRouter.get(
  `${ACTOR_ISSUERS_PATH}/:project_id/.well-known/openid-configuration`,
  (ctx: Context) => {
    const projectPublicId = ctx.params.project_id;
    if (!isProjectPublicId(projectPublicId)) return;
    serveActorIssuerDocument({
      ctx,
      projectPublicId,
      document: 'openid-configuration',
    });
  }
);

export { actorIssuerKeysRouter };
