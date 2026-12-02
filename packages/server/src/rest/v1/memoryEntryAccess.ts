import type { Context } from 'src/Context';
import { db } from 'src/db';
import { DomainError, notFound } from 'src/errors';
import { getMemory } from 'src/lib/memories';
import { getMemoryStore } from 'src/lib/memoryStores';
import { projectSrn } from 'src/lib/srnNames';
import { buildResourceTagContext } from 'src/lib/tags';

import { requireAuth } from './helpers';
import { memoryPins } from './memoryPins';
import { compileReadPolicy } from './readPolicy';
import { requireAllowed, resourceRefusal } from './resourceAccess';

type LoadedMemoryStore = NonNullable<
  Awaited<ReturnType<typeof getMemoryStore>>
>;

/**
 * A memory store id no row can carry, so a listing matches nothing: a caller
 * reaching no memory of a store it may see gets an empty page.
 */
const NO_MEMORY = -1;

const loadStore = async (args: {
  memoryStorePublicId: string | undefined;
}): Promise<{ memoryStore: LoadedMemoryStore; memoryStoreRowId: number }> => {
  const id = args.memoryStorePublicId;
  if (!id) {
    throw new DomainError('VALIDATION_FAILED', 'memory_store_id is required');
  }
  const memoryStore = await getMemoryStore({ id });
  const row = await db.MemoryStore.findOne({ where: { publicId: id } });
  if (!memoryStore || !row) throw notFound({ noun: 'Memory store', id });
  return { memoryStore, memoryStoreRowId: row.id as number };
};

/**
 * Resolves the memory store a request targets (by public id) and verifies the
 * caller may perform `action` on it, with the store's own tags as the
 * condition context. Returns the store and its internal id.
 */
export const resolveMemoryStoreForAction = async (args: {
  ctx: Context;
  memoryStorePublicId: string | undefined;
  action: string;
}): Promise<{ memoryStore: LoadedMemoryStore; memoryStoreRowId: number }> => {
  const loaded = await loadStore(args);
  const { memoryStore } = loaded;
  await requireAllowed({
    ctx: args.ctx,
    check: {
      projectPublicId: memoryStore.project_id!,
      action: args.action,
      resource: projectSrn({
        projectId: memoryStore.project_id!,
        type: 'memory_store',
        id: memoryStore.id,
      }),
      context: buildResourceTagContext({
        resourceType: 'memory_store',
        tags: memoryStore.tags,
      }),
    },
    notFound: notFound({ noun: 'Memory store', id: memoryStore.id }),
  });
  return loaded;
};

/**
 * A store's listing: the compiled clause decides each memory as its by-id
 * read does. With no memory reachable, the store gate answers the refusal; a
 * caller it allows lists nothing.
 */
export const resolveMemoryListing = async (args: {
  ctx: Context;
  memoryStorePublicId: string | undefined;
  action: string;
}): Promise<{
  memoryStore: LoadedMemoryStore;
  memoryStoreRowId: number;
  policyWhere: Record<string, unknown>;
}> => {
  const { memoryStore, memoryStoreRowId } = await loadStore(args);
  requireAuth(args.ctx);
  const { where, hasAccess } = await compileReadPolicy({
    ctx: args.ctx,
    projectPublicId: memoryStore.project_id!,
    projectIds: undefined,
    action: args.action,
    resourceType: 'memory',
    parent: { id: memoryStore.id, tags: memoryStore.tags ?? null },
  });
  if (hasAccess) return { memoryStore, memoryStoreRowId, policyWhere: where };
  await resolveMemoryStoreForAction(args);
  return { memoryStore, memoryStoreRowId: NO_MEMORY, policyWhere: {} };
};

/**
 * Resolves a memory by its (globally unique) id and authorizes `action` on
 * `srn:project/<pid>/memory_store/<sid>/memory/<id>`: a grant or `Deny` on
 * its store reaches it.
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
  // The store and the memory each decide with their own tags.
  const resource = projectSrn({
    projectId: projectPublicId,
    parent: { type: 'memory_store', id: memoryStore.id },
    type: 'memory',
    id: entry.id,
  });
  const allowed = await ctx.authUser.isAllowed({
    projectPublicId,
    action,
    resource,
    tagBags: [memoryStore.tags ?? {}, entry.tags ?? {}],
  });
  if (!allowed) {
    throw await resourceRefusal({
      ctx,
      projectPublicId,
      notFound: notFound({ noun: 'Memory', id: entryId }),
      action,
      resource,
    });
  }
  return entry;
};
