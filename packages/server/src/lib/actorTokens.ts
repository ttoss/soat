import crypto from 'node:crypto';

import {
  createRefreshRotation,
  type OAuthClient,
  type RefreshTokenStore,
} from '@ttoss/auth-core';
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
import { assertWriterHolds, type Writer } from './writerRule';

const log = createDebug('naturali-engine:actorTokens');

/**
 * An actor token: a short-lived access token from the project's actor issuer
 * and a refresh token that works once, rotated by `@ttoss/auth-core`. Only
 * hashes of refresh tokens are stored; presenting a spent one is reuse and
 * revokes the actor token.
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
    policy_ids: row.policyIds,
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

const ACTOR_TOKEN_CLIENT: OAuthClient = {
  client_id: 'actor-token',
  redirect_uris: [],
};

/**
 * Rotation over `actor_token_refresh_tokens` inside `transaction`. The owner a
 * reuse revokes is the actor token, which a refresh token's subject names.
 */
const actorTokenRotation = (transaction: Transaction) => {
  const store: RefreshTokenStore = {
    save: async (token) => {
      const actorTokenId = Number(token.subject);
      const expiresAt = new Date(token.expiresAt);
      await db.ActorTokenRefreshToken.create(
        { tokenHash: token.tokenHash, actorTokenId, expiresAt },
        { transaction }
      );
      await db.ActorToken.update(
        { expiresAt },
        { where: { id: actorTokenId }, transaction }
      );
    },
    get: async (tokenHash) => {
      const row = await db.ActorTokenRefreshToken.findOne({
        where: { tokenHash },
        transaction,
      });
      if (!row) return undefined;
      return {
        tokenHash,
        clientId: ACTOR_TOKEN_CLIENT.client_id,
        subject: String(row.actorTokenId),
        scopes: [],
        expiresAt: row.expiresAt.getTime(),
        consumedAt: row.spentAt?.getTime(),
      };
    },
    consume: async ({ tokenHash, at }) => {
      const [count] = await db.ActorTokenRefreshToken.update(
        { spentAt: new Date(at) },
        { where: { tokenHash, spentAt: null }, transaction }
      );
      return count === 1;
    },
    delete: async (tokenHash) => {
      await db.ActorTokenRefreshToken.destroy({
        where: { tokenHash },
        transaction,
      });
    },
    deleteByOwner: async ({ subject }) => {
      log('actorTokenRotation: reuse, revoking actor token=%s', subject);
      await db.ActorToken.destroy({
        where: { id: Number(subject) },
        transaction,
      });
    },
  };
  return createRefreshRotation({
    store,
    refreshTokenTtl: ACTOR_REFRESH_TOKEN_TTL_SECONDS,
    generateToken: newRefreshToken,
    hashToken: hashRefreshToken,
  });
};

/** The tokens of an actor token, its refresh token freshly issued. */
const issueTokens = async (args: {
  actorToken: ActorTokenRow;
  transaction: Transaction;
}) => {
  const refreshToken = await actorTokenRotation(args.transaction).issue({
    client: ACTOR_TOKEN_CLIENT,
    subject: String(args.actorToken.id),
    scopes: [],
  });
  await args.actorToken.reload({ transaction: args.transaction });
  const { project, actor } = args.actorToken;
  if (!project || !actor) throw invalid();
  const { accessToken, expiresIn } = mintActorAccessToken({
    actor: {
      id: actor.publicId,
      externalId: actor.externalId ?? null,
      projectPublicId: project.publicId,
    },
    audience: args.actorToken.audience,
    actorToken: args.actorToken.publicId,
  });
  return {
    ...mapActorToken(args.actorToken),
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

/**
 * An actor token whose requests act under `policyIds`, which the writer must
 * hold (`assertWriterHolds`). `beforeIssue` runs in the issuing transaction
 * once the writer is checked: what it spends, it spends only with the token.
 */
export const createActorToken = async (args: {
  actorId: string;
  audience: string;
  policyIds: string[] | null | undefined;
  writer: Writer;
  beforeIssue: ((transaction: Transaction) => Promise<void>) | null;
}) => {
  log('createActorToken: actor=%s', args.actorId);
  const actor = await actors.getByPublicId({
    id: args.actorId,
    errorCode: 'ACTOR_NOT_FOUND',
  });
  const policies = await assertWriterHolds({
    carrier: 'actorTokens',
    writer: args.writer,
    projectId: actor.projectId,
    carried: { policyIds: args.policyIds },
  });
  return db.sequelize.transaction(async (transaction: Transaction) => {
    await args.beforeIssue?.(transaction);
    const created = await db.ActorToken.create(
      {
        projectId: actor.projectId,
        actorId: actor.id,
        audience: args.audience,
        policyIds: policies.map((policy) => {
          return policy.publicId;
        }),
        expiresAt: new Date(),
      },
      { transaction }
    );
    const actorToken = await actorTokens.reload(created, { transaction });
    return issueTokens({ actorToken, transaction });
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

export const refreshActorToken = async (args: { refreshToken: string }) => {
  return db.sequelize
    .transaction(async (transaction: Transaction) => {
      const approved = await actorTokenRotation(transaction).onRefreshToken({
        refreshToken: args.refreshToken,
        client: ACTOR_TOKEN_CLIENT,
        scopes: [],
      });
      if (!approved) return null;
      const actorToken = (await db.ActorToken.findOne({
        where: { id: Number(approved.subject) },
        include: actorTokenIncludes(),
        transaction,
      })) as ActorTokenRow | null;
      if (!actorToken) return null;
      await actorToken.update({ lastRefreshedAt: new Date() }, { transaction });
      return issueTokens({ actorToken, transaction });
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
