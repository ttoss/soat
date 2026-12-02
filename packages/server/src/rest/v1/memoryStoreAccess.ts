import type { Context } from 'src/Context';
import { notFound } from 'src/errors';
import {
  getMemoryStore,
  type MemoryStoreChild,
  memoryStoreTarget,
} from 'src/lib/memoryStores';

import { requireAllowed } from './resourceAccess';

export type LoadedMemoryStore = NonNullable<
  Awaited<ReturnType<typeof getMemoryStore>>
>;

/** Authorizes `action` on the store, or on its `child` collection (`memoryStoreTarget`). */
export const authorizeMemoryStore = async (args: {
  ctx: Context;
  memoryStore: LoadedMemoryStore;
  action: string;
  child: MemoryStoreChild | null;
}): Promise<void> => {
  const { memoryStore } = args;
  const projectPublicId = memoryStore.project_id!;
  await requireAllowed({
    ctx: args.ctx,
    check: {
      projectPublicId,
      action: args.action,
      ...memoryStoreTarget({
        projectPublicId,
        memoryStoreId: memoryStore.id,
        tags: memoryStore.tags,
        child: args.child,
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
