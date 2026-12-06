import crypto from 'node:crypto';

import {
  type AssertionAuthority,
  sealAssertionAuthority,
} from './assertionAuthority';
import { deploymentJwks, deploymentSigningKey } from './deploymentSigningKey';
import { naturaliEngineHeader } from './headerPrefix';
import { ISSUER } from './serverIssuer';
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

const encode = (value: object): string => {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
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
  const key = deploymentSigningKey();
  if (!key) return {};
  const name = toolAssertionHeaderName();

  const iat = Math.floor(Date.now() / 1000);
  const signingInput = `${encode({
    alg: 'EdDSA',
    typ: 'JWT',
    kid: key.published.kid,
  })}.${encode({
    iss: ISSUER,
    aud: audienceOf(args.url),
    iat,
    exp: iat + TOOL_ASSERTION_TTL_SECONDS,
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
  })}`;
  const signature = crypto
    .sign(null, Buffer.from(signingInput), key.privateKey)
    .toString('base64url');
  return { [name]: `${signingInput}.${signature}` };
};

const decodeSegment = (segment: string): unknown => {
  try {
    return JSON.parse(Buffer.from(segment, 'base64url').toString('utf-8'));
  } catch {
    return null;
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};

/** The token's segments when its header names this deployment's key. */
const ownSegments = (args: { token: string; kid: string }) => {
  const [header, payload, signature, ...rest] = args.token.split('.');
  if (!header || !payload || !signature || rest.length > 0) return null;
  const protectedHeader = decodeSegment(header);
  if (
    !isRecord(protectedHeader) ||
    protectedHeader.alg !== 'EdDSA' ||
    protectedHeader.kid !== args.kid
  ) {
    return null;
  }
  return { header, payload, signature };
};

/**
 * The claims of an assertion this deployment signed and that has not expired,
 * or `null`. Only the current key verifies: a rotated-out key's assertions
 * are at most one TTL old anyway.
 */
export const verifyOwnToolAssertion = (
  token: string
): Record<string, unknown> | null => {
  const key = deploymentSigningKey();
  if (!key) return null;
  const segments = ownSegments({ token, kid: key.published.kid });
  if (!segments) return null;
  const valid = crypto.verify(
    null,
    Buffer.from(`${segments.header}.${segments.payload}`),
    crypto.createPublicKey(key.privateKey),
    Buffer.from(segments.signature, 'base64url')
  );
  const claims = decodeSegment(segments.payload);
  if (!valid || !isRecord(claims) || claims.iss !== ISSUER) return null;
  const unexpired =
    typeof claims.exp === 'number' && claims.exp * 1000 >= Date.now();
  return unexpired ? claims : null;
};
