import { API_KEY_RAW_PREFIX } from '@naturali/engine-postgresdb';

import { verifyActorAccessToken } from '../lib/actorIssuer';
import { verifyApiKey } from '../lib/apiKeyVerifier';
import { BEARER_TOKEN_TYPES, verifyToken } from '../lib/signedTokens';

/** A raw `sk_` key's owner and key, or null when it is not a live key. */
const verifyApiKeyToken = async (
  token: string
): Promise<{ sub: string; apiKeyPublicId: string } | null> => {
  const verified = await verifyApiKey({ rawKey: token });
  if (!verified) return null;
  return {
    sub: verified.user.publicId as string,
    apiKeyPublicId: verified.apiKey.publicId as string,
  };
};

/**
 * Admits a bearer to the MCP endpoint's gate, by the kinds `resolveBearer`
 * accepts, or null. Per-request authorization still runs in `resolveBearer`
 * when the tool handler forwards the same bearer to REST.
 */
export const verifyMcpBearer = async (
  token: string
): Promise<Record<string, unknown> | null> => {
  if (token.startsWith(API_KEY_RAW_PREFIX)) return verifyApiKeyToken(token);
  const claims = verifyToken({ token, accept: BEARER_TOKEN_TYPES });
  if (claims) return claims;
  const actor = await verifyActorAccessToken({ token });
  return actor && { sub: actor.actorId };
};
