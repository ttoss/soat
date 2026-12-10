import createDebug from 'debug';

import type { DomainError } from '../errors';
import { isAdmissionRefusal, refusalPauseReason } from './admission';
import { INTERNAL_FAILURE, toStoredError } from './storedError';
import { emitTaskEvent } from './taskEvents';
import type { ActiveDispatch } from './tasks';
import { presentTask } from './tasks';
import {
  applyLocked,
  isStale,
  loadTask,
  stillInState,
} from './tasksAutomationLocking';
import {
  type DispatchOutcome,
  type DispatchResult,
  failedDispatchIds,
  runDispatch,
} from './tasksDispatch';
import {
  isTaskPaused,
  markDispatchPaused,
  pauseDispatchOnRefusal,
} from './tasksPause';
import { taskDispatchIdempotencyKey } from './tasksToolAttempt';
import type { WorkAuthority } from './workAuthority';
import type { RetryPolicy, WorkflowDispatch } from './workflowsValidation';

const log = createDebug('naturali-engine:tasks');

/**
 * Outcome of running a state's dispatch under its (optional) retry policy.
 * `attempt` is the 1-based attempt the outcome came from, or `undefined` when no
 * retry policy was declared — a dispatch without `retry` records no attempt
 * counter at all, so its `active_dispatch` keeps the pre-retry shape.
 */
export type DispatchAttemptOutcome =
  | {
      kind: 'completed';
      dispatched: DispatchResult;
      attempt: number | undefined;
    }
  | { kind: 'failed'; error: unknown; attempt: number | undefined }
  | { kind: 'handed_off'; orchestrationRunId: string }
  | { kind: 'abandoned' };

// Backoff before `attempt` (always ≥ 2 here — the first attempt never waits):
// `backoff_seconds * backoff_multiplier^(attempt - 2)`.
const backoffMs = (args: { retry: RetryPolicy; attempt: number }): number => {
  const base = args.retry.backoffSeconds ?? 0;
  const multiplier = args.retry.backoffMultiplier ?? 1;
  return base * multiplier ** (args.attempt - 2) * 1000;
};

// Sliced, re-reading the task between them, so a card leaving the state
// mid-backoff abandons its attempts promptly instead of holding the detached
// promise open for the whole delay.
const STALENESS_POLL_MS = 500;

/**
 * Waits out the backoff before the next attempt, abandoning it when the task
 * has moved on. A backoff is the longest stretch of a dispatch, so it is also
 * where an operator pause is most likely to arrive: a pause abandons the
 * remaining attempts and records the dispatch as suppressed, so the resume
 * starts the state's `on_enter` over rather than leaving a half-spent retry
 * chain nobody restarts.
 */
const waitForRetry = async (args: {
  taskPublicId: string;
  stateName: string;
  token: number;
  delayMs: number;
}): Promise<boolean> => {
  let remaining = args.delayMs;
  for (;;) {
    const task = await loadTask(args.taskPublicId);
    if (isStale({ task, stateName: args.stateName, token: args.token })) {
      return false;
    }
    if (task && isTaskPaused(task)) {
      await markDispatchPaused({
        taskPublicId: args.taskPublicId,
        stateName: args.stateName,
        token: args.token,
      });
      return false;
    }
    if (remaining <= 0) return true;
    const slice = Math.min(remaining, STALENESS_POLL_MS);
    remaining -= slice;
    await new Promise((resolve) => {
      setTimeout(resolve, slice);
    });
  }
};

const writeAttemptState = async (args: {
  taskPublicId: string;
  stateName: string;
  token: number;
  dispatch: ActiveDispatch;
}) => {
  return applyLocked({
    taskPublicId: args.taskPublicId,
    guard: stillInState({ stateName: args.stateName, token: args.token }),
    mutate: (task) => {
      task.activeDispatch = args.dispatch;
    },
  });
};

// Leaves `automation_status` at `running` — only the attempt failed, not the
// automation — and emits an event so the flake stays visible even when a later
// attempt succeeds.
const recordRetriedAttempt = async (args: {
  taskPublicId: string;
  stateName: string;
  token: number;
  projectId: number;
  dispatchKind: ActiveDispatch['kind'];
  attempt: number;
  maxAttempts: number;
  error: unknown;
}): Promise<void> => {
  const { generationId, orchestrationRunId } = failedDispatchIds(args.error);
  const task = await writeAttemptState({
    taskPublicId: args.taskPublicId,
    stateName: args.stateName,
    token: args.token,
    dispatch: {
      kind: args.dispatchKind,
      id: generationId ?? orchestrationRunId,
      status: 'failed',
      attempt: args.attempt,
    },
  });
  if (!task) return;

  await emitTaskEvent({
    type: 'tasks.automation_retrying',
    projectId: args.projectId,
    task: await presentTask({ task }),
    facts: {
      attempt: args.attempt,
      max_attempts: args.maxAttempts,
      error: toStoredError({
        error: args.error,
        opaque: INTERNAL_FAILURE,
        label: 'task dispatch attempt',
      }),
      generation_id: generationId,
      orchestration_run_id: orchestrationRunId,
    },
  });
};

type AttemptContext = {
  taskPublicId: string;
  stateName: string;
  token: number;
  projectId: number;
  dispatch: WorkflowDispatch;
  dispatchKind: ActiveDispatch['kind'];
  inputs: Record<string, unknown>;
  /** The `{task}` context `inputs` was resolved from; see `runDispatch`. */
  taskContext: Record<string, unknown>;
  retry: RetryPolicy | null;
  authority: WorkAuthority | null;
  /**
   * The task's caller context, read off the task row by
   * `runStateAutomation` rather than threaded down from the transition that
   * caused this dispatch — which is what carries it across an approval gate, a
   * retry and an automation hop with no per-path plumbing to forget. Read once,
   * before the first attempt, and reused by every retry: a flake must not
   * silently change which credential the work runs with.
   */
  toolContext?: Record<string, string>;
  /** The attempt to start from: a redelivery resumes the interrupted one. */
  firstAttempt?: number;
};

/**
 * The one writer of a dispatch's running state: every attempt, the first
 * included, stamps it with `automation_status`, and a tool call with its
 * `started_at`, which the reconciler reads when the process dies mid-call.
 */
const markAttemptRunning = (args: {
  context: AttemptContext;
  attempt: number;
}) => {
  const { context: ctx } = args;
  return applyLocked({
    taskPublicId: ctx.taskPublicId,
    guard: stillInState({ stateName: ctx.stateName, token: ctx.token }),
    mutate: (task) => {
      task.activeDispatch = {
        kind: ctx.dispatchKind,
        id: null,
        status: 'running',
        ...(ctx.retry ? { attempt: args.attempt } : {}),
        ...(ctx.dispatchKind === 'tool_call'
          ? { started_at: new Date().toISOString() }
          : {}),
      };
      task.automationStatus = 'running';
    },
  });
};

// One attempt: marks it running, then runs it, persisting the dispatch id as
// soon as it is known — before the blocking wait — so cancellation-on-exit can
// reach a genuinely in-flight run.
const runOneAttempt = async (args: {
  context: AttemptContext;
  attempt: number;
}): Promise<DispatchOutcome> => {
  const { context: ctx, attempt } = args;
  const attemptKey = ctx.retry ? { attempt } : {};
  await markAttemptRunning({ context: ctx, attempt });
  return runDispatch({
    dispatch: ctx.dispatch,
    projectId: ctx.projectId,
    taskPublicId: ctx.taskPublicId,
    inputs: ctx.inputs,
    taskContext: ctx.taskContext,
    authority: ctx.authority,
    toolContext: ctx.toolContext,
    idempotencyKey: taskDispatchIdempotencyKey({
      taskPublicId: ctx.taskPublicId,
      stateToken: ctx.token,
      attempt,
    }),
    onDispatchStarted: async ({ generationId, orchestrationRunId }) => {
      await writeAttemptState({
        taskPublicId: ctx.taskPublicId,
        stateName: ctx.stateName,
        token: ctx.token,
        dispatch: {
          kind: ctx.dispatchKind,
          id: generationId ?? orchestrationRunId,
          status: 'running',
          ...attemptKey,
        },
      });
    },
  });
};

// A non-final attempt failed: record it, then wait out the backoff. Returns
// false when the task left the state meanwhile, so the retries are abandoned.
const prepareRetry = async (args: {
  context: AttemptContext;
  attempt: number;
  maxAttempts: number;
  error: unknown;
}): Promise<boolean> => {
  const { context: ctx, attempt } = args;
  log(
    'runDispatchWithRetry: attempt %d/%d failed task=%s, retrying',
    attempt,
    args.maxAttempts,
    ctx.taskPublicId
  );
  await recordRetriedAttempt({
    taskPublicId: ctx.taskPublicId,
    stateName: ctx.stateName,
    token: ctx.token,
    projectId: ctx.projectId,
    dispatchKind: ctx.dispatchKind,
    attempt,
    maxAttempts: args.maxAttempts,
    error: args.error,
  });
  return waitForRetry({
    taskPublicId: ctx.taskPublicId,
    stateName: ctx.stateName,
    token: ctx.token,
    // `attempt < maxAttempts` here only when a retry policy exists.
    delayMs: ctx.retry
      ? backoffMs({ retry: ctx.retry, attempt: attempt + 1 })
      : 0,
  });
};

/** Pauses the task on admission's refusal and announces it like an operator pause. */
const pauseRefusedDispatch = async (args: {
  taskPublicId: string;
  stateName: string;
  token: number;
  projectId: number;
  error: DomainError;
}): Promise<void> => {
  const paused = await pauseDispatchOnRefusal({
    taskPublicId: args.taskPublicId,
    stateName: args.stateName,
    token: args.token,
    reason: refusalPauseReason(args.error),
  });
  if (!paused) return;
  await emitTaskEvent({
    type: 'tasks.paused',
    projectId: args.projectId,
    task: await presentTask({ task: paused }),
  });
};

/**
 * Runs one state dispatch, retrying its **execution** failures (a tool/agent
 * error, an orchestration run that ends `failed`) up to `retry.max_attempts`
 * with the declared backoff. Routing is never retried — `on_complete` is the
 * caller's job, and `on_failure` fires only on a `failed` outcome, i.e. after
 * the last attempt. With no `retry` policy this is exactly one attempt with no
 * attempt bookkeeping.
 *
 * A run parked on outside input is handed off (`kind: 'handed_off'`): its
 * outcome is routed by the reconciler once the run settles, without retry.
 *
 * Attempts respect the same cancellation-on-exit token a single attempt does: if
 * the task leaves the state between attempts the remaining ones are abandoned
 * (`kind: 'abandoned'`). Admission's refusal is never retried: the task
 * pauses and the dispatch is abandoned too.
 */
export const runDispatchWithRetry = async (
  args: AttemptContext
): Promise<DispatchAttemptOutcome> => {
  const maxAttempts = args.retry?.maxAttempts ?? 1;
  const attemptNumber = (attempt: number) => {
    return args.retry ? attempt : undefined;
  };

  for (let attempt = args.firstAttempt ?? 1; ; attempt += 1) {
    try {
      const outcome = await runOneAttempt({ context: args, attempt });
      if (outcome.kind === 'handed_off') {
        log(
          'runDispatchWithRetry: task=%s handed off run=%s parked on input',
          args.taskPublicId,
          outcome.orchestrationRunId
        );
        return outcome;
      }
      return {
        kind: 'completed',
        dispatched: outcome.dispatched,
        attempt: attemptNumber(attempt),
      };
    } catch (error) {
      if (isAdmissionRefusal(error)) {
        await pauseRefusedDispatch({
          taskPublicId: args.taskPublicId,
          stateName: args.stateName,
          token: args.token,
          projectId: args.projectId,
          error,
        });
        return { kind: 'abandoned' };
      }
      if (attempt >= maxAttempts) {
        return { kind: 'failed', error, attempt: attemptNumber(attempt) };
      }
      const alive = await prepareRetry({
        context: args,
        attempt,
        maxAttempts,
        error,
      });
      if (!alive) {
        log(
          'runDispatchWithRetry: abandoning retries, task=%s left the state',
          args.taskPublicId
        );
        return { kind: 'abandoned' };
      }
    }
  }
};
