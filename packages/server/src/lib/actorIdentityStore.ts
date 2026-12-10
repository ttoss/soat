import createDebug from 'debug';

import { db } from '../db';
import { DomainError } from '../errors';
import type { Transaction } from './dbTransaction';
import {
  createdByColumns,
  type RecordedPrincipal,
  servedPrincipal,
} from './principals';

const log = createDebug('naturali-engine:actor-identities');

export type ActorIdentityRow = InstanceType<(typeof db)['ActorIdentity']>;

/**
 * Who proved an identity: the OAuth client whose provider answered for it, or
 * the caller that linked it (`null` when no principal is recorded).
 */
export type IdentitySource =
  | { type: 'oauth_client'; oauthClientId: string }
  | { type: 'caller'; principal: RecordedPrincipal | null };

/** The part before the first `:`; `null` for an identity without one. */
export const identityProvider = (identity: string): string | null => {
  const at = identity.indexOf(':');
  return at > 0 ? identity.slice(0, at) : null;
};

const sourceColumns = (source: IdentitySource) => {
  if (source.type === 'oauth_client') {
    return {
      sourceType: source.type,
      sourceOauthClientId: source.oauthClientId,
      ...createdByColumns(null),
    };
  }
  return {
    sourceType: source.type,
    sourceOauthClientId: null,
    ...createdByColumns(source.principal),
  };
};

export const mapActorIdentity = (row: ActorIdentityRow) => {
  return {
    identity: row.identity,
    provider: identityProvider(row.identity),
    source:
      row.sourceType === 'oauth_client'
        ? { type: 'oauth_client' as const, id: row.sourceOauthClientId }
        : {
            type: 'caller' as const,
            ...servedPrincipal({ row, prefix: 'createdBy', wire: '' }),
          },
    created_at: row.createdAt,
  };
};

/** The same text whoever holds it: the answer never names another actor. */
export const identityAlreadyLinked = (identity: string): DomainError => {
  return new DomainError(
    'IDENTITY_ALREADY_LINKED',
    `The identity '${identity}' is linked to another actor of this project.`,
    { identity }
  );
};

export const findActorIdentity = (args: {
  projectId: number;
  identity: string;
  transaction: Transaction;
}): Promise<ActorIdentityRow | null> => {
  return db.ActorIdentity.findOne({
    where: { projectId: args.projectId, identity: args.identity },
    transaction: args.transaction,
  });
};

/**
 * Links `identity` to the actor inside `transaction`: `created: false` when
 * the actor already holds it, `IDENTITY_ALREADY_LINKED` when another does.
 */
export const linkIdentityInTransaction = async (args: {
  projectId: number;
  actorRowId: number;
  identity: string;
  source: IdentitySource;
  transaction: Transaction;
}): Promise<{ row: ActorIdentityRow; created: boolean }> => {
  // `findOrCreate` re-reads the row a racing insert wrote.
  const [row, created] = await db.ActorIdentity.findOrCreate({
    where: { projectId: args.projectId, identity: args.identity },
    defaults: { actorId: args.actorRowId, ...sourceColumns(args.source) },
    transaction: args.transaction,
  });
  if (row.actorId !== args.actorRowId) {
    log('linkIdentity: %s held by another actor', args.identity);
    throw identityAlreadyLinked(args.identity);
  }
  log(
    'linkIdentity: %s actor row %d created=%s',
    args.identity,
    args.actorRowId,
    created
  );
  return { row, created };
};
