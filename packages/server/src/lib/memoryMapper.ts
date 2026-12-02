import type { DB } from 'src/db';
import { db } from 'src/db';
import { makeResourceAccessor } from 'src/lib/resourceAccessor';

import { rowSrn } from './srnNames';

export type MemoryRow = InstanceType<(typeof db)['Memory']> & {
  memoryStore?: InstanceType<(typeof db)['MemoryStore']> & {
    project?: InstanceType<(typeof db)['Project']>;
  };
  content?: InstanceType<(typeof db)['MemoryContent']>;
  supersededByMemory?: InstanceType<(typeof db)['Memory']> | null;
  actor?: InstanceType<(typeof db)['Actor']> | null;
};

/**
 * Every read path that feeds `mapMemory` must use these includes: the
 * mapper reports the text, the store and the supersede link from the loaded
 * associations, so a query that omits one would silently return `null` for a
 * link that exists — or, for `content`, fail outright.
 */
export type MemoryInclude = {
  model: DB['MemoryStore'] | DB['MemoryContent'] | DB['Memory'] | DB['Actor'];
  as: string;
  include?: { model: DB['Project']; as: 'project' }[];
};

export const memoryIncludes = (): MemoryInclude[] => {
  return [
    {
      model: db.MemoryStore,
      as: 'memoryStore',
      include: [{ model: db.Project, as: 'project' }],
    },
    { model: db.MemoryContent, as: 'content' },
    { model: db.Memory, as: 'supersededByMemory' },
    { model: db.Actor, as: 'actor' },
  ];
};

export const memories = makeResourceAccessor<MemoryRow>({
  model: () => {
    return db.Memory;
  },
  includes: memoryIncludes,
  label: 'Memory',
});

const linkedPublicId = (
  linked?: { publicId: string } | null
): string | null => {
  return linked?.publicId ?? null;
};

export const mapMemory = (instance: MemoryRow) => {
  return {
    id: instance.publicId,
    srn: rowSrn({
      type: 'memory',
      row: instance,
      parent: { type: 'memory_store', row: instance.memoryStore },
    }),
    memory_store_id: instance.memoryStore?.publicId,
    actor_id: linkedPublicId(instance.actor),
    // The shared row's text. A memory holds no copy of its own, so an include
    // that skipped `content` would throw here rather than report a wrong value.
    content: instance.content!.content,
    source_type: instance.sourceType,
    source_id: instance.sourceId ?? null,
    tags: instance.tags ?? undefined,
    metadata: instance.metadata ?? undefined,
    invalidated_at: instance.invalidatedAt ?? null,
    superseded_by_memory_id: linkedPublicId(instance.supersededByMemory),
    version: instance.version,
    created_at: instance.createdAt,
    updated_at: instance.updatedAt,
  };
};

export type MappedMemory = ReturnType<typeof mapMemory>;
