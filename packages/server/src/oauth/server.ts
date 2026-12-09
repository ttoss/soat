/**
 * OAuth 2.1 Authorization Server for naturali engine, built on `@ttoss/http-server-auth`
 * and `@ttoss/auth-core`. naturali engine issues its own first-party tokens so MCP clients
 * (Claude, Cursor, VS Code) can discover, register, and run the full
 * authorize/PKCE flow against this server.
 *
 * ttoss owns the protocol mechanics (discovery, DCR, PKCE, token grants); naturali engine
 * owns the hooks below — token minting and consent — while the consent UI
 * itself lives in the app (SPA) at /app/oauth/consent. /authorize holds the
 * request server-side and redirects there with only its id; the app records
 * the decision via POST /api/v1/oauth/consent.
 */
import {
  approveConsentRequest,
  CONSENT_REQUEST_PARAM,
  createPendingConsentOnAuthorize,
  createRefreshRotation,
} from '@ttoss/auth-core';
import { oauthServer } from '@ttoss/http-server-auth';
import createDebug from 'debug';

import { db } from '../db';
import { notFound } from '../errors';
import { ISSUER } from '../lib/serverIssuer';
import { signToken } from '../lib/signedTokens';
import {
  authCodeStore,
  clientStore,
  pendingAuthorizationStore,
  refreshTokenStore,
} from './stores';

const log = createDebug('naturali-engine:oauth');

const ACCESS_TOKEN_TTL_SECONDS = 60 * 60; // 1h
const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

/** Synthetic scope prefix used to carry the granted project through the flow. */
export const PROJECT_SCOPE_PREFIX = 'prj:';

/**
 * The project a scope set is bound to, or undefined unless it names exactly
 * one: an OAuth token without its project would resolve as a plain login.
 */
export const projectFromScopes = (scopes: string[]): string | undefined => {
  const projects = scopes.filter((s) => {
    return s.startsWith(PROJECT_SCOPE_PREFIX);
  });
  return projects.length === 1
    ? projects[0].slice(PROJECT_SCOPE_PREFIX.length) || undefined
    : undefined;
};

const refreshRotation = createRefreshRotation({
  store: refreshTokenStore,
  refreshTokenTtl: REFRESH_TOKEN_TTL_SECONDS,
});

/**
 * The OAuth authorization server router. Mount its routes on the app:
 * `app.use(oauthAuthorizationServer.routes())`.
 */
export const oauthAuthorizationServer = oauthServer({
  issuer: ISSUER,
  resource: ISSUER,
  clientStore,
  authCodeStore,
  scopesSupported: ['mcp:access'],
  issueTokens: async ({ subject, scopes, client }) => {
    const project = projectFromScopes(scopes);
    if (!project) {
      throw new Error('OAuth scope set must name exactly one project');
    }

    const user = await db.User.findOne({ where: { publicId: subject } });
    const role = user?.role ?? 'user';

    log(
      'issueTokens: subject=%s project=%s scopes=%d role=%s',
      subject,
      project,
      scopes.length,
      role
    );

    const refreshToken = await refreshRotation.issue({
      client,
      subject,
      scopes,
    });

    return {
      accessToken: signToken({
        typ: 'oauth',
        claims: {
          sub: subject,
          publicId: subject,
          role,
          scope: scopes.join(' '),
          prj: project,
        },
        expiresInSeconds: ACCESS_TOKEN_TTL_SECONDS,
      }),
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      refreshToken,
    };
  },
  onRefreshToken: async (args) => {
    // Checked before rotation so a refused narrowing leaves the token unconsumed.
    if (args.scopes.length > 0 && !projectFromScopes(args.scopes)) return;
    return refreshRotation.onRefreshToken(args);
  },
  onAuthorize: createPendingConsentOnAuthorize({
    consentUrl: `${ISSUER}/app/oauth/consent`,
    store: pendingAuthorizationStore({}),
  }),
});

/**
 * Records `subject`'s approval of the pending `/authorize` request the consent
 * screen was opened for (`consentQuery` carries its `consent_request` id), and
 * returns the `/authorize` URL that redeems it. That URL carries a one-time
 * resume secret: only the approver holds it, and an approval is recorded once.
 */
export const approvePendingAuthorization = async (args: {
  consentQuery: URLSearchParams;
  subject: string;
  scopes: string[];
}): Promise<string> => {
  const id = args.consentQuery.get(CONSENT_REQUEST_PARAM) ?? '';
  log('approvePendingAuthorization: subject=%s', args.subject);
  const approved = await approveConsentRequest({
    store: pendingAuthorizationStore({ grantedScopes: args.scopes }),
    id,
    subject: args.subject,
  });
  if (!approved) {
    log('approvePendingAuthorization: unknown, expired or already approved');
    throw notFound({ noun: 'Consent request', id });
  }
  return `/authorize?${new URLSearchParams(approved.resumeParams).toString()}`;
};
