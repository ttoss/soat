import createDebug from 'debug';

import { db } from '../db';
import {
  findActorIdentity,
  identityAlreadyLinked,
  type IdentitySource,
  linkIdentityInTransaction,
} from './actorIdentityStore';
import { actorIncludes, type ActorRow, actors, mapActor } from './actors';
import type { Transaction } from './dbTransaction';
import { isUniqueViolation } from './uniqueViolation';

const log = createDebug('naturali-engine:actors');

type NewActor = {
  projectId: number;
  name: string;
  instructions?: string | null;
  agentId?: number | null;
  chatId?: number | null;
};

/** Inserts the actor and, for an `external_id`, links it as an identity. */
const insertActor = async (args: {
  actor: NewActor;
  externalId?: string;
  source: IdentitySource;
  transaction: Transaction;
}) => {
  const actor = await db.Actor.create(
    {
      projectId: args.actor.projectId,
      name: args.actor.name,
      externalId: args.externalId,
      instructions: args.actor.instructions ?? null,
      agentId: args.actor.agentId ?? null,
      chatId: args.actor.chatId ?? null,
    },
    { transaction: args.transaction }
  );
  if (args.externalId !== undefined) {
    await linkIdentityInTransaction({
      projectId: args.actor.projectId,
      actorRowId: actor.id as number,
      identity: args.externalId,
      source: args.source,
      transaction: args.transaction,
    });
  }
  return actor;
};

export const createActor = async (
  args: NewActor & { externalId?: string; source: IdentitySource }
) => {
  log('createActor %o', args);

  const actor = await db.sequelize.transaction(
    async (transaction: Transaction) => {
      const { externalId } = args;
      if (
        externalId !== undefined &&
        (await findActorIdentity({
          projectId: args.projectId,
          identity: externalId,
          transaction,
        }))
      ) {
        throw identityAlreadyLinked(externalId);
      }
      return insertActor({
        actor: args,
        externalId,
        source: args.source,
        transaction,
      });
    }
  );

  const created = await actors.reload(actor);

  log('createActor: created actor id=%s', created.publicId);
  return mapActor(created);
};

/**
 * The actor holding the identity `externalId`, else a new actor with it as
 * its `external_id` and first identity, linked by `source`.
 */
export const findOrCreateActor = async (
  args: NewActor & { externalId: string; source: IdentitySource }
) => {
  log('findOrCreateActor %o', args);

  const attempt = () => {
    return db.sequelize.transaction(async (transaction: Transaction) => {
      const held = await findActorIdentity({
        projectId: args.projectId,
        identity: args.externalId,
        transaction,
      });
      if (held) {
        return { actorRowId: held.actorId, created: false };
      }
      const actor = await insertActor({
        actor: args,
        externalId: args.externalId,
        source: args.source,
        transaction,
      });
      return { actorRowId: actor.id as number, created: true };
    });
  };
  let outcome: { actorRowId: number; created: boolean };
  try {
    outcome = await attempt();
  } catch (error) {
    // A racing request created it: the retry finds it.
    if (!isUniqueViolation(error)) throw error;
    outcome = await attempt();
  }

  const actor: ActorRow = await db.Actor.findByPk(outcome.actorRowId, {
    include: actorIncludes(),
    rejectOnEmpty: true,
  });
  log(
    'findOrCreateActor: actor=%s created=%s',
    actor.publicId,
    outcome.created
  );
  return { actor: mapActor(actor), created: outcome.created };
};
