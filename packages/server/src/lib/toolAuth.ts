import { mintActorAccessToken } from './actorIssuer';
import { findTokenActor } from './actorTokenSubject';
import type { AgentAuthority } from './agentAuthority';
import { resolveOauthConnectionAccessToken } from './oauthConnectionTokens';
import { signAwsSigV4 } from './toolAuthAwsSigV4';
import {
  type ActorTokenAuthConfig,
  type HttpToolAuthConfig,
  originOf,
  toolAuthFailed,
} from './toolAuthConfig';
import { getGcpAccessToken } from './toolAuthGcp';
import type { WorkAuthority } from './workAuthority';

export { signAwsSigV4 } from './toolAuthAwsSigV4';
export {
  type ActorTokenAuthConfig,
  type AwsSigV4AuthConfig,
  type CallerTokenAuthConfig,
  type GcpServiceAccountAuthConfig,
  type HttpToolAuthConfig,
  type OauthConnectionAuthConfig,
  parseHttpToolAuthConfig,
  validateExecuteAuth,
  validateHttpToolAuth,
} from './toolAuthConfig';

/**
 * The token a direct call's caller sent and the origins it may reach. It lives
 * for that one call: never stored, logged, shown to a model or passed to work
 * the call starts.
 */
export type CallerCredential = { token: string; origins: string[] };

/** Who a call runs for: what an actor's or caller's credential is chosen and gated by. */
export type HttpToolAuthIdentity = {
  projectId: number;
  actorId?: string;
  authority: WorkAuthority | null;
  agentAuthority?: AgentAuthority;
  callerCredential?: CallerCredential;
};

const actorTokenHeaders = async (args: {
  auth: ActorTokenAuthConfig;
  url: string;
  identity?: HttpToolAuthIdentity;
  now: Date;
}): Promise<Record<string, string>> => {
  const actorId = args.identity?.actorId;
  if (!args.identity || !actorId) {
    throw toolAuthFailed({
      message: 'execute.auth actor_token needs an actor; the call has none.',
      meta: { reason: 'actor_required' },
    });
  }
  if (originOf(args.url) !== args.auth.audience) {
    throw toolAuthFailed({
      message: `execute.auth actor_token names ${args.auth.audience}, but the request goes to ${originOf(args.url) ?? 'a URL that does not parse'}.`,
      meta: { reason: 'audience_mismatch', audience: args.auth.audience },
    });
  }
  const actor = await findTokenActor({
    actorId,
    projectId: args.identity.projectId,
  });
  if (!actor) {
    throw toolAuthFailed({
      message: `execute.auth actor_token: actor ${actorId} is not in the tool's project.`,
      meta: { reason: 'actor_required', actor_id: actorId },
    });
  }
  const { accessToken } = mintActorAccessToken({
    actor,
    audience: args.auth.audience,
    now: args.now,
  });
  return { Authorization: `Bearer ${accessToken}` };
};

/** The caller's own token, only to an `https` origin the call lists. */
const callerTokenHeaders = (args: {
  url: string;
  identity?: HttpToolAuthIdentity;
}): Record<string, string> => {
  const credential = args.identity?.callerCredential;
  if (!credential) {
    throw toolAuthFailed({
      message:
        "execute.auth caller_token sends the caller's token, and this call carries none.",
      meta: { reason: 'caller_token_required' },
    });
  }
  const origin = originOf(args.url);
  if (
    !origin ||
    !origin.startsWith('https://') ||
    !credential.origins.includes(origin)
  ) {
    throw toolAuthFailed({
      message: `execute.auth caller_token: the caller's token may not be sent to ${origin ?? 'a URL that does not parse'}.`,
      meta: { reason: 'caller_token_origin_not_listed', tool_origin: origin },
    });
  }
  return { Authorization: `Bearer ${credential.token}` };
};

/**
 * Computes the credential headers for one request. Returns only the headers to
 * merge — the caller owns the request, so signing stays a pure function of the
 * already-final method, url, headers and body.
 */
export const applyHttpToolAuth = async (args: {
  auth: HttpToolAuthConfig;
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
  identity?: HttpToolAuthIdentity;
  now?: Date;
}): Promise<Record<string, string>> => {
  const now = args.now ?? new Date();

  if (args.auth.type === 'oauth_connection') {
    if (!args.identity) {
      throw toolAuthFailed({
        message:
          'execute.auth oauth_connection needs the identity of the call.',
      });
    }
    const accessToken = await resolveOauthConnectionAccessToken({
      ...args.identity,
      oauthClientId: args.auth.oauthClientId,
      now,
    });
    return { Authorization: `Bearer ${accessToken}` };
  }

  if (args.auth.type === 'actor_token') {
    return actorTokenHeaders({
      auth: args.auth,
      url: args.url,
      identity: args.identity,
      now,
    });
  }

  if (args.auth.type === 'caller_token') {
    return callerTokenHeaders({ url: args.url, identity: args.identity });
  }

  if (args.auth.type === 'aws_sigv4') {
    return signAwsSigV4({
      auth: args.auth,
      method: args.method,
      url: args.url,
      headers: args.headers,
      body: args.body,
      now,
    }).headers;
  }

  const accessToken = await getGcpAccessToken({ auth: args.auth, now });

  return { Authorization: `Bearer ${accessToken}` };
};

/**
 * Merges credential headers over the request headers, dropping any existing
 * entry with the same name in a different casing. Two keys differing only by
 * case both survive an object spread and `Headers` would join their values with
 * a comma — which for `Authorization` or `X-Amz-Date` sends something other
 * than what was signed.
 */
export const mergeAuthHeaders = (args: {
  headers: Record<string, string>;
  authHeaders: Record<string, string>;
}): Record<string, string> => {
  const authNames = new Set(
    Object.keys(args.authHeaders).map((name) => {
      return name.toLowerCase();
    })
  );

  const kept = Object.entries(args.headers).filter(([name]) => {
    return !authNames.has(name.toLowerCase());
  });

  return { ...Object.fromEntries(kept), ...args.authHeaders };
};
