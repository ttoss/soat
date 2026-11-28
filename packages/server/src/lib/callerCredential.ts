import { DomainError } from '../errors';
import type { CallerCredential } from './toolAuth';
import { originOf } from './toolAuthConfig';

export const CALLER_TOKEN_HEADER = 'Caller-Token';

export const CALLER_TOKEN_ORIGINS_HEADER = 'Caller-Token-Origins';

const refused = (message: string): DomainError => {
  return new DomainError('VALIDATION_FAILED', message, {
    headers: [CALLER_TOKEN_HEADER, CALLER_TOKEN_ORIGINS_HEADER],
  });
};

/**
 * The caller credential a direct call sends, or none. Both headers or neither;
 * every origin an exact `https` origin, so the token can reach nothing the
 * caller did not name.
 */
export const parseCallerCredential = (args: {
  token: string;
  origins: string;
}): CallerCredential | undefined => {
  const token = args.token.trim();
  const origins = args.origins
    .split(',')
    .map((origin) => {
      return origin.trim();
    })
    .filter(Boolean);
  if (!token && origins.length === 0) return undefined;
  if (!token || origins.length === 0) {
    throw refused(
      `${CALLER_TOKEN_HEADER} and ${CALLER_TOKEN_ORIGINS_HEADER} are sent together.`
    );
  }
  for (const origin of origins) {
    if (originOf(origin) !== origin || !origin.startsWith('https://')) {
      throw refused(
        `${CALLER_TOKEN_ORIGINS_HEADER} lists https origins only (https://host[:port]); got '${origin}'.`
      );
    }
  }
  return { token, origins };
};
