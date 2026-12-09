import type { Context } from 'src/Context';
import { DomainError } from 'src/errors';

/**
 * The end user a request serves: a session turn's builtin call, an
 * `On-Behalf-Of` assertion naming one, or an actor access token. Every route
 * of an actor-owned item (session, conversation, memory, playbook case) reads
 * it here, so the request reaches that actor's items only
 * (`tests/harness/servedActor.test.mjs`).
 */
export const servedActor = (ctx: Context): string | null => {
  return ctx.authUser?.actor ?? null;
};

const actorMismatch = (actor: string): DomainError => {
  return new DomainError(
    'ACTOR_MISMATCH',
    `This request serves actor ${actor}, so \`actor_id\` must name it.`,
    { actor_id: actor }
  );
};

/**
 * The `actor_id` an item is created with. A request serving an actor names
 * that actor, so an item's owner is always explicit.
 */
export const servedCreateActor = <T>(args: { ctx: Context; actorId: T }): T => {
  const actor = servedActor(args.ctx);
  if (actor !== null && args.actorId !== actor) throw actorMismatch(actor);
  return args.actorId;
};

/**
 * The actor a listing filters by: the served actor, else the one the call
 * names. Naming another actor than the served one is refused.
 */
export const servedListActor = (args: {
  ctx: Context;
  actorId: string | undefined;
}): string | undefined => {
  const actor = servedActor(args.ctx);
  if (actor === null) return args.actorId;
  if (args.actorId !== undefined && args.actorId !== actor) {
    throw actorMismatch(actor);
  }
  return actor;
};

/** Whether an item is outside the actor the request serves. */
export const outsideServedActor = (args: {
  ctx: Context;
  actorId: string | null | undefined;
}): boolean => {
  const actor = servedActor(args.ctx);
  return actor !== null && args.actorId !== actor;
};

/**
 * Refuses an item outside the served actor (another actor's, or no actor's)
 * as if it did not exist.
 */
export const assertServedActorItem = (args: {
  ctx: Context;
  actorId: string | null | undefined;
  notFound: () => DomainError;
}): void => {
  if (outsideServedActor(args)) throw args.notFound();
};
