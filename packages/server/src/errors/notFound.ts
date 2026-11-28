import type { ErrorCode } from './codes';
import { DomainError } from './DomainError';

/** A code naming what was not found: the `404`s, and a referenced id's `400`s. */
export type NotFoundCode = Extract<ErrorCode, `${string}_NOT_FOUND`>;

/**
 * The one `404` a caller reads, the same text whether the id names nothing or
 * names what the caller may not see, so the answer never tells the two apart
 * (`tests/harness/notFoundChokepoint.test.mjs`).
 */
export const notFound = (args: {
  noun: string;
  id: string;
  code?: NotFoundCode;
}): DomainError => {
  return new DomainError(
    args.code ?? 'RESOURCE_NOT_FOUND',
    `${args.noun} '${args.id}' not found.`
  );
};
