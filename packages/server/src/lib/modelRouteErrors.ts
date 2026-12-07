import { APICallError, RetryError } from 'ai';

import { DomainError } from '../errors';
import { isFetchFailure } from './providerError';

/**
 * The failover-eligible error classes. This mapping is public contract surface:
 * it defines what a route's `retry_on` values mean and is reported back to
 * callers as `routing.attempts[].error_class` on the Generation.
 */
export const MODEL_ROUTE_ERROR_CLASSES = [
  'provider_error',
  'timeout',
  'rate_limited',
] as const;

export type ModelRouteErrorClass = (typeof MODEL_ROUTE_ERROR_CLASSES)[number];

/**
 * Why a routing attempt failed: a failover class, `aborted` (the caller's own
 * signal fired) or `rejected` (a deterministic failure). Every failed attempt
 * carries one, so an attempt without it is the one that served.
 */
export type RoutingAttemptFailure =
  ModelRouteErrorClass | 'aborted' | 'rejected';

const unwrapRetryError = (error: unknown): unknown => {
  if (RetryError.isInstance(error)) {
    return error.lastError ?? error;
  }
  return error;
};

/**
 * An abort surfaces as a `DOMException`/`Error` named `AbortError` (an explicit
 * abort) or `TimeoutError` (`AbortSignal.timeout`). Checked structurally
 * because the rejection may originate from undici internals in another realm.
 */
const isAbortLike = (error: unknown): boolean => {
  if (typeof error !== 'object' || error === null) return false;
  const name = (error as { name?: unknown }).name;
  return name === 'AbortError' || name === 'TimeoutError';
};

/**
 * Maps a failed LLM call to a failover class, or `rejected` when the failure
 * is deterministic and must fail fast (400-class, auth, content policy, schema
 * validation) — retrying those on another target burns spend and hides the
 * caller's bug behind a different provider's error message.
 *
 * A caller-initiated abort (the caller's own signal fired) aborts the run and
 * never fails over, even though it looks exactly like a per-target timeout.
 */
const classifyApiCallError = (error: APICallError): RoutingAttemptFailure => {
  if (error.statusCode === 429) return 'rate_limited';
  // No status code at all = the request never got a response (connection
  // level). `isRetryable` is the SDK's own provider-shaped verdict.
  if (
    error.statusCode === undefined ||
    error.statusCode >= 500 ||
    error.isRetryable
  ) {
    return 'provider_error';
  }
  return 'rejected';
};

/**
 * A target the deployment refuses to contact is a target this route cannot use
 * — the same standing as one that refuses the connection, which is what a
 * `base_url` naming an unreachable host produced before the egress guard
 * covered provider requests. The fail-fast rule above does not apply: nothing
 * was sent, so nothing was spent, and the next target is a different provider
 * on a different host. A caller whose every target is blocked still gets the
 * refusal, and the attempt is reported either way.
 */
const isEgressRefusal = (error: unknown): boolean => {
  return error instanceof DomainError && error.code === 'TOOL_EGRESS_BLOCKED';
};

export const classifyModelRouteError = (args: {
  error: unknown;
  callerSignal?: AbortSignal;
}): RoutingAttemptFailure => {
  if (args.callerSignal?.aborted) return 'aborted';

  const error = unwrapRetryError(args.error);

  if (APICallError.isInstance(error)) return classifyApiCallError(error);
  if (isAbortLike(error)) return 'timeout';
  if (isFetchFailure(error)) return 'provider_error';
  if (isEgressRefusal(error)) return 'provider_error';

  return 'rejected';
};
