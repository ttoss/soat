import crypto from 'node:crypto';

import { type JsonWebKeySet } from '@ttoss/auth-core';
import createDebug from 'debug';

import { db } from '../db';
import { DomainError } from '../errors';
import { actors } from './actors';
import { deploymentJwks } from './deploymentSigningKey';
import { ISSUER } from './serverIssuer';
import {
  signDeploymentToken,
  unverifiedSubject,
  verifyDeploymentToken,
} from './signedTokens';
import { fillUrlTemplate, readUrlTemplate } from './urlTemplate';

const log = createDebug('naturali-engine:actorIssuer');

/**
 * Each project issues tokens for its actors under an `iss` of its own, so a
 * verifier checking only `iss` and `aud` never accepts a token another project
 * minted for an actor carrying the same `external_id`. Every project's tokens
 * are signed with the deployment's key.
 */

/** Long enough for a few calls, short enough that a leaked copy goes stale. */
export const ACTOR_ACCESS_TOKEN_TTL_SECONDS = 600;

export const ACTOR_REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

export const ACTOR_ISSUERS_PATH = '/actor-issuers';

const ISSUER_URL_TEMPLATE_ENV = 'ACTOR_ISSUER_URL_TEMPLATE';

/**
 * The template every project's issuer URL is built from, for a deployment whose
 * issuer documents a gateway serves. It names the project, so no two projects
 * share an `iss`. Validated at boot by `loadBootConfig`.
 */
export const readActorIssuerUrlTemplate = (): string | undefined => {
  const template = readUrlTemplate({
    env: ISSUER_URL_TEMPLATE_ENV,
    placeholder: '{project_id}',
    without: 'every project would sign under one issuer',
  });
  if (!template) return undefined;
  if (!/^https?:\/\/[^/]/.test(template)) {
    throw new DomainError(
      'VALIDATION_FAILED',
      `${ISSUER_URL_TEMPLATE_ENV} must be an absolute http(s) URL: a token's iss is one.`
    );
  }
  return template.replace(/\/+$/, '');
};

export const actorIssuerUrl = (args: { projectPublicId: string }): string => {
  const template = readActorIssuerUrlTemplate();
  if (template) {
    return fillUrlTemplate({
      template,
      values: { project_id: args.projectPublicId },
    });
  }
  return `${ISSUER}${ACTOR_ISSUERS_PATH}/${args.projectPublicId}`;
};

const jwksUri = (args: { projectPublicId: string }): string => {
  return `${actorIssuerUrl(args)}/.well-known/jwks.json`;
};

const ACTOR_TOKEN_AUDIENCE_ENV = 'ACTOR_TOKEN_AUDIENCE';

/**
 * The `aud` an actor access token must name to authenticate here: this
 * server's public URL, or the gateway's that relays its tokens. A token minted
 * for a tool's origin never does, so a tool cannot replay it.
 */
export const actorTokenAudience = (): string => {
  return process.env[ACTOR_TOKEN_AUDIENCE_ENV] || ISSUER;
};

export const getActorIssuer = (args: { projectPublicId: string }) => {
  log('getActorIssuer: project=%s', args.projectPublicId);
  return {
    project_id: args.projectPublicId,
    issuer: actorIssuerUrl(args),
    jwks_uri: jwksUri(args),
    access_token_ttl_seconds: ACTOR_ACCESS_TOKEN_TTL_SECONDS,
    refresh_token_ttl_seconds: ACTOR_REFRESH_TOKEN_TTL_SECONDS,
  };
};

/** The discovery document served under the issuer, for a verifier's library. */
export const actorIssuerMetadata = (args: { projectPublicId: string }) => {
  return {
    issuer: actorIssuerUrl(args),
    jwks_uri: jwksUri(args),
    id_token_signing_alg_values_supported: ['EdDSA'],
    subject_types_supported: ['public'],
    response_types_supported: [],
  };
};

export const actorIssuerJwks = (): JsonWebKeySet => {
  return deploymentJwks();
};

export type TokenActor = {
  id: string;
  externalId?: string | null;
  projectPublicId: string;
};

/**
 * A short-lived JWT naming `actor` to `audience`, and as `sid` the actor token
 * issuing it, which this server requires of a token presented to it. Throws
 * `ACTOR_ISSUER_NOT_CONFIGURED` when the deployment configures no key.
 */
export const mintActorAccessToken = (args: {
  actor: TokenActor;
  audience: string;
  actorToken: string | null;
}): { accessToken: string; expiresIn: number } => {
  log(
    'mintActorAccessToken: actor=%s audience=%s',
    args.actor.id,
    args.audience
  );
  const token = signDeploymentToken({
    typ: 'actor',
    claims: {
      iss: actorIssuerUrl({ projectPublicId: args.actor.projectPublicId }),
      sub: args.actor.id,
      aud: args.audience,
      ...(args.actor.externalId ? { external_id: args.actor.externalId } : {}),
      ...(args.actorToken ? { sid: args.actorToken } : {}),
      jti: crypto.randomUUID(),
    },
    expiresInSeconds: ACTOR_ACCESS_TOKEN_TTL_SECONDS,
  });
  if (!token) {
    throw new DomainError(
      'ACTOR_ISSUER_NOT_CONFIGURED',
      'This deployment configures no signing key, so it issues no actor token.'
    );
  }
  return { accessToken: token, expiresIn: ACTOR_ACCESS_TOKEN_TTL_SECONDS };
};

/** The actor token `sid` names, when it is live and of `actorId`. */
const liveActorToken = async (args: {
  sid: unknown;
  actorId: string;
}): Promise<string | null> => {
  if (typeof args.sid !== 'string' || !args.sid) return null;
  const row = await db.ActorToken.findOne({
    where: { publicId: args.sid },
    attributes: ['id'],
    include: [
      {
        model: db.Actor,
        as: 'actor',
        where: { publicId: args.actorId },
        attributes: [],
        required: true,
      },
    ],
  });
  return row ? args.sid : null;
};

/**
 * The actor an access token names, its actor token and its project, when the
 * token verifies against that project's issuer, names `actorTokenAudience`
 * and an actor token still live; null for any other token, an expired one, or
 * one whose actor or actor token is gone.
 */
export const verifyActorAccessToken = async (args: {
  token: string;
}): Promise<{
  actorId: string;
  actorTokenId: string;
  projectPublicId: string;
} | null> => {
  const actorId = unverifiedSubject(args.token);
  if (!actorId) return null;
  const scope = await actors.findScope({ id: actorId });
  if (!scope) return null;
  const { projectPublicId } = scope;
  const claims = verifyDeploymentToken({
    token: args.token,
    issuer: actorIssuerUrl({ projectPublicId }),
    audience: actorTokenAudience(),
  });
  if (claims?.typ !== 'actor') return null;
  const actorTokenId = await liveActorToken({ sid: claims.sid, actorId });
  if (!actorTokenId) return null;
  log('verifyActorAccessToken: actor=%s', actorId);
  return { actorId, actorTokenId, projectPublicId };
};
