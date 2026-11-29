import {
  buildPath,
  createFile,
  deleteFile,
  getFile,
  updateFileMetadata,
} from '../files';
import { toNullableMetadataBag } from '../metadataBag';
import { toOptionalString } from '../resource-inputs/normalizers';
import { defineFormationModule } from './defineFormationModule';

export const filesFormationModule = defineFormationModule({
  resourceType: 'file',
  authorization: {
    srnResourceType: 'file',
    create: 'files:CreateFile',
    update: 'files:UpdateFileMetadata',
    delete: 'files:DeleteFile',
    createPath: {
      fields: ['prefix', 'filename'],
      key: (properties) => {
        return buildPath({
          prefix: toOptionalString(properties.prefix) ?? undefined,
          filename: toOptionalString(properties.filename) ?? undefined,
        });
      },
    },
  },

  // storage_type / storage_path are not part of the file resource schema —
  // storage is system-managed (see FILES_STORAGE_DIR).
  create: ({ properties, projectId }) => {
    return createFile({
      projectId,
      prefix: toOptionalString(properties.prefix) ?? undefined,
      filename: toOptionalString(properties.filename) ?? undefined,
      contentType: toOptionalString(properties.content_type) ?? undefined,
      size: typeof properties.size === 'number' ? properties.size : undefined,
      metadata: toNullableMetadataBag(properties.metadata) ?? undefined,
    });
  },

  update: async ({ properties, physicalResourceId, actor }) => {
    await updateFileMetadata({
      id: physicalResourceId,
      prefix: toOptionalString(properties.prefix) ?? undefined,
      filename: toOptionalString(properties.filename) ?? undefined,
      pathWrite: {
        isAllowed: actor.isAllowed,
        action: 'files:UpdateFileMetadata',
      },
      metadata: toNullableMetadataBag(properties.metadata),
    });
  },

  remove: ({ physicalResourceId }) => {
    return deleteFile({ id: physicalResourceId });
  },

  fetch: ({ physicalResourceId }) => {
    return getFile({ id: physicalResourceId });
  },
});
