import type { MemorySource } from '@naturali/engine-postgresdb';
import { db } from 'src/db';

import { notFound } from '../../errors';
import { lookupMemoryStoreInternalId } from '../formationLookups';
import {
  assertMemoryWriteQuotas,
  createMemory,
  deleteMemory,
  getMemory,
  updateMemory,
} from '../memories';
import {
  toNullableStringRecord,
  toOptionalString,
} from '../resource-inputs/normalizers';
import { assertNoSystemTagKeys } from '../tags';
import { defineFormationModule } from './defineFormationModule';
import { isObjectRecord } from './formationSpecLoader';

export const memoriesFormationModule = defineFormationModule({
  resourceType: 'memory',
  authorization: {
    srnResourceType: 'memory',
    parent: {
      type: 'memory_store',
      declared: (properties) => {
        return toOptionalString(properties.memory_store_id);
      },
      stored: async (id) => {
        return (await getMemory({ id }))?.memory_store_id ?? null;
      },
    },
    create: 'memories:CreateMemory',
    update: 'memories:UpdateMemory',
    delete: 'memories:DeleteMemory',
  },
  propertiesLabel: 'Memory',

  create: async ({ properties, projectId, actor }) => {
    const memoryStoreId = await lookupMemoryStoreInternalId({
      publicId: properties.memory_store_id as string,
      projectId,
    });

    const content = properties.content as string;
    await assertMemoryWriteQuotas({ memoryStoreId, content });

    return createMemory({
      memoryStoreId,
      content,
      sourceType: toOptionalString(properties.source_type) as
        MemorySource | undefined,
      sourceId: toOptionalString(properties.source_id) ?? null,
      tags:
        assertNoSystemTagKeys(toNullableStringRecord(properties.tags)) ?? null,
      metadata: isObjectRecord(properties.metadata)
        ? properties.metadata
        : null,
      // The apply is the asserter here, under the credential that ran it: a
      // formation write has no generation and no agent behind it.
      assertion: { mechanism: 'formation', ...actor.author },
      embedAs: actor.author,
    });
  },

  update: async ({ properties, physicalResourceId, actor }) => {
    const entry = await db.Memory.findOne({
      where: { publicId: physicalResourceId },
    });

    if (!entry) {
      throw notFound({ noun: 'Memory', id: physicalResourceId });
    }

    const content = toOptionalString(properties.content);
    if (content !== undefined) {
      const memoryStoreId = entry.memoryStoreId as number;
      await assertMemoryWriteQuotas({ memoryStoreId, content });
    }

    // Through the lib rather than the row: a content change re-points the
    // memory at the store's shared row for the new text, which this module
    // must not reimplement.
    await updateMemory({
      id: physicalResourceId,
      content,
      tags:
        properties.tags === undefined
          ? undefined
          : (assertNoSystemTagKeys(toNullableStringRecord(properties.tags)) ??
            null),
      metadata:
        properties.metadata === undefined
          ? undefined
          : isObjectRecord(properties.metadata)
            ? properties.metadata
            : null,
      embedAs: actor.author,
    });
  },

  remove: ({ physicalResourceId }) => {
    return deleteMemory({ id: physicalResourceId });
  },

  fetch: ({ physicalResourceId }) => {
    return getMemory({ id: physicalResourceId });
  },
});
