import crypto from 'node:crypto';

import { Op } from '@ttoss/postgresdb';
import createDebug from 'debug';
import { db } from 'src/db';

import { DomainError } from '../errors';
import { findOrCreateActor } from './actorCreation';
import { actors } from './actors';
import type { Transaction } from './dbTransaction';
import {
  mapOauthSignInProfile,
  readOauthIdentity,
} from './oauthClientIdentity';
import type { OauthClientRow } from './oauthClients';
import type {
  CodeExchange,
  OauthCallbackOutcome,
} from './oauthConnectionCallback';
import {
  mapOauthConnection,
  type OauthConnectionRow,
  oauthConnections,
  tokenColumns,
} from './oauthConnections';
import { markOauthConnectionConnected } from './oauthConnectionStatus';

const log = createDebug('naturali-engine:oauth-sign-in');

const SIGN_IN_CODE_PREFIX = 'osic_';

const SIGN_IN_CODE_TTL_MS = 5 * 60 * 1000;

const hashSignInCode = (code: string): string => {
  return crypto.createHash('sha256').update(code).digest('hex');
};

const invalidCode = (): DomainError => {
  return new DomainError(
    'OAUTH_SIGN_IN_CODE_INVALID',
    "The sign_in_code is unknown, already spent, expired or of another project than the caller's."
  );
};

/** A failed sign-in keeps no connection: it never had an actor. */
const failSignIn = async (args: {
  row: OauthConnectionRow;
  failure: DomainError;
  returnUrl: string | null;
}): Promise<OauthCallbackOutcome> => {
  log(
    'failSignIn: connection=%s code=%s',
    args.row.publicId,
    args.failure.code
  );
  await args.row.destroy();
  return {
    connection: null,
    returnUrl: args.returnUrl,
    failure: args.failure,
    signIn: { code: null },
  };
};

/**
 * The connection that holds the grant: the actor's earlier one through the
 * same client, reconnected as a re-authorization would, else the sign-in's.
 */
const settleConnection = async (args: {
  row: OauthConnectionRow;
  actorRowId: number;
}): Promise<OauthConnectionRow> => {
  return db.sequelize.transaction(async (transaction: Transaction) => {
    const earlier = (await db.OauthConnection.findOne({
      where: {
        oauthClientId: args.row.oauthClientId,
        actorId: args.actorRowId,
      },
      transaction,
    })) as OauthConnectionRow | null;
    if (earlier) {
      await args.row.destroy({ transaction });
      return earlier;
    }
    await args.row.update({ actorId: args.actorRowId }, { transaction });
    return args.row;
  });
};

/**
 * The callback of a sign-in: reads the person's account with the new access
 * token, finds or creates the actor `<provider>:<account id>`, connects it,
 * and issues the single-use code the app trades for an actor token.
 */
export const completeOauthSignIn = async (args: {
  row: OauthConnectionRow;
  client: OauthClientRow;
  exchanged: CodeExchange;
  returnUrl: string | null;
  now: Date;
}): Promise<OauthCallbackOutcome> => {
  const { row, client, exchanged } = args;
  if ('failure' in exchanged) return failSignIn({ ...args, ...exchanged });
  const read = await readOauthIdentity({
    identity: client.identity,
    accessToken: exchanged.tokens.accessToken,
  });
  if ('failure' in read) return failSignIn({ ...args, ...read });

  const found = await findOrCreateActor({
    projectId: row.projectId,
    externalId: read.externalId,
    name: read.profile.name ?? read.profile.username ?? read.externalId,
    source: { type: 'oauth_client', oauthClientId: client.publicId },
  });
  const actor = await actors.getByPublicId({ id: found.actor.id });
  const target = await settleConnection({ row, actorRowId: actor.id });
  await markOauthConnectionConnected({
    row: target,
    columns: {
      ...tokenColumns(exchanged.tokens),
      grantedScopes: exchanged.tokens.scopes ?? client.scopes,
      connectedAt: args.now,
    },
  });

  const code = `${SIGN_IN_CODE_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
  await db.OauthSignInCode.create({
    codeHash: hashSignInCode(code),
    projectId: row.projectId,
    oauthConnectionId: target.id,
    actorId: actor.id,
    actorCreated: found.created,
    profile: read.profile,
    expiresAt: new Date(args.now.getTime() + SIGN_IN_CODE_TTL_MS),
  });
  log(
    'completeOauthSignIn: connection=%s actor=%s created=%s',
    target.publicId,
    actor.publicId,
    found.created
  );
  return {
    connection: mapOauthConnection(await oauthConnections.reload(target)),
    returnUrl: args.returnUrl,
    failure: null,
    signIn: { code },
  };
};

const liveCodeWhere = (args: { code: unknown; now: Date }) => {
  return {
    codeHash: hashSignInCode(typeof args.code === 'string' ? args.code : ''),
    expiresAt: { [Op.gt]: args.now },
  };
};

/**
 * The actor an unspent code of the caller's project signs in, without
 * spending it: the caller is authorized on that actor first.
 */
export const findOauthSignInCode = async (args: {
  code: unknown;
  projectPublicId: string;
  now?: Date;
}) => {
  const row = await db.OauthSignInCode.findOne({
    where: liveCodeWhere({ code: args.code, now: args.now ?? new Date() }),
    include: [
      { model: db.Project, as: 'project', attributes: ['publicId'] },
      { model: db.Actor, as: 'actor', attributes: ['publicId'] },
    ],
  });
  if (!row || row.project?.publicId !== args.projectPublicId) {
    log('findOauthSignInCode: no live code in %s', args.projectPublicId);
    throw invalidCode();
  }
  return {
    actorId: row.actor.publicId,
    created: row.actorCreated,
    profile: mapOauthSignInProfile(row.profile),
  };
};

/** Spends the code inside `transaction`, once: a racing second spend fails. */
export const spendOauthSignInCode = async (args: {
  code: unknown;
  transaction: Transaction;
  now?: Date;
}): Promise<void> => {
  const spent = await db.OauthSignInCode.destroy({
    where: liveCodeWhere({ code: args.code, now: args.now ?? new Date() }),
    transaction: args.transaction,
  });
  log('spendOauthSignInCode: spent=%d', spent);
  if (spent !== 1) throw invalidCode();
};
