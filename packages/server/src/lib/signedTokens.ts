import crypto from 'node:crypto';

import jwt, { type JwtPayload, type SignOptions } from 'jsonwebtoken';

import { deploymentSigningKey } from './deploymentSigningKey';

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

/** The kinds a request may present as `Authorization: Bearer`, on REST and `/mcp`. */
export const BEARER_TOKEN_TYPES = [
  'login',
  'oauth',
  'iam',
] as const satisfies readonly TokenType[];

export type BearerTokenType = (typeof BEARER_TOKEN_TYPES)[number];

export type VerifiedToken<T extends TokenType> = JwtPayload & { typ: T };

export type TokenTtl = NonNullable<SignOptions['expiresIn']>;

/** `typ` is written last, so no claim can overwrite it. */
export const signToken = (args: {
  typ: TokenType;
  claims: Record<string, unknown>;
  expiresIn: TokenTtl;
}): string => {
  return jwt.sign({ ...args.claims, typ: args.typ }, readJwtSecret(), {
    expiresIn: args.expiresIn,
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
  try {
    const payload = jwt.verify(args.token, readJwtSecret());
    if (typeof payload === 'string' || typeof payload.exp !== 'number') {
      return null;
    }
    const { typ } = payload;
    if (!isAccepted(args.accept, typ)) return null;
    return { ...payload, typ };
  } catch {
    return null;
  }
};

/**
 * The kinds signed with the deployment's Ed25519 key, for a receiver outside
 * the server to verify against a published JWKS. The server never accepts one.
 */
export const DEPLOYMENT_TOKEN_TYPES = ['actor'] as const;

export type DeploymentTokenType = (typeof DEPLOYMENT_TOKEN_TYPES)[number];

const encodeSegment = (value: object): string => {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
};

/**
 * An EdDSA JWT over `claims`, `typ` and `iat`/`exp` written last; `null` when
 * the deployment configures no key.
 */
export const signDeploymentToken = (args: {
  typ: DeploymentTokenType;
  claims: Record<string, unknown>;
  expiresInSeconds: number;
  now?: Date;
}): string | null => {
  const key = deploymentSigningKey();
  if (!key) return null;
  const iat = Math.floor((args.now ?? new Date()).getTime() / 1000);
  const signingInput = `${encodeSegment({
    alg: 'EdDSA',
    typ: 'JWT',
    kid: key.published.kid,
  })}.${encodeSegment({
    ...args.claims,
    typ: args.typ,
    iat,
    exp: iat + args.expiresInSeconds,
  })}`;
  const signature = crypto
    .sign(null, Buffer.from(signingInput), key.privateKey)
    .toString('base64url');
  return `${signingInput}.${signature}`;
};

/** A 32-byte key derived from the server's secret, distinct per `info` label. */
export const deriveSecretKey = (args: { info: string }): Buffer => {
  return Buffer.from(
    crypto.hkdfSync('sha256', readJwtSecret(), Buffer.alloc(0), args.info, 32)
  );
};
