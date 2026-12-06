import { hasPolicyConstraints } from '@ttoss/iam-postgresdb';
import createDebug from 'debug';
import { db } from 'src/db';
import { ownerActorWhere } from 'src/lib/actorOwnership';
import { mapMemory, memoryIncludes } from 'src/lib/memoryMapper';
import { validMemoryWhere } from 'src/lib/memoryValidity';
import {
  EXPORT_ORDER,
  streamNdjson,
  whereAfterCursor,
} from 'src/lib/ndjsonExport';
import { applyTagFilter } from 'src/lib/tags';

const log = createDebug('naturali-engine:memories');

/**
 * Streams one store's memories as NDJSON, in the read shape the listing
 * returns.
 *
 * Invalidated memories are excluded unless asked for, as they are on a
 * listing: a retracted or superseded fact is not what the store currently
 * holds, and an export that carried it silently would put it back into
 * whatever reads the file.
 */
export const streamMemoriesNdjson = async (args: {
  memoryStoreId: number;
  /** Only this actor's memories; every owner's when absent. */
  actorId?: string;
  includeInvalidated?: boolean;
  tags?: Record<string, string>;
  policyWhere?: Record<string, unknown>;
}): Promise<AsyncGenerator<string>> => {
  log(
    'streamMemoriesNdjson: memoryStoreId=%d includeInvalidated=%o',
    args.memoryStoreId,
    args.includeInvalidated
  );

  const where: Record<string, unknown> = {
    memoryStoreId: args.memoryStoreId,
    ...(await ownerActorWhere({ actorId: args.actorId })),
    ...(args.includeInvalidated ? {} : validMemoryWhere()),
  };
  applyTagFilter({ where, tags: args.tags });
  if (hasPolicyConstraints(args.policyWhere)) {
    Object.assign(where, args.policyWhere);
  }

  return streamNdjson({
    findBatch: ({ after, limit }) => {
      return db.Memory.findAll({
        where: whereAfterCursor({ where, after }),
        include: memoryIncludes(),
        order: EXPORT_ORDER,
        limit,
      });
    },
    map: mapMemory,
  });
};
