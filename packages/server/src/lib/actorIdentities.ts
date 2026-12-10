import createDebug from 'debug';

import { db } from '../db';
import { DomainError, notFound } from '../errors';
import {
  type IdentitySource,
  linkIdentityInTransaction,
  mapActorIdentity,
} from './actorIdentityStore';
import { actors } from './actors';
import type { Transaction } from './dbTransaction';
import { paginatedList } from './pagination';

const log = createDebug('naturali-engine:actor-identities');

export const listActorIdentities = async (args: {
  id: string;
  limit?: number;
  cursor?: string;
}) => {
  log('listActorIdentities: actor=%s', args.id);
  const actor = await actors.getByPublicId({ id: args.id });
  return paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: { actorId: args.id },
    where: { actorId: actor.id as number },
    order: [['createdAt', 'ASC']],
    tiebreak: ['id'],
    query: ({ where, limit, order }) => {
      return db.ActorIdentity.findAll({ where, order, limit });
    },
    map: mapActorIdentity,
  });
};

/** `created: false` when the actor already holds the identity. */
export const linkActorIdentity = async (args: {
  id: string;
  identity: string;
  source: IdentitySource;
}) => {
  log('linkActorIdentity: actor=%s identity=%s', args.id, args.identity);
  const actor = await actors.getByPublicId({ id: args.id });
  const linked = await db.sequelize.transaction((transaction: Transaction) => {
    return linkIdentityInTransaction({
      projectId: actor.projectId,
      actorRowId: actor.id as number,
      identity: args.identity,
      source: args.source,
      transaction,
    });
  });
  return { identity: mapActorIdentity(linked.row), created: linked.created };
};

/**
 * Unlinks one of the actor's identities, never its last. Unlinking its
 * `external_id` clears it, so an `external_id` is always an identity.
 */
export const unlinkActorIdentity = async (args: {
  id: string;
  identity: string;
}) => {
  log('unlinkActorIdentity: actor=%s identity=%s', args.id, args.identity);
  const actor = await actors.getByPublicId({ id: args.id });
  await db.sequelize.transaction(async (transaction: Transaction) => {
    // Serializes unlinks of one actor, so two never both pass the last check.
    await db.Actor.findByPk(actor.id as number, {
      lock: true,
      transaction,
      rejectOnEmpty: true,
    });
    const rows = await db.ActorIdentity.findAll({
      where: { actorId: actor.id as number },
      transaction,
    });
    const row = rows.find((candidate) => {
      return candidate.identity === args.identity;
    });
    if (!row) throw notFound({ noun: 'Identity', id: args.identity });
    if (rows.length === 1) {
      throw new DomainError(
        'IDENTITY_LAST',
        `The identity '${args.identity}' is the actor's last; link another first.`
      );
    }
    await row.destroy({ transaction });
    if (actor.externalId === args.identity) {
      await actor.update({ externalId: null }, { transaction });
    }
  });
};
