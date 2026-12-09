/**
 * Postgres-backed stores for the OAuth authorization server. Every
 * single-use step (`consume`, `approve`) is one conditional statement or a
 * locked read, so two concurrent calls never both succeed.
 */
import type { models } from '@naturali/engine-postgresdb';
import type {
  AuthCodeStore,
  ClientStore,
  OAuthClient,
  PendingApproval,
  PendingAuthorization,
  PendingAuthorizationStore,
  RefreshTokenStore,
  StoredAuthorizationCode,
  StoredRefreshToken,
} from '@ttoss/auth-core';
import { Op } from '@ttoss/postgresdb';
import createDebug from 'debug';

import { db } from '../db';

const log = createDebug('naturali-engine:oauth-stores');

type PendingRow = InstanceType<typeof models.OauthPendingAuthorization>;

const splitScopes = (scopes: string): string[] => {
  return scopes.split(' ').filter(Boolean);
};

export const clientStore: ClientStore = {
  get: async (clientId: string): Promise<OAuthClient | undefined> => {
    const row = await db.OauthClient.findOne({ where: { clientId } });
    return row ? (row.clientData as OAuthClient) : undefined;
  },
  register: async (client: OAuthClient): Promise<void> => {
    await db.OauthClient.upsert({
      clientId: client.client_id,
      clientData: client,
    });
  },
};

export const authCodeStore: AuthCodeStore = {
  save: async (code: StoredAuthorizationCode): Promise<void> => {
    await db.OauthAuthCode.create({
      code: code.code,
      codeData: code,
      expiresAt: new Date(code.expiresAt),
    });
  },
  consume: async (
    code: string
  ): Promise<StoredAuthorizationCode | undefined> => {
    const row = await db.OauthAuthCode.findOne({ where: { code } });
    if (!row) return undefined;
    // Of concurrent redemptions, only the one whose delete removed the row
    // gets the code.
    const removed = await db.OauthAuthCode.destroy({ where: { code } });
    log('authCodeStore.consume: redeemed=%s', removed === 1);
    if (removed !== 1 || row.expiresAt.getTime() <= Date.now()) {
      return undefined;
    }
    return row.codeData as StoredAuthorizationCode;
  },
};

export const refreshTokenStore: RefreshTokenStore = {
  save: async (token: StoredRefreshToken): Promise<void> => {
    await db.OauthRefreshToken.upsert({
      tokenHash: token.tokenHash,
      clientId: token.clientId,
      subject: token.subject,
      scopes: token.scopes.join(' '),
      expiresAt: new Date(token.expiresAt),
      consumedAt: token.consumedAt != null ? new Date(token.consumedAt) : null,
    });
  },
  get: async (tokenHash: string): Promise<StoredRefreshToken | undefined> => {
    const row = await db.OauthRefreshToken.findOne({ where: { tokenHash } });
    if (!row) return undefined;
    return {
      tokenHash: row.tokenHash,
      clientId: row.clientId,
      subject: row.subject,
      scopes: splitScopes(row.scopes),
      expiresAt: row.expiresAt.getTime(),
      consumedAt: row.consumedAt != null ? row.consumedAt.getTime() : undefined,
    };
  },
  consume: async ({ tokenHash, at }): Promise<boolean> => {
    const [count] = await db.OauthRefreshToken.update(
      { consumedAt: new Date(at) },
      { where: { tokenHash, consumedAt: null } }
    );
    log('refreshTokenStore.consume: consumed=%s', count === 1);
    return count === 1;
  },
  delete: async (tokenHash: string): Promise<void> => {
    await db.OauthRefreshToken.destroy({ where: { tokenHash } });
  },
  deleteByOwner: async ({ clientId, subject }): Promise<void> => {
    log('refreshTokenStore.deleteByOwner: client=%s', clientId);
    await db.OauthRefreshToken.destroy({ where: { clientId, subject } });
  },
};

const toPendingAuthorization = (row: PendingRow): PendingAuthorization => {
  return {
    id: row.requestId,
    clientId: row.clientId,
    redirectUri: row.redirectUri,
    scopes: splitScopes(row.scopes),
    state: row.state ?? undefined,
    codeChallenge: row.codeChallenge,
    codeChallengeMethod: row.codeChallengeMethod,
    resource: row.resource ?? undefined,
    expiresAt: row.expiresAt.getTime(),
    approval:
      row.approvalSubject != null &&
      row.approvalScopes != null &&
      row.resumeSecretHash != null
        ? {
            subject: row.approvalSubject,
            scopes: splitScopes(row.approvalScopes),
            resumeSecretHash: row.resumeSecretHash,
          }
        : undefined,
  };
};

/**
 * The pending-authorization store, recording an approval with `grantedScopes`
 * in place of the scopes auth-core passes. A consent grants a project and a
 * permission selection, never a subset of what the client asked for, so the
 * approval carries the selection.
 */
export const pendingAuthorizationStore = (args: {
  grantedScopes?: string[];
}): PendingAuthorizationStore => {
  return {
    save: async (pending: PendingAuthorization): Promise<void> => {
      log('pendingAuthorizationStore.save: client=%s', pending.clientId);
      await db.OauthPendingAuthorization.create({
        requestId: pending.id,
        clientId: pending.clientId,
        redirectUri: pending.redirectUri,
        scopes: pending.scopes.join(' '),
        state: pending.state ?? null,
        codeChallenge: pending.codeChallenge,
        codeChallengeMethod: pending.codeChallengeMethod,
        resource: pending.resource ?? null,
        expiresAt: new Date(pending.expiresAt),
      });
    },
    get: async (id: string): Promise<PendingAuthorization | undefined> => {
      const row = await db.OauthPendingAuthorization.findOne({
        where: { requestId: id },
      });
      return row ? toPendingAuthorization(row) : undefined;
    },
    approve: async (params: {
      id: string;
      approval: PendingApproval;
    }): Promise<boolean> => {
      const [count] = await db.OauthPendingAuthorization.update(
        {
          approvalSubject: params.approval.subject,
          approvalScopes: (args.grantedScopes ?? params.approval.scopes).join(
            ' '
          ),
          resumeSecretHash: params.approval.resumeSecretHash,
        },
        {
          where: {
            requestId: params.id,
            approvalSubject: null,
            expiresAt: { [Op.gt]: new Date() },
          },
        }
      );
      log('pendingAuthorizationStore.approve: approved=%s', count === 1);
      return count === 1;
    },
    consume: async (id: string): Promise<PendingAuthorization | undefined> => {
      const consumed = await db.sequelize.transaction(async (transaction) => {
        const row = await db.OauthPendingAuthorization.findOne({
          where: { requestId: id },
          lock: true,
          transaction,
        });
        if (!row) return undefined;
        await row.destroy({ transaction });
        return toPendingAuthorization(row);
      });
      log('pendingAuthorizationStore.consume: consumed=%s', !!consumed);
      return consumed;
    },
    delete: async (id: string): Promise<void> => {
      await db.OauthPendingAuthorization.destroy({ where: { requestId: id } });
    },
  };
};
