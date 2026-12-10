import crypto from 'node:crypto';

import {
  type AssertionAuthority,
  sealAssertionAuthority,
} from './assertionAuthority';
import { deploymentJwks, deploymentSigningKey } from './deploymentSigningKey';
import { naturaliEngineHeader } from './headerPrefix';
import { ISSUER } from './serverIssuer';
import { signDeploymentToken, verifyDeploymentToken } from './signedTokens';
import { RESERVED_TOOL_CONTEXT_KEYS } from './toolContext';

/**
 * Tool assertions — a short-lived EdDSA JWT on every outbound tool request,
 * naming the tool and project that sent it. Asymmetric so any receiver can
 * verify against the published JWKS without holding a secret that would also
 * let it forge one.
 */

/** Long enough for one request to arrive, short enough that a copy is stale. */
export const TOOL_ASSERTION_TTL_SECONDS = 60;

export const isToolAssertionConfigured = (): boolean => {
  return deploymentSigningKey() !== null;
};

/** The public half, for `GET /.well-known/tool-assertion-jwks.json`. */
export const toolAssertionJwks = deploymentJwks;

/** `<NATURALI_ENGINE_HEADER_PREFIX>Tool-Assertion`. */
export const toolAssertionHeaderName = (): string => {
  return naturaliEngineHeader('Tool-Assertion');
};

/**
 * Who sent a tool request. `context` is the call's `tool_context`: only its
 * reserved identity keys are read, because only those are server-derived — a
 * caller cannot address them on any entry point (`toolContext.ts`).
 */
export type ToolAssertionIdentity = {
  /** Public id; `null` for an inline (unpersisted) definition. */
  toolId: string | null;
  /** Public id of the tool's own project. */
  projectId: string;
  /** Public ids of the agent and generation whose turn made the call. */
  agentId?: string | null;
  generationId?: string | null;
  /** Public id of the durable work making the call (`WorkAuthority.work`). */
  workId?: string | null;
  context?: Record<string, string>;
  /**
   * The sender's authority, sealed whole into `ath`. Its `principal`, the one
   * the call's chain of work acts for, is signed in the clear as `acts_for`
   * only to a server that opted in (`forwardPrincipal`).
   */
  authority: AssertionAuthority;
  forwardPrincipal: boolean;
};

/** Origin and path only: a query string can carry a credential. */
const audienceOf = (url: string): string => {
  const parsed = new URL(url);
  return `${parsed.origin}${parsed.pathname}`;
};

const identityClaims = (
  context: Record<string, string> | undefined
): Record<string, string> => {
  const claims: Record<string, string> = {};
  for (const key of RESERVED_TOOL_CONTEXT_KEYS) {
    const value = context?.[key];
    if (value) claims[key] = value;
  }
  return claims;
};

/**
 * The header carrying the assertion for one request, or nothing when the
 * deployment configures no key. Signed per request, since it binds the body
 * and the target.
 */
export const toolAssertionHeaders = (args: {
  identity: ToolAssertionIdentity;
  url: string;
  body: string;
}): Record<string, string> => {
  const token = signDeploymentToken({
    typ: null,
    claims: {
      iss: ISSUER,
      aud: audienceOf(args.url),
      jti: crypto.randomUUID(),
      ...(args.identity.toolId ? { tool_id: args.identity.toolId } : {}),
      project_id: args.identity.projectId,
      ...(args.identity.agentId ? { agent_id: args.identity.agentId } : {}),
      ...(args.identity.generationId
        ? { generation_id: args.identity.generationId }
        : {}),
      ...(args.identity.workId ? { work_id: args.identity.workId } : {}),
      ...identityClaims(args.identity.context),
      ...(args.identity.forwardPrincipal && args.identity.authority.principal
        ? { acts_for: args.identity.authority.principal }
        : {}),
      ath: sealAssertionAuthority({ authority: args.identity.authority }),
      body_sha256: crypto
        .createHash('sha256')
        .update(args.body)
        .digest('base64url'),
    },
    expiresInSeconds: TOOL_ASSERTION_TTL_SECONDS,
  });
  return token ? { [toolAssertionHeaderName()]: token } : {};
};

/**
 * The claims of an assertion this deployment signed and that has not expired,
 * or `null`. Only the current key verifies: a rotated-out key's assertions
 * are at most one TTL old anyway.
 */
export const verifyOwnToolAssertion = (
  token: string
): Record<string, unknown> | null => {
  return verifyDeploymentToken({ token, issuer: ISSUER, audience: null });
};
