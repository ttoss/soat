import type { Context } from 'src/Context';
import { notFound } from 'src/errors';
import { getMemoryStore } from 'src/lib/memoryStores';
import { projectSrn } from 'src/lib/srnNames';
import { buildResourceTagContext } from 'src/lib/tags';

import { requireAllowed } from './resourceAccess';

export type LoadedMemoryStore = NonNullable<
  Awaited<ReturnType<typeof getMemoryStore>>
>;

/** A collection named under a store: `…/memory_store/<id>/<child>`. */
export type MemoryStoreChild = 'memory' | 'memory_rule';

/**
 * Authorizes `action` on the store, or on its `child` collection, with the
 * store's own tags as the condition context — a missing context makes every
 * `iam:ResourceTag/<key>` condition evaluate against nothing, which silently
 * drops a `Deny`. A create names its `child`, the name a formation create asks
 * on (`formationTarget`); a grant on the store reaches it.
 */
export const authorizeMemoryStore = async (args: {
  ctx: Context;
  memoryStore: LoadedMemoryStore;
  action: string;
  child: MemoryStoreChild | null;
}): Promise<void> => {
  const { memoryStore, child } = args;
  const projectId = memoryStore.project_id!;
  const store = { type: 'memory_store', id: memoryStore.id };
  await requireAllowed({
    ctx: args.ctx,
    check: {
      projectPublicId: projectId,
      action: args.action,
      resource: child
        ? projectSrn({ projectId, parent: store, type: child })
        : projectSrn({ projectId, type: 'memory_store', id: memoryStore.id }),
      context: buildResourceTagContext({
        resourceType: child ?? 'memory_store',
        tags: memoryStore.tags,
      }),
    },
    notFound: notFound({ noun: 'Memory store', id: memoryStore.id }),
  });
};

/**
 * Loads the memory store a request targets and authorizes `action` through
 * {@link authorizeMemoryStore}. It lives in its own module because a memory
 * **rule** passes its store's gate too.
 */
export const requireMemoryStore = async (args: {
  ctx: Context;
  memoryStorePublicId: string;
  action: string;
  child: MemoryStoreChild | null;
}): Promise<LoadedMemoryStore> => {
  const memoryStore = await getMemoryStore({ id: args.memoryStorePublicId });
  if (!memoryStore) {
    throw notFound({ noun: 'Memory store', id: args.memoryStorePublicId });
  }
  await authorizeMemoryStore({ ...args, memoryStore });
  return memoryStore;
};
