import createDebug from 'debug';

import {
  docsBaseUrl as getDocsBaseUrl,
  DomainError,
  notFound,
} from '../errors';

const log = createDebug('naturali-engine:docs');

export const getDocsIndex = async (): Promise<string> => {
  const url = `${getDocsBaseUrl()}/llms.txt`;
  log('getDocsIndex: url=%s', url);
  const res = await fetch(url);
  if (!res.ok) {
    throw notFound({ noun: 'Documentation index', id: url });
  }
  return res.text();
};

export const getDocPage = async (args: { url: string }): Promise<string> => {
  log('getDocPage: url=%s', args.url);

  const baseHostname = new URL(getDocsBaseUrl()).hostname;
  let requestedUrl: URL;
  try {
    requestedUrl = new URL(args.url);
  } catch {
    throw new DomainError('VALIDATION_FAILED', `Invalid URL: ${args.url}`);
  }

  if (requestedUrl.hostname !== baseHostname) {
    throw new DomainError(
      'VALIDATION_FAILED',
      `URL must be from ${baseHostname}`
    );
  }

  const res = await fetch(args.url);
  if (!res.ok) {
    throw notFound({ noun: 'Documentation page', id: args.url });
  }
  return res.text();
};
