import { generatePublicId, PUBLIC_ID_PREFIXES } from '@soat/postgresdb';
import { Op } from '@ttoss/postgresdb';
import createDebug from 'debug';

import { db } from '../db';
import type { ChunkStrategy } from './chunking';
import {
  chunkDocumentText,
  createDocumentTextFile,
  prepareDocumentChunkChanges,
  readDocumentText,
  readFileContent,
} from './documentContent';
import { type DocumentFiling, resolveDocumentFiling } from './documentFiling';
import {
  emitDocumentLifecycleEvent,
  fetchDocumentByIdWithContext,
  fetchDocumentWithContext,
} from './documentLoaders';
import { mapDocument } from './documentMapper';
import { tagsAfterUpdate, writeDocumentUpdate } from './documentUpdateWrite';
import {
  buildDocumentConfigSnapshot,
  buildWithdrawnConfigSnapshot,
  documentVersionStore,
} from './documentVersionSnapshot';
import { assertDocumentUpdatable } from './documentWriteGuard';
import {
  askEmbeddingWrite,
  type EmbeddingWriteAsk,
} from './embeddingAdmission';
import { assertCallerPath, pathPrefixPattern } from './filePaths';
import { getStorageProvider } from './fileStorage';
import { recoverStaleDocument } from './ingestionCallback';
import { assertCreatedDocumentMetadataValid } from './metadataSchemas';
import { emptyPage, paginatedList } from './pagination';
import type { PathWrite } from './pathWriteAccess';
import { registerResourceFieldMap } from './policyCompiler';
import { hasPolicyConstraints, referencesAssociation } from './policyWhere';
import type { RequestPrincipal } from './principals';
import { type ProjectScope, projectScopeWhere } from './projectScope';
import { toResourceRef } from './resourceVersions';
import {
  applyFilterWhere,
  compileStructuredWhere,
  type StructuredFilter,
} from './structuredFilter';
import { liveDocumentWhere, nonSystemPathWhere } from './systemPathScope';
import { applyTagFilter, hasSystemTagFilter, mergeTags } from './tags';
import type { VersionedWrite } from './writePrecondition';

export {
  enqueueDocumentIngestion,
  reingestDocument,
} from './documentIngestion';
export { completeIngestionCallback } from './ingestionCallback';
export type {
  DocumentQueryConfig,
  QueryDocumentResult,
} from './knowledgeDocuments';

const log = createDebug('soat:documents');

registerResourceFieldMap({
  resourceType: 'document',
  publicIdColumn: { column: 'publicId' },
  pathColumn: { column: 'path', alias: 'file' },
  tagsColumn: { column: 'tags' },
});

/**
 * The listing roots at `Document`, so a raw comparison on the bag names that
 * alias. Sequelize qualifies the containment halves itself; only the ordering
 * fragments spell the column.
 */
const DOCUMENT_METADATA_COLUMN = '"Document"."metadata"';

/**
 * The rows a caller may see, as Sequelize options: the compiled policy, the
 * live-document and reserved-path exclusions, and the caller's own filters.
 * Shared with the export so a listing and a file of the same project never
 * disagree about which documents exist.
 */
export const buildDocumentQueryOptions = (args: {
  projectIds?: number[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  policyWhere?: Record<string, any>;
  pathPrefix?: string;
  /** Row ids of the neighbours a `?related_to=` filter resolved to. */
  relatedRowIds?: number[];
  tags?: Record<string, string>;
  metadataWhere: unknown[];
  includeWithdrawn?: boolean;
}) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const topLevelWhere: Record<string, any> = hasPolicyConstraints(
    args.policyWhere
  )
    ? { ...args.policyWhere }
    : {};
  if (!args.includeWithdrawn) Object.assign(topLevelWhere, liveDocumentWhere());
  if (args.relatedRowIds !== undefined) topLevelWhere.id = args.relatedRowIds;
  applyTagFilter({ where: topLevelWhere, tags: args.tags });
  applyFilterWhere({ where: topLevelWhere, fragments: args.metadataWhere });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const file: Record<string, any> = {};
  Object.assign(file, projectScopeWhere({ projectIds: args.projectIds }));
  if (args.pathPrefix !== undefined) {
    file.path = { [Op.like]: pathPrefixPattern(args.pathPrefix) };
  } else if (!hasSystemTagFilter(args.tags)) {
    Object.assign(file, nonSystemPathWhere());
  }
  const fileWhere = Reflect.ownKeys(file).length > 0 ? file : undefined;
  return {
    topLevelWhere,
    fileWhere,
    subQuery: referencesAssociation(args.policyWhere) ? false : undefined,
  };
};

export const listDocuments = async (args: {
  projectIds?: number[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  policyWhere?: Record<string, any>;
  /** Only documents filed under this directory (see `pathPrefixPattern`). */
  pathPrefix?: string;
  /** Only the documents these row ids name; an empty list narrows to nothing. */
  relatedRowIds?: number[];
  tags?: Record<string, string>;
  /** Structured question about the bag; see {@link compileStructuredWhere}. */
  metadata?: StructuredFilter;
  /** Withdrawn documents are left out unless the request asks for them. */
  includeWithdrawn?: boolean;
  limit?: number;
  cursor?: string;
}) => {
  if (args.projectIds !== undefined && args.projectIds.length === 0) {
    return emptyPage(args);
  }

  const metadataWhere = compileStructuredWhere({
    filter: args.metadata,
    attribute: 'metadata',
    column: DOCUMENT_METADATA_COLUMN,
  });

  const { topLevelWhere, fileWhere, subQuery } = buildDocumentQueryOptions({
    projectIds: args.projectIds,
    policyWhere: args.policyWhere,
    pathPrefix: args.pathPrefix,
    relatedRowIds: args.relatedRowIds,
    tags: args.tags,
    metadataWhere,
    includeWithdrawn: args.includeWithdrawn,
  });

  return paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: {
      projectIds: args.projectIds,
      pathPrefix: args.pathPrefix,
      relatedRowIds: args.relatedRowIds,
      tags: args.tags,
      metadata: args.metadata,
      includeWithdrawn: args.includeWithdrawn,
    },
    where:
      Reflect.ownKeys(topLevelWhere).length > 0 ? topLevelWhere : undefined,
    order: [['createdAt', 'ASC']],
    query: ({ where, limit, order }) => {
      return db.Document.findAll({
        where,
        include: [
          {
            model: db.File,
            as: 'file',
            where: fileWhere,
            include: [{ model: db.Project, as: 'project' }],
          },
        ],
        subQuery,
        order,
        limit,
      });
    },
    map: mapDocument,
  });
};

export const getDocumentSourceContent = async (args: {
  id: string;
}): Promise<string | null> => {
  const doc = await fetchDocumentWithContext(args.id);
  if (!doc) return null;
  return readFileContent(doc.file);
};

export const getDocument = async (args: {
  id: string;
  projectIds?: ProjectScope;
}) => {
  const doc = await fetchDocumentWithContext(args.id, args.projectIds);

  if (!doc) return null;

  await recoverStaleDocument(doc);

  return { ...mapDocument(doc), content: await readDocumentText(doc) };
};

/** The ask of a document write that embeds its chunks; `null` when it does not. */
const askDocumentEmbedding = (args: {
  projectId: number;
  embed?: boolean;
  embedAs: RequestPrincipal | null;
}): Promise<EmbeddingWriteAsk | null> => {
  if (args.embed === false) return Promise.resolve(null);
  return askEmbeddingWrite({
    projectId: args.projectId,
    principal: args.embedAs,
    work: 'The document write',
  });
};

export const createDocument = async (
  args: {
    projectId: number;
    content: string;
    path?: string;
    filename?: string;
    title?: string;
    metadata?: Record<string, unknown>;
    tags?: Record<string, string>;
    chunkStrategy?: ChunkStrategy;
    chunkSize?: number;
    chunkOverlap?: number;
    /** Files the document under the reserved root. See {@link DocumentFiling}. */
    system?: DocumentFiling;
    /** Off stores the chunks without vectors. See `persistChunks`. */
    embed?: boolean;
    /** Who the write's embedding acts as, asked about before anything is written. */
    embedAs: RequestPrincipal | null;
    /** Refuses a filing outside the caller's pins, before anything is written. */
    assertFiling?: (values: { path: string | null }) => void;
  } & VersionedWrite
) => {
  log('createDocument: projectId=%d', args.projectId);

  // Minted here rather than by the model hook: the reserved-root key contains
  // it, and the backing File row is written first.
  const publicId = generatePublicId(PUBLIC_ID_PREFIXES.document);
  const filing = resolveDocumentFiling({
    system: args.system,
    path: args.path,
    filename: args.filename,
    publicId,
  });
  args.assertFiling?.({ path: filing.normalizedPath });

  await assertCreatedDocumentMetadataValid({
    projectId: args.projectId,
    path: filing.normalizedPath,
    metadata: args.metadata ?? null,
  });

  const ask = await askDocumentEmbedding(args);

  const file = await createDocumentTextFile({
    projectId: args.projectId,
    content: args.content,
    normalizedPath: filing.normalizedPath,
    filename: filing.filename,
  });

  const doc = await db.Document.create({
    publicId,
    fileId: file.id,
    title: args.title ?? null,
    metadata: args.metadata ? args.metadata : null,
    tags: args.tags ?? null,
    chunkStrategy: args.chunkStrategy ?? null,
    chunkSize: args.chunkSize ?? null,
    chunkOverlap: args.chunkOverlap ?? null,
  });

  await chunkDocumentText({
    documentId: doc.id as number,
    projectId: args.projectId,
    content: args.content,
    chunkStrategy: args.chunkStrategy,
    chunkSize: args.chunkSize,
    chunkOverlap: args.chunkOverlap,
    ask,
  });

  const created = await fetchDocumentByIdWithContext(doc.id as number);
  const mapped = mapDocument(created!);

  // Version 1 is the state the document was created in, archived so a later
  // restore has something to go back to and a withdrawal has content to
  // restore from.
  await documentVersionStore.writeVersion({
    resourceDbId: doc.id as number,
    version: 1,
    config: buildDocumentConfigSnapshot({
      document: mapped,
      content: args.content,
    }),
    label: args.versionLabel,
    createdBy: args.createdBy,
  });

  emitDocumentLifecycleEvent({
    type: 'documents.created',
    doc: created!,
    data: mapped,
  });

  return mapped;
};

export const deleteDocument = async (args: { id: string }) => {
  const doc = await fetchDocumentWithContext(args.id);

  if (!doc) return null;

  const file = doc.file;
  if (file?.storagePath) {
    const provider = getStorageProvider({ storageType: file.storageType });
    await provider.delete({ storagePath: file.storagePath });
  }

  // Mapped before the delete: the event carries the document as it stood.
  const record = mapDocument(doc);
  // Archives are owned by their document, so they go first and no orphan row
  // is left behind. `DELETE` is the permanent act; withdrawal is the one that
  // keeps the history.
  await documentVersionStore.deleteVersions({ resourceDbId: doc.id as number });
  await doc.destroy();
  if (doc.file) {
    await doc.file.destroy();
  }

  emitDocumentLifecycleEvent({
    type: 'documents.deleted',
    doc,
    data: record,
  });

  return true;
};

export const updateDocument = async (
  args: {
    id: string;
    content?: string;
    /** `null` clears the field; absent leaves it as it is. */
    title?: string | null;
    path?: string | null;
    /** Who moves the document when `path` is stated. */
    pathWrite: PathWrite;
    metadata?: Record<string, unknown> | null;
    tags?: Record<string, string> | null;
    /** A restore's archived bag; see `tagsAfterUpdate`. */
    archivedTags?: Record<string, string> | null;
    chunkStrategy?: ChunkStrategy;
    chunkSize?: number;
    chunkOverlap?: number;
    /** Brings a withdrawn document back: the tombstone is the state replaced. */
    revivesWithdrawn?: boolean;
    /** Who a re-chunk's embedding acts as. */
    embedAs: RequestPrincipal | null;
  } & VersionedWrite
) => {
  const doc = await fetchDocumentWithContext(args.id);

  if (!doc) return null;

  await assertDocumentUpdatable({
    doc,
    path: args.path,
    pathWrite: args.pathWrite,
    metadata: args.metadata,
    expectedVersion: args.expectedVersion,
  });

  const currentContent = await readFileContent(doc.file);
  // Compared against the tombstone, not the content it hid: restoring the
  // version just before a withdrawal changes no content yet is a new state.
  const before = args.revivesWithdrawn
    ? buildWithdrawnConfigSnapshot()
    : buildDocumentConfigSnapshot({
        document: mapDocument(doc),
        content: currentContent,
      });
  const writeArgs = {
    ...args,
    tags: tagsAfterUpdate({ doc, update: args, currentContent }),
  };

  // Embedding calls out, so it runs before the transaction; every write runs
  // inside it, after the version is locked (`commitConfigChange`).
  const chunkChange = await prepareDocumentChunkChanges({
    doc,
    content: args.content,
    chunkStrategy: args.chunkStrategy,
    chunkSize: args.chunkSize,
    chunkOverlap: args.chunkOverlap,
    embedAs: args.embedAs,
  });

  let refreshed = doc;
  await documentVersionStore.commitConfigChange({
    resource: toResourceRef(doc),
    expectedVersion: args.expectedVersion,
    before,
    label: args.versionLabel,
    createdBy: args.createdBy,
    applyWrite: async ({ transaction }) => {
      await writeDocumentUpdate({
        doc,
        args: writeArgs,
        chunkChange,
        transaction,
      });

      refreshed = (await fetchDocumentByIdWithContext(
        doc.id as number,
        transaction
      ))!;

      return {
        row: refreshed,
        after: buildDocumentConfigSnapshot({
          document: mapDocument(refreshed),
          content: await readFileContent(refreshed.file),
        }),
      };
    },
  });

  // Mapped after the commit so the response carries the bumped version.
  const mapped = mapDocument(refreshed);

  emitDocumentLifecycleEvent({
    type: 'documents.updated',
    doc: refreshed,
    data: mapped,
  });

  return mapped;
};

export const getDocumentTags = async (args: { id: string }) => {
  const doc = await db.Document.findOne({ where: { publicId: args.id } });
  if (!doc) return null;
  return doc.tags ?? {};
};

export const updateDocumentTags = async (args: {
  id: string;
  tags: Record<string, string>;
  merge?: boolean;
}) => {
  const doc = await fetchDocumentWithContext(args.id);

  if (!doc) return null;

  // A document the runtime filed is its record of a turn, not a caller's bag
  // to relabel — and a replaceable tag would not be a marker at all.
  assertCallerPath(doc.file?.path);

  const newTags = mergeTags({
    current: doc.tags,
    incoming: args.tags,
    merge: args.merge,
  });

  await doc.update({ tags: newTags });

  const refreshed = await fetchDocumentByIdWithContext(doc.id as number);
  const tagsMapped = mapDocument(refreshed!);

  emitDocumentLifecycleEvent({
    type: 'documents.updated',
    doc: refreshed!,
    data: tagsMapped,
  });

  // The tag routes' contract is the tag map itself, not the document.
  return newTags;
};

export { getDocumentStatus } from './documentStatus';
