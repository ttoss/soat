import crypto from 'node:crypto';

import { Op } from '@ttoss/postgresdb';
import createDebug from 'debug';

import { db } from '../db';
import { DomainError } from '../errors';
import {
  ACTOR_REFRESH_TOKEN_TTL_SECONDS,
  mintActorAccessToken,
} from './actorIssuer';
import { actors } from './actors';
import type { Transaction } from './dbTransaction';
import type { ResourceIncludes } from './modelIncludes';
import { paginatedList } from './pagination';
import { projectScopeWhere } from './projectScope';
import { makeResourceAccessor } from './resourceAccessor';

const log = createDebug('naturali-engine:actorTokens');

/**
 * An actor token: a short-lived access token from the project's actor issuer
 * and a refresh token that works once. Only hashes of refresh tokens are
 * stored; presenting a spent one is reuse and revokes the actor token.
 */

const REFRESH_TOKEN_PREFIX = 'asrt_';

const MAX_AUDIENCE_LENGTH = 512;

type ActorTokenRow = InstanceType<(typeof db)['ActorToken']> & {
  project?: InstanceType<(typeof db)['Project']>;
  actor?: InstanceType<(typeof db)['Actor']>;
};

const actorTokenIncludes = (): ResourceIncludes => {
  return [
    { model: db.Project, as: 'project', attributes: ['publicId'] },
    { model: db.Actor, as: 'actor', attributes: ['publicId', 'externalId'] },
  ];
};

const actorTokens = makeResourceAccessor<ActorTokenRow>({
  model: () => {
    return db.ActorToken;
  },
  includes: actorTokenIncludes,
  label: 'Actor token',
});

const hashRefreshToken = (token: string): string => {
  return crypto.createHash('sha256').update(token).digest('hex');
};

const newRefreshToken = (): string => {
  return `${REFRESH_TOKEN_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
};

const mapActorToken = (row: ActorTokenRow) => {
  return {
    id: row.publicId,
    project_id: row.project?.publicId,
    actor_id: row.actor?.publicId,
    audience: row.audience,
    expires_at: row.expiresAt,
    last_refreshed_at: row.lastRefreshedAt,
    created_at: row.createdAt,
  };
};

const invalid = (): DomainError => {
  return new DomainError(
    'ACTOR_TOKEN_INVALID',
    'The refresh token is unknown, expired, already used or of a revoked actor token.'
  );
};

const reloadActorToken = async (id: unknown): Promise<ActorTokenRow> => {
  const row: ActorTokenRow | null = await actorTokens.reload({ id });
  if (!row) throw invalid();
  return row;
};

/** The tokens of an actor token, its refresh token freshly issued. */
const issueTokens = async (args: {
  actorToken: ActorTokenRow;
  now: Date;
  transaction: Transaction;
}) => {
  const refreshToken = newRefreshToken();
  const expiresAt = new Date(
    args.now.getTime() + ACTOR_REFRESH_TOKEN_TTL_SECONDS * 1000
  );
  await db.ActorTokenRefreshToken.create(
    {
      tokenHash: hashRefreshToken(refreshToken),
      actorTokenId: args.actorToken.id,
      expiresAt,
    },
    { transaction: args.transaction }
  );
  await args.actorToken.update(
    { expiresAt },
    { transaction: args.transaction }
  );
  const { project, actor } = args.actorToken;
  if (!project || !actor) throw invalid();
  const { accessToken, expiresIn } = mintActorAccessToken({
    actor: {
      id: actor.publicId,
      externalId: actor.externalId ?? null,
      projectPublicId: project.publicId,
    },
    audience: args.actorToken.audience,
    now: args.now,
  });
  return {
    ...mapActorToken(args.actorToken),
    expires_at: expiresAt,
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_in: expiresIn,
  };
};

export const validateActorTokenAudience = (audience: unknown): string => {
  if (
    typeof audience !== 'string' ||
    !audience.trim() ||
    audience.length > MAX_AUDIENCE_LENGTH
  ) {
    throw new DomainError(
      'VALIDATION_FAILED',
      `audience is required: the receiver the access token names, at most ${MAX_AUDIENCE_LENGTH} characters.`,
      { field: 'audience' }
    );
  }
  return audience;
};

/** The project an actor is in, for the route to authorize the write on. */
export const findActorTokenActorScope = async (args: { actorId: string }) => {
  const scope = await actors.findScope({ id: args.actorId });
  if (!scope) {
    throw new DomainError(
      'ACTOR_NOT_FOUND',
      `Actor '${args.actorId}' does not exist.`,
      { actor_id: args.actorId }
    );
  }
  return scope;
};

export const createActorToken = async (args: {
  actorId: string;
  audience: string;
  now?: Date;
}) => {
  log('createActorToken: actor=%s', args.actorId);
  const now = args.now ?? new Date();
  const actor = await actors.getByPublicId({
    id: args.actorId,
    errorCode: 'ACTOR_NOT_FOUND',
  });
  return db.sequelize.transaction(async (transaction: Transaction) => {
    const created = await db.ActorToken.create(
      {
        projectId: actor.projectId,
        actorId: actor.id,
        audience: args.audience,
        expiresAt: now,
      },
      { transaction }
    );
    const actorToken = await actorTokens.reload(created, { transaction });
    return issueTokens({ actorToken, now, transaction });
  });
};

/**
 * The actor token a refresh token belongs to, and its actor's scope, for the
 * route to authorize the refresh before anything is spent or revoked.
 */
export const findRefreshTokenOwner = async (args: {
  refreshToken: unknown;
}) => {
  if (typeof args.refreshToken !== 'string' || !args.refreshToken) {
    throw invalid();
  }
  const token = await db.ActorTokenRefreshToken.findOne({
    where: { tokenHash: hashRefreshToken(args.refreshToken) },
  });
  if (!token) throw invalid();
  const actorToken = await reloadActorToken(token.actorTokenId);
  return {
    actorTokenId: actorToken.publicId,
    actorId: actorToken.actor?.publicId ?? '',
    projectPublicId: actorToken.project?.publicId ?? '',
  };
};

export const refreshActorToken = async (args: {
  refreshToken: string;
  now?: Date;
}) => {
  const now = args.now ?? new Date();
  const tokenHash = hashRefreshToken(args.refreshToken);
  return db.sequelize
    .transaction(async (transaction: Transaction) => {
      const token = await db.ActorTokenRefreshToken.findOne({
        where: { tokenHash },
        transaction,
        lock: true,
      });
      if (!token) throw invalid();
      if (token.spentAt) {
        log(
          'refreshActorToken: reuse, revoking actor token=%d',
          token.actorTokenId
        );
        await db.ActorToken.destroy({
          where: { id: token.actorTokenId },
          transaction,
        });
        return null;
      }
      if (token.expiresAt.getTime() <= now.getTime()) throw invalid();
      await token.update({ spentAt: now }, { transaction });
      const actorToken = (await db.ActorToken.findOne({
        where: { id: token.actorTokenId },
        include: actorTokenIncludes(),
        transaction,
      })) as ActorTokenRow | null;
      if (!actorToken) throw invalid();
      await actorToken.update({ lastRefreshedAt: now }, { transaction });
      return issueTokens({ actorToken, now, transaction });
    })
    .then((issued) => {
      // Thrown after the commit, so the revocation a reuse caused stands.
      if (!issued) throw invalid();
      return issued;
    });
};

export const listActorTokens = async (args: {
  projectIds?: number[];
  actorId?: string;
  limit?: number;
  cursor?: string;
  now?: Date;
}) => {
  const now = args.now ?? new Date();
  const actor = args.actorId
    ? await db.Actor.findOne({
        where: {
          publicId: args.actorId,
          ...projectScopeWhere({ projectIds: args.projectIds }),
        },
        attributes: ['id'],
      })
    : undefined;
  // A filter id that names nothing here matches no row.
  const projectIds = actor === null ? [] : args.projectIds;
  return paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: { projectIds: args.projectIds, actorId: args.actorId },
    where: {
      ...projectScopeWhere({ projectIds }),
      ...(actor ? { actorId: actor.id } : {}),
      expiresAt: { [Op.gt]: now },
    },
    order: [['createdAt', 'ASC']],
    query: ({ where, limit, order }) => {
      return db.ActorToken.findAll({
        where,
        limit,
        order,
        include: actorTokenIncludes(),
      }) as Promise<ActorTokenRow[]>;
    },
    map: mapActorToken,
  });
};

/** The actor and project an actor token belongs to, `null` for an unknown id. */
export const findActorTokenScope = async (args: { id: string }) => {
  const row = (await db.ActorToken.findOne({
    where: { publicId: args.id },
    include: actorTokenIncludes(),
  })) as ActorTokenRow | null;
  if (!row?.project || !row.actor) return null;
  return {
    actorId: row.actor.publicId,
    projectPublicId: row.project.publicId,
  };
};

export const deleteActorToken = async (args: { id: string }) => {
  log('deleteActorToken: id=%s', args.id);
  await db.ActorToken.destroy({ where: { publicId: args.id } });
};
