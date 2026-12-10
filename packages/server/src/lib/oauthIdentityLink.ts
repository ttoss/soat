import createDebug from 'debug';

import { db } from '../db';
import {
  findActorIdentity,
  identityAlreadyLinked,
  linkIdentityInTransaction,
} from './actorIdentityStore';
import type { Transaction } from './dbTransaction';
import { readOauthIdentity } from './oauthClientIdentity';
import type { OauthClientRow } from './oauthClients';
import type { CodeExchange } from './oauthConnectionCallback';
import type { OauthConnectionRow } from './oauthConnections';

const log = createDebug('naturali-engine:oauth-identity-link');

/**
 * The callback of a `link` connection: reads the provider account with the
 * new access token and links `<provider>:<id>` to the connection's actor,
 * proved by the client. A failure keeps the tokens out of the connection.
 */
export const linkProvedIdentity = async (args: {
  row: OauthConnectionRow;
  actorRowId: number;
  client: OauthClientRow;
  exchanged: CodeExchange;
}): Promise<CodeExchange> => {
  const { row, actorRowId, client, exchanged } = args;
  if ('failure' in exchanged) return exchanged;
  const read = await readOauthIdentity({
    identity: client.identity,
    accessToken: exchanged.tokens.accessToken,
  });
  if ('failure' in read) return read;
  const refused = await db.sequelize.transaction(
    async (transaction: Transaction) => {
      const held = await findActorIdentity({
        projectId: row.projectId,
        identity: read.externalId,
        transaction,
      });
      if (held && held.actorId !== actorRowId) {
        return identityAlreadyLinked(read.externalId);
      }
      await linkIdentityInTransaction({
        projectId: row.projectId,
        actorRowId,
        identity: read.externalId,
        source: { type: 'oauth_client', oauthClientId: client.publicId },
        transaction,
      });
      return null;
    }
  );
  if (refused) {
    log('linkProvedIdentity: connection=%s %s', row.publicId, refused.code);
    return { failure: refused };
  }
  log('linkProvedIdentity: connection=%s linked', row.publicId);
  return exchanged;
};
