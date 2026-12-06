import { fillUrlTemplate, readUrlTemplate } from './urlTemplate';

/** The template an upload token's `upload_url` is built from, if any. */
export const readUploadUrlTemplate = (): string | undefined => {
  return readUrlTemplate({
    env: 'FILES_UPLOAD_URL_TEMPLATE',
    placeholder: '{token}',
    without: 'every upload URL would name no token',
  });
};

/**
 * `upload_url` for a token: the template when one is set, else this server's
 * own route, absolute when `NATURALI_ENGINE_BASE_URL` is set.
 */
export const buildUploadUrl = (args: {
  projectPublicId: string;
  token: string;
}): string => {
  const template = readUploadUrlTemplate();
  if (template) {
    return fillUrlTemplate({
      template,
      values: { project_id: args.projectPublicId, token: args.token },
    });
  }
  const baseUrl =
    process.env.NATURALI_ENGINE_BASE_URL?.replace(/\/$/, '') ?? '';
  return `${baseUrl}/api/v1/files/upload/${args.token}`;
};
