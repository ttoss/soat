import type { Context } from 'src/Context';
import { notFound } from 'src/errors';
import { getMemory } from 'src/lib/memories';
import { getMemoryStore } from 'src/lib/memoryStores';
import { projectSrn } from 'src/lib/srnNames';
import { buildResourceTagContext } from 'src/lib/tags';

import { requireAuth } from './helpers';
import { memoryPins } from './memoryPins';
import { resourceRefusal } from './resourceAccess';

/**
 * Resolves a memory by its (globally unique) id and authorizes `action` on
 * `srn:project/<pid>/memory_store/<sid>/memory/<id>`, then on its store.
 * Every by-id route resolves through here, so the `memory_store_id` and
 * `actor_id` pins confine all of them: another store's or another actor's
 * memory is `404`. Returns the mapped memory.
 */
export const resolveEntryForAction = async (args: {
  ctx: Context;
  entryId: string;
  action: string;
}): Promise<NonNullable<Awaited<ReturnType<typeof getMemory>>>> => {
  const { ctx, entryId, action } = args;
  const entry = memoryPins.assertItem({
    ctx,
    item: await getMemory({ id: entryId }),
    notFound: () => {
      return notFound({ noun: 'Memory', id: entryId });
    },
  });
  const memoryStore = await getMemoryStore({ id: entry.memory_store_id! });
  if (!memoryStore) {
    throw notFound({ noun: 'Memory', id: entryId });
  }

  requireAuth(ctx);
  const projectPublicId = memoryStore.project_id!;
  const refuse = async (resource: string) => {
    return resourceRefusal({
      ctx,
      projectPublicId,
      notFound: notFound({ noun: 'Memory', id: entryId }),
      action,
      resource,
    });
  };

  // The memory's own name first, so admission asks on it; the store and the
  // memory each decide with their own tags.
  const memory = projectSrn({
    projectId: projectPublicId,
    parent: { type: 'memory_store', id: memoryStore.id },
    type: 'memory',
    id: entry.id,
  });
  const memoryAllowed = await ctx.authUser.isAllowed({
    projectPublicId,
    action,
    resource: memory,
    tagBags: [memoryStore.tags ?? {}, entry.tags ?? {}],
  });
  if (!memoryAllowed) throw await refuse(memory);

  // The store gate the memory list passes, so a memory is read by id exactly
  // when the list shows it.
  const store = projectSrn({
    projectId: projectPublicId,
    type: 'memory_store',
    id: memoryStore.id,
  });
  const storeAllowed = await ctx.authUser.isAllowed({
    projectPublicId,
    action,
    resource: store,
    context: buildResourceTagContext({
      resourceType: 'memory_store',
      tags: memoryStore.tags,
    }),
  });
  if (!storeAllowed) throw await refuse(store);

  return entry;
};
