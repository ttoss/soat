import path from 'node:path';

import { hasPolicyConstraints } from '@ttoss/iam-postgresdb';
import { Op } from '@ttoss/postgresdb';

import { db } from '../db';
import { DomainError } from '../errors';
import { releaseContentBoundTagsOfMovedFile } from './contentBoundTags';
import { resolveProjectPublicId } from './eventBus';
import { resolveContentType } from './fileContentType';
import { emitFileEvent, mapFile } from './fileEvents';
import {
  type FileLifetime,
  NO_LIFETIME,
  readStoredFileLifetimeUpdate,
} from './fileLifetime';
import { rethrowAsPathConflict } from './filePathConflict';
import {
  assertCallerPath,
  buildPath,
  filenameFromPath,
  normalizeCallerPath,
  normalizePath,
  pathPrefixPattern,
  prefixFromPath,
  rebuildKey,
  type SystemPath,
} from './filePaths';
import { freeExpiredPath, removeFile } from './fileRemoval';
import { getActiveStorageProvider, getStorageProvider } from './fileStorage';
import { categoryFromPath, persistFileBytes } from './fileStorageLayout';
import { emptyPage, paginatedList } from './pagination';
import { assertPathWriteAllowed, type PathWrite } from './pathWriteAccess';
import {
  type CompiledPolicy,
  compilePolicy,
  registerResourceFieldMap,
} from './policyCompiler';
import { projectScopeWhere } from './projectScope';
import { assertStorageQuota } from './quotaStorage';
import { bufferBody, type StorageBody } from './storageBody';
import { nonSystemPathWhere } from './systemPathScope';
import { applyTagFilter, mergeTags } from './tags';

export type { CompiledPolicy };
// Re-export the path helpers so existing importers (`from './files'`) keep
// working; the definitions live in ./filePaths.
export { buildPath, filenameFromPath, normalizePath, prefixFromPath };

registerResourceFieldMap({
  resourceType: 'file',
  publicIdColumn: { column: 'publicId' },
  pathColumn: { column: 'path' },
  tagsColumn: { column: 'tags' },
});

export const listFiles = async (args: {
  projectIds?: number[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  policyWhere?: Record<string, any>;
  /** Only files under this directory (see `pathPrefixPattern`). */
  pathPrefix?: string;
  tags?: Record<string, string>;
  limit?: number;
  cursor?: string;
}) => {
  if (args.projectIds !== undefined && args.projectIds.length === 0) {
    return emptyPage(args);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const where: Record<string, any> = {};

  Object.assign(where, projectScopeWhere({ projectIds: args.projectIds }));
  applyTagFilter({ where, tags: args.tags });

  if (args.pathPrefix !== undefined) {
    where.path = { [Op.like]: pathPrefixPattern(args.pathPrefix) };
  } else {
    Object.assign(where, nonSystemPathWhere());
  }

  if (hasPolicyConstraints(args.policyWhere)) {
    Object.assign(where, args.policyWhere);
  }

  return paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: {
      projectIds: args.projectIds,
      pathPrefix: args.pathPrefix,
      tags: args.tags,
    },
    where: hasPolicyConstraints(where) ? where : undefined,
    order: [['createdAt', 'ASC']],
    query: ({ where: pageWhere, limit, order }) => {
      return db.File.findAll({
        where: pageWhere,
        order,
        limit,
        include: [
          { model: db.Project, as: 'project', attributes: ['publicId'] },
        ],
      });
    },
    map: (file) => {
      return mapFile({ file, projectId: file.project?.publicId });
    },
  });
};

export { compilePolicy };

export const getFile = async (args: { id: string }) => {
  const file = await db.File.findOne({
    where: { publicId: args.id },
    include: [{ model: db.Project, as: 'project' }],
  });

  if (!file) {
    return null;
  }

  return mapFile({ file, projectId: file.project?.publicId });
};

/**
 * Derives the storage category from a normalized path.
 * The category is the first path segment (e.g., `/traces/foo.json` → `traces`).
 * Falls back to `files` when the path has no sub-directory.
 */
export const uploadFile = async (args: {
  projectId: number;
  projectPublicId?: string;
  body: StorageBody;
  /** Directory prefix (defaults to `/`). The key is `prefix` + `/` + filename. */
  prefix?: string;
  /** The original filename (download name) and the key's leaf segment. */
  filename?: string;
  /** Internal: a pre-built full path (key), used by the upload-token flow.
   * Takes precedence over prefix/filename. */
  path?: string;
  contentType?: string;
  metadata?: Record<string, unknown>;
  lifetime?: FileLifetime;
}) => {
  await assertStorageQuota({
    projectId: args.projectId,
    addedBytes: args.body.size,
  });

  const provider = getActiveStorageProvider();

  const normalizedPath = assertCallerPath(
    args.path !== undefined
      ? normalizeCallerPath(args.path)
      : buildPath({ prefix: args.prefix, filename: args.filename })
  );

  const filename = args.filename ?? filenameFromPath(normalizedPath);

  const projectPublicId =
    args.projectPublicId ??
    (await resolveProjectPublicId({ projectId: args.projectId }));

  const category = categoryFromPath(normalizedPath);

  await freeExpiredPath({ projectId: args.projectId, path: normalizedPath });
  const { body, contentType } = await resolveContentType({
    body: args.body,
    contentType: args.contentType,
  });
  // Create DB record first to get publicId for the storage location.
  let file;
  try {
    file = await db.File.create({
      projectId: args.projectId,
      path: normalizedPath,
      filename,
      contentType,
      size: body.size,
      storageType: provider.storageType,
      storagePath: '', // filled in below after we know the publicId
      metadata: args.metadata,
      ...(args.lifetime ?? NO_LIFETIME),
    });
  } catch (error) {
    throw rethrowAsPathConflict(error);
  }

  await persistFileBytes({
    provider,
    file,
    row: 'new',
    projectPublicId,
    category,
    body,
    contentType,
  });

  const mapped = mapFile({ file, projectId: projectPublicId });

  void emitFileEvent({ type: 'files.created', file, projectPublicId });

  return mapped;
};

/**
 * Upserts a file by path: if a file with the given (projectId, path) already
 * exists, overwrites the disk content and updates the DB record; otherwise
 * creates a new File record and writes the file to disk.
 *
 * This is an internal helper used by trace persistence.
 */
/**
 * Writes (or rewrites) the object at a reserved-root location. `path` is a
 * {@link SystemPath} because every caller of this is a module writing on the
 * caller's behalf: a hand-spelled string does not typecheck, which is what
 * keeps the reserved root the only place such a write can land.
 */
export const upsertFileByPath = async (args: {
  projectId: number;
  projectPublicId: string;
  path: SystemPath;
  fileBuffer: Buffer;
  contentType: string;
  filename?: string;
}) => {
  const normalizedPath = normalizePath(args.path);
  const category = categoryFromPath(normalizedPath);

  const existing = await db.File.findOne({
    where: { projectId: args.projectId, path: normalizedPath },
  });

  if (existing) {
    // Overwrite in place, on whichever backend already stores this file.
    await persistFileBytes({
      provider: getStorageProvider({ storageType: existing.storageType }),
      file: existing,
      row: 'existing',
      projectPublicId: args.projectPublicId,
      category,
      body: bufferBody({ buffer: args.fileBuffer }),
      contentType: args.contentType,
    });
    return mapFile({ file: existing, projectId: args.projectPublicId });
  }

  // Create new record on the active backend.
  const provider = getActiveStorageProvider();
  const filename = args.filename ?? path.basename(normalizedPath);
  const file = await db.File.create({
    projectId: args.projectId,
    path: normalizedPath,
    filename,
    contentType: args.contentType,
    size: args.fileBuffer.length,
    storageType: provider.storageType,
    storagePath: '',
  });

  await persistFileBytes({
    provider,
    file,
    row: 'new',
    projectPublicId: args.projectPublicId,
    category,
    body: bufferBody({ buffer: args.fileBuffer }),
    contentType: args.contentType,
  });

  return mapFile({ file, projectId: args.projectPublicId });
};

export const downloadFile = async (args: { id: string }) => {
  const file = await db.File.findOne({ where: { publicId: args.id } });

  if (!file) {
    return null;
  }

  const provider = getStorageProvider({ storageType: file.storageType });
  const object = await provider.read({ storagePath: file.storagePath });

  if (!object) {
    return null;
  }

  return {
    stream: object.stream,
    filename: file.filename ?? filenameFromPath(file.path),
    contentType: file.contentType,
    size: file.size ?? object.size,
  };
};

export const updateFileMetadata = async (args: {
  id: string;
  /** Replaces the stored bag; `null` clears it, `undefined` leaves it. */
  metadata?: Record<string, unknown> | null;
  /** New directory prefix — moves the file (the key's directory changes). */
  prefix?: string;
  /** New filename — renames the key's leaf and the download name. */
  filename?: string;
  /** Who moves the file when `prefix` or `filename` is stated. */
  pathWrite: PathWrite;
  /** Raw `expires_at` / `delete_after`; `undefined` leaves each. */
  expiresAt?: unknown;
  deleteAfter?: unknown;
}) => {
  const file = await db.File.findOne({
    where: { publicId: args.id },
    include: [{ model: db.Project, as: 'project', attributes: ['publicId'] }],
  });

  if (!file) {
    return null;
  }

  assertCallerPath(file.path);

  const moves = args.prefix !== undefined || args.filename !== undefined;
  if (moves) {
    await assertPathWriteAllowed({
      pathWrite: args.pathWrite,
      projectPublicId: file.project!.publicId,
      resourceType: 'file',
      key: () => {
        return rebuildKey({
          currentPath: file.path,
          currentFilename: file.filename,
          prefix: args.prefix,
          filename: args.filename,
        }).path;
      },
      tags: { resource: file.tags },
    });
  }

  const updates: Record<string, unknown> = {
    ...(await readStoredFileLifetimeUpdate({ file, ...args })),
  };
  if (args.metadata !== undefined) {
    updates.metadata = args.metadata;
  }
  // `path` is the full key, rebuilt from prefix + filename. Changing either
  // recomputes it (and moves/renames the file accordingly).
  if (moves) {
    const rebuilt = rebuildKey({
      currentPath: file.path,
      currentFilename: file.filename,
      prefix: args.prefix,
      filename: args.filename,
    });
    updates.path = assertCallerPath(rebuilt.path);
    updates.filename = rebuilt.filename;
  }

  const movedFrom = file.path;
  try {
    await file.update(updates);
  } catch (error) {
    throw rethrowAsPathConflict(error);
  }
  if (file.path !== movedFrom) {
    await releaseContentBoundTagsOfMovedFile({ fileId: file.id as number });
  }
  const mapped = mapFile({ file, projectId: file.project?.publicId });

  void emitFileEvent({
    type: 'files.updated',
    file,
    previousPath: movedFrom,
  });

  return mapped;
};

export const createFile = async (args: {
  projectId: number;
  prefix?: string;
  filename?: string;
  contentType?: string;
  size?: number;
  metadata?: Record<string, unknown>;
  lifetime?: FileLifetime;
}) => {
  // Metadata-only, but the declared `size` is what the storage meter sums for
  // this row, so the cap has to see it like any other byte.
  await assertStorageQuota({
    projectId: args.projectId,
    addedBytes: args.size ?? 0,
  });

  // A metadata-only record carries the active backend's storageType with an
  // empty storagePath, filled in when bytes are uploaded.
  const normalizedPath = assertCallerPath(
    buildPath({ prefix: args.prefix, filename: args.filename })
  );
  const provider = getActiveStorageProvider();
  await freeExpiredPath({ projectId: args.projectId, path: normalizedPath });
  let file;
  try {
    file = await db.File.create({
      projectId: args.projectId,
      path: normalizedPath,
      filename: args.filename ?? filenameFromPath(normalizedPath),
      contentType: args.contentType,
      size: args.size,
      metadata: args.metadata,
      ...(args.lifetime ?? NO_LIFETIME),
      storageType: provider.storageType,
      storagePath: '',
    });
  } catch (error) {
    throw rethrowAsPathConflict(error);
  }
  const project = await db.Project.findOne({
    where: { id: args.projectId },
    attributes: ['publicId'],
  });
  const mapped = mapFile({ file, projectId: project?.publicId });

  void emitFileEvent({ type: 'files.created', file });

  return mapped;
};

export const deleteFile = async (args: { id: string }) => {
  const file = await db.File.findOne({ where: { publicId: args.id } });

  if (!file) {
    return null;
  }

  const [traceCount, documentCount] = await Promise.all([
    db.Trace.count({ where: { fileId: file.id } }),
    db.Document.count({ where: { fileId: file.id } }),
  ]);

  if (traceCount > 0 || documentCount > 0) {
    throw new DomainError(
      'FILE_HAS_DEPENDENTS',
      `File '${file.publicId}' is referenced and cannot be deleted.`
    );
  }

  await removeFile({ file });

  return true;
};

export const getFileTags = async (args: { id: string }) => {
  const file = await db.File.findOne({ where: { publicId: args.id } });

  if (!file) {
    return null;
  }

  return file.tags ?? {};
};

export const updateFileTags = async (args: {
  id: string;
  tags: Record<string, string>;
  merge?: boolean;
}) => {
  const file = await db.File.findOne({ where: { publicId: args.id } });

  if (!file) {
    return null;
  }

  assertCallerPath(file.path);

  const newTags = mergeTags({
    current: file.tags,
    incoming: args.tags,
    merge: args.merge,
  });
  await file.update({ tags: newTags });

  void emitFileEvent({ type: 'files.updated', file });

  // The tag routes' contract is the tag map itself, not the file resource.
  return newTags;
};
