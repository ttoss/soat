import { db } from '../db';
import { DomainError, notFound } from '../errors';
import { assertIngestible } from './fileLifetime';
import { resolveIngestionRule } from './ingestionRules';
import { SUPPORTED_CONTENT_TYPES } from './sourcePageResolver';

/**
 * Admission gate shared by first-time ingestion and re-ingestion: a content
 * type is ingestible either natively (SUPPORTED_CONTENT_TYPES) or via a
 * matching project IngestionRule (converter). Keeping this in one place means
 * a document ingested through a converter rule can always be re-ingested the
 * same way.
 */
export const assertFileTypeIngestible = async (args: {
  fileId: string;
  projectId: number;
  contentType: string | null | undefined;
}): Promise<void> => {
  if (SUPPORTED_CONTENT_TYPES.includes(args.contentType ?? '')) return;

  const rule = await resolveIngestionRule({
    projectId: args.projectId,
    contentType: args.contentType ?? '',
  });
  if (!rule) {
    throw new DomainError(
      'UNSUPPORTED_FILE_TYPE',
      `File '${args.fileId}' has unsupported content type '${args.contentType ?? 'unknown'}' and no matching ingestion rule. Natively supported: ${SUPPORTED_CONTENT_TYPES.join(', ')}.`
    );
  }
};

/** The source file, read only in the project the ingest files into. */
export const loadIngestibleFile = async (args: {
  fileId: string;
  projectId: number;
}): Promise<InstanceType<(typeof db)['File']>> => {
  const { fileId } = args;
  const file = await db.File.findOne({
    where: { publicId: fileId, projectId: args.projectId },
    include: [{ model: db.Project, as: 'project' }],
  });

  if (!file) {
    throw notFound({ noun: 'File', id: fileId, code: 'FILE_NOT_FOUND' });
  }
  assertIngestible(file);

  await assertFileTypeIngestible({
    fileId,
    projectId: file.projectId,
    contentType: file.contentType,
  });

  return file;
};
