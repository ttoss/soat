import { db } from '../db';
import { notFound } from '../errors';
import type { Transaction } from './dbTransaction';
import { emitResourceEvent } from './eventBus';
import type { NaturaliEngineEventTypeFor } from './naturaliEngineEvents';
import { type ProjectScope, projectScopeWhere } from './projectScope';

/**
 * How a document is loaded with the context every mapper and every lifecycle
 * event needs — its backing file and that file's project.
 *
 * Shared rather than repeated because a reader that loaded a document without
 * its project emits an event with no project on it, which the bus drops, and
 * the loss shows up only as a webhook that never fires.
 */

export type LoadedDoc = InstanceType<(typeof db)['Document']> & {
  file?: InstanceType<(typeof db)['File']> & {
    project?: InstanceType<(typeof db)['Project']>;
  };
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const fileAndProjectInclude = (projectIds?: ProjectScope): any[] => {
  return [
    {
      model: db.File,
      as: 'file',
      include: [{ model: db.Project, as: 'project' }],
      ...(projectIds === undefined
        ? {}
        : { where: projectScopeWhere({ projectIds }), required: true }),
    },
  ];
};

export const fetchDocumentWithContext = (
  publicId: string,
  projectIds?: ProjectScope
): Promise<LoadedDoc | null> => {
  return db.Document.findOne({
    where: { publicId },
    include: fileAndProjectInclude(projectIds),
  }) as Promise<LoadedDoc | null>;
};

/** The internal id of the project a document's backing file belongs to. */
export const findDocumentProjectId = async (args: {
  id: string;
}): Promise<number> => {
  const doc = await db.Document.findOne({
    where: { publicId: args.id },
    attributes: ['id'],
    include: [
      { model: db.File, as: 'file', attributes: ['projectId'], required: true },
    ],
    rejectOnEmpty: notFound({ noun: 'Document', id: args.id }),
  });
  return doc.file.projectId;
};

export const fetchDocumentByIdWithContext = (
  id: number,
  transaction?: Transaction
): Promise<LoadedDoc | null> => {
  return db.Document.findOne({
    where: { id },
    include: fileAndProjectInclude(),
    transaction,
  }) as Promise<LoadedDoc | null>;
};

export const emitDocumentLifecycleEvent = (args: {
  type: NaturaliEngineEventTypeFor<'document'>;
  doc: LoadedDoc;
  data: Record<string, unknown>;
  /** The path the document left, on a move. */
  previousPath?: string | null;
}) => {
  const project = args.doc.file?.project;
  /* istanbul ignore next -- `file_id` is NOT NULL on a document and
     `project_id` NOT NULL on a file, and every caller loads both through
     `fileAndProjectInclude`, so this narrows the association's optional type
     rather than guarding a state a row can be in. */
  if (!project) return;
  emitResourceEvent({
    type: args.type,
    projectId: project.id,
    projectPublicId: project.publicId,
    resourceType: 'document',
    resourceId: args.doc.publicId,
    path: args.doc.file?.path,
    previousPath: args.previousPath,
    data: args.data,
  });
};

/**
 * Chunks currently indexed for a document — the one count every response
 * naming `chunk_count` reports, so a poller and an ingest answer agree.
 */
export const countIndexedChunks = (args: {
  documentId: number;
}): Promise<number> => {
  return db.DocumentChunk.count({ where: { documentId: args.documentId } });
};
