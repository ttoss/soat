import createDebug from 'debug';
import { db } from 'src/db';
import { DomainError } from 'src/errors';
import type { MemoryAssertionSource } from 'src/lib/memoryAssertions';
import { writeAssertedMemory } from 'src/lib/memoryAssertions';
import { emitMemoryEvent } from 'src/lib/memoryEvents';
import { mapMemory, memories } from 'src/lib/memoryMapper';
import { validMemoryWhere } from 'src/lib/memoryValidity';
import { versionConflict } from 'src/lib/writePrecondition';

const log = createDebug('naturali-engine:memories');

/**
 * Retracting a fact: the memory stops holding, and nothing takes its place.
 *
 * It is an invalidation with no successor, which is why it needs no marker of
 * its own. Dedup, listing and knowledge search already read only currently
 * valid memories, so a `deleted_at` beside `invalidated_at` would make every
 * one of them carry a second exclusion — and the retracted fact a
 * nearest-neighbour search still returns is exactly what a missed one looks
 * like. What a retraction adds is the ledger row that says who withdrew it,
 * and the null `superseded_by_memory_id` that tells it apart from a supersede.
 *
 * `DELETE` stays what it is: the memory and its history go. Retraction keeps
 * both and only stops the fact being answered with.
 */
export const retractMemory = async (args: {
  id: string;
  /** `null`/absent states no precondition; see {@link readWritePrecondition}. */
  expectedVersion?: number | null;
  assertion: MemoryAssertionSource;
}) => {
  log('retractMemory: id=%s', args.id);

  const entry = await db.Memory.findOne({ where: { publicId: args.id } });
  /* istanbul ignore next -- the route reads the memory through `getMemory` and
     answers `404` before reaching here. */
  if (!entry) return null;

  if (entry.invalidatedAt) {
    throw new DomainError(
      'MEMORY_ALREADY_INVALIDATED',
      `Memory '${entry.publicId}' no longer holds.`,
      { memory_id: entry.publicId }
    );
  }

  // One conditional `UPDATE` carries both halves of the precondition. It claims
  // the version the caller named, falling back to the one just read, so a stale
  // claim and a lost race are refused by the same statement. Validity is in the
  // `where` too: a supersede retires its target without touching the counter,
  // so a claim on the version alone would land a retraction on a memory a
  // concurrent write had already replaced — a row both superseded and
  // retracted.
  const currentVersion = entry.version;
  await writeAssertedMemory({
    write: async ({ transaction }) => {
      const [claimed] = await db.Memory.update(
        { invalidatedAt: new Date(), version: currentVersion + 1 },
        {
          where: {
            id: entry.id,
            version: args.expectedVersion ?? currentVersion,
            ...validMemoryWhere(),
          },
          transaction,
        }
      );
      if (claimed === 0) {
        await entry.reload({ transaction });
        throw versionConflict({
          currentVersion: entry.version,
          expectedVersion: args.expectedVersion ?? null,
          resourceLabel: 'Memory',
          resourceId: entry.publicId,
        });
      }
      return entry;
    },
    assertion: {
      memoryStoreId: entry.memoryStoreId,
      contentId: entry.contentId,
      outcome: 'retracted',
      // Nothing was compared: a retraction is a statement about one memory.
      similarity: null,
      source: args.assertion,
    },
  });

  const mapped = mapMemory(await memories.reload(entry));

  await emitMemoryEvent({
    type: 'memories.retracted',
    memoryStoreId: entry.memoryStoreId,
    memory: mapped,
  });

  return mapped;
};
