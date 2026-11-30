import type { AuthUser } from '../Context';
import type { DeniedPrincipal } from '../lib/authorizationDenial';
import { isPlainObject } from '../lib/plainObject';
import { parseBound } from '../lib/principalBound';
import type { TokenType } from '../lib/signedTokens';
import { readToolContextLayer } from '../lib/toolContextLayer';

/** The claims that carry an IAM token bound: `bnd`, with its `jti` and optional `prn`, `tcx` and `iat_ms`. */
export type BoundClaims = {
  typ: TokenType;
  key?: string;
  prj?: string;
  bnd?: unknown;
  jti?: string;
  prn?: unknown;
  tcx?: unknown;
  iat_ms?: unknown;
};

/**
 * A bound claim that does not parse, or an IAM token missing its key, bound or
 * id, cannot be held to what it was minted with, so the token is refused.
 */
export const holdsItsBound = (claims: BoundClaims): boolean => {
  if (parseBound(claims.bnd) === null) return false;
  if (readToolContextLayer(claims.tcx) === null) return false;
  if (claims.typ !== 'iam') return true;
  return (
    typeof claims.prj === 'string' &&
    typeof claims.key === 'string' &&
    typeof claims.jti === 'string' &&
    parseBound(claims.bnd) !== undefined
  );
};

const readPrincipalClaim = (
  prn: unknown
): { type: string; id: string } | undefined => {
  if (!isPlainObject(prn)) return undefined;
  const { type, id } = prn;
  return typeof type === 'string' && typeof id === 'string'
    ? { type, id }
    : undefined;
};

/** Whom a denial by an IAM token's bound names: its jti and the principal it was minted for. */
export const boundDenier = (claims: BoundClaims): DeniedPrincipal => {
  const principal = readPrincipalClaim(claims.prn);
  return {
    type: 'iam_token',
    id: claims.jti ?? null,
    ...(principal ? { principal } : {}),
  };
};

/**
 * The `iamToken` an authenticated caller carries, its layer, and when the
 * token naming its principal was issued, if any.
 */
export const boundIdentityFields = (
  claims: BoundClaims
): Pick<AuthUser, 'iamToken' | 'toolContextLayer' | 'actsForIssuedAt'> => {
  if (claims.typ !== 'iam' || typeof claims.jti !== 'string') return {};
  const principal = readPrincipalClaim(claims.prn);
  const layer = readToolContextLayer(claims.tcx);
  const issuedAt = typeof claims.iat_ms === 'number' ? claims.iat_ms : null;
  return {
    iamToken: { jti: claims.jti, ...(principal ? { principal } : {}) },
    ...(layer ? { toolContextLayer: layer } : {}),
    ...(principal && issuedAt !== null ? { actsForIssuedAt: issuedAt } : {}),
  };
};
