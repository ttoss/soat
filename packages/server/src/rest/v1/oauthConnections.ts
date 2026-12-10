import { Router } from '@ttoss/http-server';
import type { Context } from 'src/Context';
import {
  completeOauthConnection,
  type OauthCallbackOutcome,
} from 'src/lib/oauthConnectionCallback';
import {
  deleteOauthConnection,
  findOauthClientScope,
  getOauthConnection,
  listOauthConnections,
  oauthConnections,
  startOauthConnection,
} from 'src/lib/oauthConnections';
import { findOauthSignInCode, spendOauthSignInCode } from 'src/lib/oauthSignIn';
import { readsShowing } from 'src/lib/permissionCatalog';

import { mintActorToken } from './actorTokenMint';
import {
  parsePagination,
  requireAuth,
  resolveWriteProjectId,
  resolveWriteProjectPublicId,
} from './helpers';
import { resolveListScope } from './listScope';
import { makeItemRouteAuthorizer } from './resourceAccess';

const oauthConnectionsRouter = new Router<Context>();

const oauthConnectionAccess = makeItemRouteAuthorizer({
  findScope: oauthConnections.findScope,
  resourceType: 'oauth_connection',
  shownBy: readsShowing({
    module: 'oauth-connections',
    noun: 'OauthConnection',
  }),
  param: 'oauth_connection_id',
  label: 'OAuth connection',
});

const queryString = (value: unknown): string | undefined => {
  return typeof value === 'string' && value ? value : undefined;
};

/**
 * `return_url` with the outcome added to its query; a sign-in adds its code,
 * and a failure its error code.
 */
const callbackRedirect = (args: {
  outcome: OauthCallbackOutcome;
  returnUrl: string;
}): string => {
  const { outcome } = args;
  const target = new URL(args.returnUrl);
  if (outcome.connection) {
    target.searchParams.set('oauth_connection_id', outcome.connection.id);
  }
  target.searchParams.set(
    'status',
    outcome.failure || !outcome.connection
      ? 'failed'
      : outcome.connection.status
  );
  if (outcome.signIn?.code) {
    target.searchParams.set('sign_in_code', outcome.signIn.code);
  }
  if (outcome.failure) {
    target.searchParams.set('error', outcome.failure.code);
  }
  return target.toString();
};

oauthConnectionsRouter.get('/oauth-connections', async (ctx: Context) => {
  requireAuth(ctx);
  const { projectIds } = await resolveListScope({
    ctx,
    action: 'oauth-connections:ListOauthConnections',
    resourceType: 'oauth_connection',
    projectSelector: 'optional',
  });
  ctx.body = await listOauthConnections({
    projectIds,
    actorId: queryString(ctx.query.actor_id),
    oauthClientId: queryString(ctx.query.oauth_client_id),
    ...parsePagination(ctx),
  });
});

oauthConnectionsRouter.post('/oauth-connections', async (ctx: Context) => {
  requireAuth(ctx);
  const body = ctx.request.body as {
    oauth_client_id: string;
    actor_id?: string;
    sign_in?: boolean;
    link?: boolean;
    return_url?: string;
  };
  const scope = await findOauthClientScope({ id: body.oauth_client_id });
  await resolveWriteProjectId({
    ctx,
    projectPublicId: scope.projectPublicId,
    action: 'oauth-connections:CreateOauthConnection',
    resourceType: 'oauth_connection',
  });
  const signIn = body.sign_in === true;
  if (signIn) {
    // Whoever completes the sign-in gets an actor, created if new.
    await resolveWriteProjectId({
      ctx,
      projectPublicId: scope.projectPublicId,
      action: 'actors:CreateActor',
      resourceType: 'actor',
    });
  }
  const link = body.link === true;
  if (link && typeof body.actor_id === 'string') {
    // Linking the provider identity is a write on the actor.
    await resolveWriteProjectId({
      ctx,
      projectPublicId: scope.projectPublicId,
      action: 'actors:LinkActorIdentity',
      resourceType: 'actor',
      resourceId: body.actor_id,
    });
  }
  const started = await startOauthConnection({
    oauthClientId: body.oauth_client_id,
    actorId: body.actor_id,
    signIn,
    link,
    returnUrl: body.return_url,
  });
  ctx.status = started.created ? 201 : 200;
  ctx.body = started.connection;
});

// Registered before `/:oauth_connection_id`. Not IAM-gated: the single-use
// `state` is the credential.
oauthConnectionsRouter.get(
  '/oauth-connections/callback',
  async (ctx: Context) => {
    const outcome = await completeOauthConnection({
      state: queryString(ctx.query.state),
      code: queryString(ctx.query.code),
      error: queryString(ctx.query.error),
      errorDescription: queryString(ctx.query.error_description),
    });
    if (outcome.returnUrl) {
      ctx.redirect(callbackRedirect({ outcome, returnUrl: outcome.returnUrl }));
      return;
    }
    if (outcome.failure) throw outcome.failure;
    ctx.body = outcome.connection;
  }
);

oauthConnectionsRouter.post(
  '/oauth-connections/sign-in/verify',
  async (ctx: Context) => {
    requireAuth(ctx);
    const body = ctx.request.body as {
      sign_in_code?: unknown;
      audience?: unknown;
      policy_ids?: string[];
      project_id?: string;
    };
    const code = await findOauthSignInCode({
      code: body.sign_in_code,
      projectPublicId: resolveWriteProjectPublicId({
        ctx,
        projectPublicId: body.project_id,
      }),
    });
    const token = await mintActorToken({
      ctx,
      actorId: code.actorId,
      audience: body.audience,
      policyIds: body.policy_ids,
      beforeIssue: (transaction) => {
        return spendOauthSignInCode({ code: body.sign_in_code, transaction });
      },
    });
    ctx.status = 201;
    ctx.body = { ...token, created: code.created, profile: code.profile };
  }
);

oauthConnectionsRouter.get(
  '/oauth-connections/:oauth_connection_id',
  async (ctx: Context) => {
    await oauthConnectionAccess.authorizeRead({
      ctx,
      action: 'oauth-connections:GetOauthConnection',
    });
    ctx.body = await getOauthConnection({
      id: ctx.params.oauth_connection_id,
    });
  }
);

oauthConnectionsRouter.delete(
  '/oauth-connections/:oauth_connection_id',
  async (ctx: Context) => {
    await oauthConnectionAccess.authorizeWrite({
      ctx,
      action: 'oauth-connections:DeleteOauthConnection',
    });
    await deleteOauthConnection({ id: ctx.params.oauth_connection_id });
    ctx.status = 204;
  }
);

export { oauthConnectionsRouter };
