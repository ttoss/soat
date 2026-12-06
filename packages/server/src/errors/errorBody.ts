import type { ErrorCode } from './codes';
import type { DomainError } from './DomainError';
import { omittedErrorMeta } from './hintOverrides';
import { docsUrlFor, resolutionFor } from './resolutions';

const envFlag = (name: string): boolean => {
  const value = process.env[name];
  return (
    value !== undefined &&
    ['true', '1', 'on', 'yes'].includes(value.trim().toLowerCase())
  );
};

/**
 * `NATURALI_ENGINE_OMIT_ERROR_HINTS` and `NATURALI_ENGINE_OMIT_ERROR_DOCS_URL`: a deployment fronting
 * this API under its own name drops what it cannot show, each independently.
 * Read per call, like `docsBaseUrl()`.
 */
export const errorHintsOmitted = (): boolean => {
  return envFlag('NATURALI_ENGINE_OMIT_ERROR_HINTS');
};

export const errorDocsUrlOmitted = (): boolean => {
  return envFlag('NATURALI_ENGINE_OMIT_ERROR_DOCS_URL');
};

/**
 * `meta` without the keys the deployment omits for `code`
 * (`NATURALI_ENGINE_ERROR_HINTS_CONFIG`'s `omit_meta`): the one filter every surface that
 * carries an error's `meta` (a response body, a stored error) goes through.
 */
export const servedErrorMeta = (args: {
  code: string;
  meta: Record<string, unknown> | undefined;
}): Record<string, unknown> | undefined => {
  const omitted = omittedErrorMeta({ code: args.code });
  if (args.meta === undefined || omitted.length === 0) return args.meta;
  return Object.fromEntries(
    Object.entries(args.meta).filter(([key]) => {
      return !omitted.includes(key);
    })
  );
};

/**
 * The response body, in the one shape the API has: `{ error: { code, message,
 * hint?, docs_url?, meta? } }`. The only writer of `hint` and `docs_url`
 * (`tests/harness/errorHintChokepoint.test.mjs`), so every surface that relays
 * an error body (a `builtin` tool result, a refused in-turn tool call, a
 * stored error's `tool_response_body`) inherits the settings.
 */
export const errorBody = (args: {
  code: ErrorCode;
  /**
   * A relayed refusal's own code, answered and linked as `code`; the registry
   * `code` picks the hint unless this is a policy's declared denial code.
   */
  wireCode?: string;
  /** The deciding party's own hint, answered over the registry's. */
  relayedHint?: string;
  message: string;
  meta?: Record<string, unknown>;
}) => {
  const meta = servedErrorMeta({ code: args.code, meta: args.meta });
  const wireCode = args.wireCode ?? args.code;
  return {
    error: {
      code: wireCode,
      message: args.message,
      ...(!errorHintsOmitted() && {
        hint:
          args.relayedHint ??
          resolutionFor({ code: args.code, wireCode: args.wireCode }),
      }),
      ...(!errorDocsUrlOmitted() && {
        docs_url: docsUrlFor({ code: wireCode }),
      }),
      ...(meta !== undefined && { meta }),
    },
  };
};

/** A `DomainError`'s response body. */
export const domainErrorBody = (error: DomainError) => {
  return errorBody({
    code: error.code,
    wireCode: error.wireCode,
    relayedHint: error.relayedHint,
    message: error.message,
    meta: error.meta,
  });
};
