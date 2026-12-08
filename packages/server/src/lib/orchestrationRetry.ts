import createDebug from 'debug';

import { DomainError } from '../errors';
import { isAdmissionRefusal } from './admission';
import { errorLabel, hasConditionRoute } from './orchestrationGraph';
import type { NodeExecutionResult } from './orchestrationNodeTypes';
import type {
  OrchestrationEdge,
  OrchestrationNode,
  RetryBackoffStrategy,
} from './orchestrations';
import type { StoredError } from './storedError';

const log = createDebug('naturali-engine:orchestrations');

const MAX_ALLOWED_ATTEMPTS = 20;
const DEFAULT_DELAY_MS = 1_000;
const DEFAULT_MAX_DELAY_MS = 300_000; // 5 minutes

export type ResolvedRetryPolicy = {
  maxAttempts: number;
  strategy: RetryBackoffStrategy;
  delayMs: number;
  maxDelayMs: number;
};

/**
 * Resolves a node's retry policy, applying defaults and clamping to safe bounds.
 * When no policy is configured the result is `maxAttempts: 1` — a single
 * attempt, i.e. today's fail-fast behaviour.
 */
export const resolveRetryPolicy = (
  node: OrchestrationNode
): ResolvedRetryPolicy => {
  const retry = node.retry ?? {};
  const backoff = retry.backoff ?? {};

  const maxAttempts = Math.min(
    Math.max(Math.floor(retry.maxAttempts ?? 1), 1),
    MAX_ALLOWED_ATTEMPTS
  );
  const delayMs = Math.max(backoff.delayMs ?? DEFAULT_DELAY_MS, 0);
  const maxDelayMs = Math.max(
    backoff.maxDelayMs ?? DEFAULT_MAX_DELAY_MS,
    delayMs
  );
  const strategy: RetryBackoffStrategy =
    backoff.strategy === 'exponential' ? 'exponential' : 'fixed';

  return { maxAttempts, strategy, delayMs, maxDelayMs };
};

/**
 * Codes whose `5xx` says the fault came from upstream, not that it is
 * transient. A schema violation is the model's own answer failing the schema —
 * deterministic on identical input, which is why the generation layer refuses
 * to re-issue the call on it either (`agentNonStreamGeneration`).
 */
const TERMINAL_UPSTREAM_CODES = new Set(['OUTPUT_SCHEMA_VALIDATION_FAILED']);

/**
 * Classifies whether a thrown error is worth retrying. Transient failures —
 * unexpected/infrastructure errors (network, timeouts, provider SDK throws,
 * which surface as non-`DomainError`s) and upstream `5xx` `DomainError`s — are
 * retriable. Deliberate business errors with a `4xx` status (validation, not
 * found, conflict) are terminal: retrying cannot change the outcome, and so is
 * every code in {@link TERMINAL_UPSTREAM_CODES}.
 *
 * `TOOL_HTTP_ERROR` always wraps a tool's non-2xx response as `httpStatus 502`
 * (see `toHttpToolDomainError`), so the wrapper status can never tell a
 * terminal 4xx from a transient 5xx upstream failure. The real status is
 * preserved in `meta.tool_status_code`; consult it first when present.
 */
export const isRetriableError = (error: unknown): boolean => {
  if (error instanceof DomainError) {
    if (TERMINAL_UPSTREAM_CODES.has(error.code)) return false;
    const upstreamStatus = error.meta?.tool_status_code;
    if (typeof upstreamStatus === 'number') {
      return upstreamStatus >= 500;
    }
    return error.httpStatus >= 500;
  }
  return true;
};

/**
 * The backoff delay before the next attempt. `attempt` is the 1-based number of
 * the attempt that just failed. `fixed` returns `delayMs`; `exponential` doubles
 * per prior attempt (`delayMs * 2^(attempt-1)`), capped at `maxDelayMs`.
 */
export const backoffMs = (args: {
  policy: ResolvedRetryPolicy;
  attempt: number;
}): number => {
  const { policy, attempt } = args;
  const exponent = Math.max(attempt - 1, 0);
  const raw =
    policy.strategy === 'exponential'
      ? policy.delayMs * 2 ** exponent
      : policy.delayMs;
  const delay = Math.min(raw, policy.maxDelayMs);
  log(
    'backoffMs: strategy=%s attempt=%d delay=%d',
    policy.strategy,
    attempt,
    delay
  );
  return delay;
};

/**
 * What a failed node does next: a retry `wait` while the error is transient
 * and attempts remain; else a `routed` result along an `error` /
 * `error:<CODE>` edge leaving the node; else `null`, which fails the run.
 */
export const nextAfterFailure = (args: {
  error: unknown;
  stored: StoredError;
  nodeId: string;
  nodeDefn: OrchestrationNode | undefined;
  attempt: number;
  edges: OrchestrationEdge[];
}): Extract<NodeExecutionResult, { kind: 'wait' | 'routed' }> | null => {
  const { nodeId, nodeDefn, attempt } = args;
  // Admission's refusal parks the run (`executeRunLoop`); no retry or error edge.
  if (!nodeDefn || isAdmissionRefusal(args.error)) return null;
  const policy = resolveRetryPolicy(nodeDefn);
  if (isRetriableError(args.error) && attempt < policy.maxAttempts) {
    log(
      'nextAfterFailure: retrying node=%s attempt=%d/%d',
      nodeId,
      attempt,
      policy.maxAttempts
    );
    return {
      kind: 'wait',
      nodeId,
      resumeInMs: backoffMs({ policy, attempt }),
      resume: { kind: 'retry', attempt: attempt + 1 },
    };
  }
  const label = errorLabel(args.stored.code);
  if (!hasConditionRoute({ nodeId, label, edges: args.edges })) return null;
  return { kind: 'routed', nodeId, label, artifact: { error: args.stored } };
};
