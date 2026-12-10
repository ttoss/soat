import createDebug from 'debug';
import { db } from 'src/db';

import { DomainError } from '../errors';
import { type OauthClientRow, resolveOauthClient } from './oauthClients';
import {
  connectionIncludes,
  hashState,
  mapOauthConnection,
  type OauthConnectionRow,
  oauthConnections,
  tokenColumns,
} from './oauthConnections';
import {
  markOauthConnectionConnected,
  markOauthConnectionDisconnected,
} from './oauthConnectionStatus';
import { linkProvedIdentity } from './oauthIdentityLink';
import { completeOauthSignIn } from './oauthSignIn';
import {
  describeTokenFailure,
  oauthEndpointClient,
  type TokenSet,
  toTokenSet,
} from './oauthTokenEndpoint';
import { decryptValue } from './secrets';

const log = createDebug('naturali-engine:oauth-connections');

const callbackFailed = (message: string) => {
  return new DomainError('OAUTH_CALLBACK_FAILED', message);
};

/**
 * Claims the pending authorization `state` names, once: a replayed or expired
 * state matches no row.
 */
const claimState = async (args: { state: string; now: Date }) => {
  const stateHash = hashState(args.state);
  const row = (await db.OauthConnection.findOne({
    where: { stateHash },
    include: connectionIncludes(),
  })) as OauthConnectionRow | null;
  if (!row) return null;
  const pending = {
    codeVerifier: row.encryptedCodeVerifier
      ? decryptValue(row.encryptedCodeVerifier)
      : null,
    redirectUri: row.redirectUri,
    returnUrl: row.returnUrl,
    expired: !row.stateExpiresAt || row.stateExpiresAt <= args.now,
  };
  const [claimed] = await db.OauthConnection.update(
    {
      stateHash: null,
      stateExpiresAt: null,
      encryptedCodeVerifier: null,
      returnUrl: null,
    },
    { where: { id: row.id, stateHash } }
  );
  return claimed === 1 && !pending.expired ? { row, pending } : null;
};

export type OauthCallbackOutcome = {
  /** `null` for a sign-in that failed before it found its actor. */
  connection: ReturnType<typeof mapOauthConnection> | null;
  returnUrl: string | null;
  failure: DomainError | null;
  /** A sign-in's outcome: the code the app trades for an actor token. */
  signIn: { code: string | null } | null;
};

const recordFailure = async (args: {
  row: OauthConnectionRow;
  failure: DomainError;
}) => {
  const error = { code: args.failure.code, message: args.failure.message };
  if (args.row.status === 'connected') {
    await args.row.update({ error });
    return;
  }
  await markOauthConnectionDisconnected({
    row: args.row,
    error,
    transaction: null,
  });
};

export type CodeExchange = { tokens: TokenSet } | { failure: DomainError };

const exchangeCode = async (args: {
  code?: string;
  error?: string;
  errorDescription?: string;
  client: OauthClientRow;
  pending: { codeVerifier: string | null; redirectUri: string | null };
  now: Date;
}): Promise<CodeExchange> => {
  if (args.error || !args.code) {
    const detail = args.errorDescription ? ` (${args.errorDescription})` : '';
    return {
      failure: callbackFailed(
        `The provider refused the authorization: ${args.error ?? 'no code'}${detail}.`
      ),
    };
  }
  const endpoint = oauthEndpointClient(await resolveOauthClient(args.client));
  try {
    const tokens = await endpoint.exchangeCode({
      code: args.code,
      redirectUri: args.pending.redirectUri ?? undefined,
      codeVerifier: args.pending.codeVerifier ?? undefined,
    });
    return { tokens: toTokenSet({ tokens, now: args.now }) };
  } catch (error) {
    return {
      failure: callbackFailed(
        `The token endpoint refused the authorization code: ${describeTokenFailure(error)}.`
      ),
    };
  }
};

/** The provider's redirect: exchanges the code and stores the tokens. */
export const completeOauthConnection = async (args: {
  state?: string;
  code?: string;
  error?: string;
  errorDescription?: string;
  now?: Date;
}): Promise<OauthCallbackOutcome> => {
  const now = args.now ?? new Date();
  const claimed = args.state
    ? await claimState({ state: args.state, now })
    : null;
  if (!claimed) {
    log('completeOauthConnection: unknown, used or expired state');
    throw callbackFailed(
      'The authorization state is unknown, already used or expired; start the connection again.'
    );
  }
  const { row, pending } = claimed;
  const client = row.oauthClient as OauthClientRow;

  const code = await exchangeCode({ ...args, client, pending, now });
  if (row.actorId === null) {
    return completeOauthSignIn({
      row,
      client,
      exchanged: code,
      returnUrl: pending.returnUrl,
      now,
    });
  }
  const exchanged = row.linksIdentity
    ? await linkProvedIdentity({
        row,
        actorRowId: row.actorId,
        client,
        exchanged: code,
      })
    : code;
  if ('failure' in exchanged) {
    await recordFailure({ row, failure: exchanged.failure });
  } else {
    await markOauthConnectionConnected({
      row,
      columns: {
        ...tokenColumns(exchanged.tokens),
        grantedScopes: exchanged.tokens.scopes ?? client.scopes,
        connectedAt: now,
      },
    });
  }
  const failure = 'failure' in exchanged ? exchanged.failure : null;
  log(
    'completeOauthConnection: connection=%s failed=%s',
    row.publicId,
    !!failure
  );
  return {
    connection: mapOauthConnection(await oauthConnections.reload(row)),
    returnUrl: pending.returnUrl,
    failure,
    signIn: null,
  };
};
