import crypto from 'node:crypto';

import { type JwtPayload, signJwt, verifyJwt } from '@ttoss/auth-core';

import { deploymentJwks, deploymentSigningKey } from './deploymentSigningKey';
import { isPlainObject } from './plainObject';

/**
 * The secret every server-signed JWT shares. Read per call; `loadBootConfig`
 * reads it at boot, so a serving process without it never starts.
 */
export const readJwtSecret = (): string => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET environment variable is not set');
  }
  return secret;
};

/**
 * Every kind of JWT the server signs. All share one secret, so a token is told
 * apart by its `typ` claim alone, never by which other claims it carries.
 */
export const TOKEN_TYPES = [
  'login',
  'oauth',
  'iam',
  'file-download',
  'ingestion-callback',
  'causation',
] as const;

export type TokenType = (typeof TOKEN_TYPES)[number];

/**
 * The kinds of this secret a request may present as `Authorization: Bearer`,
 * on REST and `/mcp`; an actor access token is a deployment token instead.
 */
export const BEARER_TOKEN_TYPES = [
  'login',
  'oauth',
  'iam',
] as const satisfies readonly TokenType[];

export type BearerTokenType = (typeof BEARER_TOKEN_TYPES)[number];

export type VerifiedToken<T extends TokenType> = JwtPayload & { typ: T };

/**
 * `typ` and `exp` are written last, so no claim can overwrite them. `exp`
 * counts from `issuedAtSeconds` when the caller reports an expiry of its own.
 */
export const signToken = (args: {
  typ: TokenType;
  claims: Record<string, unknown>;
  expiresInSeconds: number;
  issuedAtSeconds?: number;
}): string => {
  const issuedAt = args.issuedAtSeconds ?? Math.floor(Date.now() / 1000);
  return signJwt({
    secret: readJwtSecret(),
    payload: {
      ...args.claims,
      typ: args.typ,
      exp: issuedAt + args.expiresInSeconds,
    },
  });
};

const isAccepted = <T extends TokenType>(
  accept: readonly T[],
  typ: unknown
): typ is T => {
  return accept.some((kind) => {
    return kind === typ;
  });
};

/** The verified claims, or null for a token that is invalid, expired or of another kind. */
export const verifyToken = <T extends TokenType>(args: {
  token: string;
  accept: readonly T[];
}): VerifiedToken<T> | null => {
  // The server is both issuer and audience of every kind, all on one secret:
  // `typ` is what tells one kind from another.
  const payload = verifyJwt({
    token: args.token,
    secret: readJwtSecret(),
    audience: null,
    issuer: null,
  });
  if (!payload) return null;
  const { typ } = payload;
  if (!isAccepted(args.accept, typ)) return null;
  return { ...payload, typ };
};

/**
 * The kinds signed with the deployment's Ed25519 key, for a receiver outside
 * the server to verify against a published JWKS. The server accepts one only
 * through `verifyDeploymentToken`. A tool assertion carries no `typ`.
 */
export const DEPLOYMENT_TOKEN_TYPES = ['actor'] as const;

export type DeploymentTokenType = (typeof DEPLOYMENT_TOKEN_TYPES)[number];

/**
 * An EdDSA JWT over `claims`, `typ` and `iat`/`exp` written last; `null` when
 * the deployment configures no key.
 */
export const signDeploymentToken = (args: {
  typ: DeploymentTokenType | null;
  claims: Record<string, unknown>;
  expiresInSeconds: number;
}): string | null => {
  const key = deploymentSigningKey();
  if (!key) return null;
  return signJwt({
    key,
    payload: args.typ ? { ...args.claims, typ: args.typ } : args.claims,
    expiresInSeconds: args.expiresInSeconds,
  });
};

/**
 * The claims of an unexpired token the deployment's current key signed for
 * `issuer` and naming `audience` (`null`: any), or `null`, also when the
 * deployment configures no key.
 */
export const verifyDeploymentToken = (args: {
  token: string;
  issuer: string;
  audience: string | null;
}): JwtPayload | null => {
  if (!deploymentSigningKey()) return null;
  return verifyJwt({
    token: args.token,
    jwks: deploymentJwks(),
    issuer: args.issuer,
    audience: args.audience,
  });
};

/**
 * The `sub` a token's payload names, its signature unchecked: only to find
 * the issuer it must then verify against. Null for anything else.
 */
export const unverifiedSubject = (token: string): string | null => {
  const payload = token.split('.')[1];
  if (!payload) return null;
  try {
    const claims: unknown = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf-8')
    );
    return isPlainObject(claims) && typeof claims.sub === 'string'
      ? claims.sub
      : null;
  } catch {
    return null;
  }
};

/** A 32-byte key derived from the server's secret, distinct per `info` label. */
export const deriveSecretKey = (args: { info: string }): Buffer => {
  return Buffer.from(
    crypto.hkdfSync('sha256', readJwtSecret(), Buffer.alloc(0), args.info, 32)
  );
};
