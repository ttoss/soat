import type { Context } from 'src/Context';
import { DomainError, notFound } from 'src/errors';

import { type PinViolation, resourcePins } from './resourcePins';

/** The pins `listDocuments` declares, confining every create and by-id route. */
export const documentPins = resourcePins({ listOperation: 'listDocuments' });

/** A write that would file the document outside the call's `path_prefix`. */
const refuseDocumentFiling = (violation: PinViolation): DomainError => {
  return new DomainError(
    'DOCUMENT_PATH_OUTSIDE_PREFIX',
    `The document would be filed at ${String(violation.value ?? 'no path')}, outside '${violation.pin}'.`,
    { [violation.field]: violation.value, [violation.param]: violation.pin }
  );
};

/** Refuses a write whose fields would file the document outside the call's pins. */
export const assertDocumentFiling = (ctx: Context) => {
  return (values: Record<string, unknown>): void => {
    documentPins.assertWrite({
      ctx,
      values,
      refuseWrite: refuseDocumentFiling,
    });
  };
};

/** Answers `404` for a document outside the call's pins. */
export const assertDocumentReachable = (ctx: Context) => {
  return (document: Record<string, unknown>): void => {
    documentPins.assertItem({
      ctx,
      item: document,
      notFound: () => {
        return notFound({ noun: 'Document', id: String(document.id) });
      },
    });
  };
};
