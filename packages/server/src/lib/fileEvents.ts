import type { db } from '../db';
import { type NaturaliEngineEventTypeFor } from './eventBus';
import { filenameFromPath, prefixFromPath } from './filePaths';
import { emitLoadedRecordEvent } from './recordEvents';
import { projectResourceSrn } from './srnNames';

export const mapFile = (args: {
  file: InstanceType<(typeof db)['File']>;
  projectId: string | undefined;
}) => {
  const { file, projectId } = args;
  return {
    id: file.publicId,
    srn: projectResourceSrn({ type: 'file', id: file.publicId, projectId }),
    project_id: projectId,
    // `path` is the full key (read-only): `prefix` + `/` + `filename`.
    // `prefix` is its directory, `filename` its leaf / download name.
    // storageType / storagePath are system-managed internals, not exposed.
    prefix: prefixFromPath(file.path),
    filename: file.filename ?? filenameFromPath(file.path),
    path: file.path ?? undefined,
    content_type: file.contentType,
    size: file.size,
    metadata: file.metadata ?? undefined,
    tags: file.tags ?? undefined,
    expires_at: file.expiresAt ?? null,
    delete_after: file.deleteAfter ?? null,
    consumed_by_generation_id: file.consumedByGenerationId ?? null,
    created_at: file.createdAt,
    updated_at: file.updatedAt,
  };
};

/**
 * Emits a file event whose `data` is the file as `GET` answers it. Mapped from
 * the instance in hand, so a deleted file is announced as it stood.
 */
export const emitFileEvent = (args: {
  type: NaturaliEngineEventTypeFor<'file'>;
  file: InstanceType<(typeof db)['File']>;
  projectPublicId?: string;
  /** The path the file left, on a move. */
  previousPath?: string | null;
}): Promise<void> => {
  const { file } = args;
  return emitLoadedRecordEvent({
    type: args.type,
    projectId: file.projectId,
    projectPublicId: args.projectPublicId,
    resourceType: 'file',
    resourceId: file.publicId,
    load: ({ projectPublicId }) => {
      return mapFile({ file, projectId: projectPublicId });
    },
    place: () => {
      return { path: file.path, previousPath: args.previousPath };
    },
  });
};
