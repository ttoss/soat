import type { Context } from 'src/Context';

import { resourcePins } from './resourcePins';
import { servedListActor } from './servedActor';

/**
 * The pins `listMemories` declares, confining every `/memories/{memory_id}`
 * route. `actor_id` also narrows a store's export and assertion ledger.
 */
export const memoryPins = resourcePins({ listOperation: 'listMemories' });

/**
 * The actor a store's memories are read for: the served actor, else the
 * `?actor_id` pin. A pin naming another actor than the served one is refused.
 */
export const memoryListActor = (ctx: Context): string | undefined => {
  return servedListActor({ ctx, actorId: memoryPins.read(ctx, 'actor_id') });
};
