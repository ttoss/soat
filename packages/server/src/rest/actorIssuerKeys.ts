import { Router } from '@ttoss/http-server';
import type { Context } from 'src/Context';
import {
  ACTOR_ISSUERS_PATH,
  actorIssuerJwks,
  actorIssuerMetadata,
} from 'src/lib/actorIssuer';

/**
 * Each project's actor issuer: its key set and discovery document, for the
 * tenant's API to verify actor tokens (`lib/actorIssuer.ts`). Outside
 * `/api/v1`: no bearer, and not part of the SDK/CLI/MCP surface.
 */
const actorIssuerKeysRouter = new Router<Context>();

const PROJECT_ID = /^proj_[A-Za-z0-9_-]+$/;

const projectOf = (ctx: Context): string | null => {
  const id = ctx.params.project_id;
  return typeof id === 'string' && PROJECT_ID.test(id) ? id : null;
};

// Short enough that a rotated key reaches a caching verifier within minutes.
const CACHE_CONTROL = 'public, max-age=300';

actorIssuerKeysRouter.get(
  `${ACTOR_ISSUERS_PATH}/:project_id/.well-known/jwks.json`,
  (ctx: Context) => {
    if (!projectOf(ctx)) return;
    ctx.set('Cache-Control', CACHE_CONTROL);
    ctx.body = actorIssuerJwks();
  }
);

actorIssuerKeysRouter.get(
  `${ACTOR_ISSUERS_PATH}/:project_id/.well-known/openid-configuration`,
  (ctx: Context) => {
    const projectPublicId = projectOf(ctx);
    if (!projectPublicId) return;
    ctx.set('Cache-Control', CACHE_CONTROL);
    ctx.body = actorIssuerMetadata({ projectPublicId });
  }
);

export { actorIssuerKeysRouter };
