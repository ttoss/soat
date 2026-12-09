import {
  createOAuthClient,
  type OAuthClient,
  OAuthTokenError,
  type TokenResponse,
} from '@ttoss/oauth-client';

import { fetchWithEgressGuard } from './egressFetch';
import type { ResolvedOauthClient } from './oauthClients';
import { PROTOCOL_ANSWER_MAX_BYTES } from './requestBounds';

export type TokenSet = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  scopes: string[] | null;
};

/**
 * The token and revocation endpoints of a configured client, reached through
 * the egress guard: a tenant chose their URLs.
 */
export const oauthEndpointClient = (
  client: ResolvedOauthClient
): OAuthClient => {
  return createOAuthClient({
    authorizationUrl: client.authorizeUrl,
    tokenUrl: client.tokenUrl,
    clientId: client.clientId,
    ...(client.clientSecret
      ? {
          clientSecret: client.clientSecret,
          tokenEndpointAuthMethod: client.tokenEndpointAuthMethod,
        }
      : { tokenEndpointAuthMethod: 'none' }),
    ...(client.revocationUrl ? { revocationUrl: client.revocationUrl } : {}),
    maxResponseBytes: PROTOCOL_ANSWER_MAX_BYTES,
    fetch: (url, init) => {
      return fetchWithEgressGuard(url, init, { noun: 'OAuth token endpoint' });
    },
  });
};

export const toTokenSet = (args: {
  tokens: TokenResponse;
  now: Date;
}): TokenSet => {
  const { tokens } = args;
  return {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresAt:
      tokens.expiresIn === null
        ? null
        : new Date(args.now.getTime() + tokens.expiresIn * 1000),
    scopes: tokens.scope,
  };
};

/** The provider's RFC 6749 error, or why no answer could be read. */
export const describeTokenFailure = (error: unknown): string => {
  if (!(error instanceof OAuthTokenError) || !error.error) return String(error);
  return error.description
    ? `${error.error}: ${error.description}`
    : error.error;
};
