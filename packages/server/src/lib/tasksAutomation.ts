import createDebug from 'debug';

import { applyInputMapping } from './jsonLogicMapping';
import { loggableError } from './loggableError';
import type { ActiveDispatch } from './tasks';
import { transitionTask } from './tasks';
import {
  applyLocked,
  loadTask,
  stillInState,
  type TaskWithWorkflow,
} from './tasksAutomationLocking';
import { runDispatchWithRetry } from './tasksAutomationRetry';
import { buildTaskContext, routeOnComplete } from './tasksAutomationRouting';
import { type DispatchResult, failedDispatchIds } from './tasksDispatch';
import {
  adoptTaskProjectPause,
  isTaskPaused,
  markDispatchPaused,
} from './tasksPause';
import { parseWorkAuthority, type WorkAuthority } from './workAuthority';
import type { OnEnter, WorkflowDispatch } from './workflowsValidation';

const log = createDebug('naturali-engine:tasks');

const setDispatchState = async (args: {
  task: TaskWithWorkflow;
  activeDispatch: ActiveDispatch | null;
  automationStatus: string | null;
  lastResult?: unknown;
}): Promise<void> => {
  args.task.activeDispatch = args.activeDispatch;
  args.task.automationStatus = args.automationStatus;
  if (args.lastResult !== undefined) {
    // Typed column, never the payload bag — the payload is caller-owned and a
    // caller-writable `last_result` key must not feed transition guards.
    args.task.lastResult = args.lastResult;
  }
  await args.task.save();
};

const handleFailure = async (args: {
  taskPublicId: string;
  stateName: string;
  token: number;
  onEnter: OnEnter;
  projectId: number;
  dispatchKind: ActiveDispatch['kind'];
  attempt: number | undefined;
  error: unknown;
  /** Set for a `tool` dispatch: the cause `on_failure` records. */
  toolId: string | null;
}): Promise<void> => {
  log(
    'runStateAutomation: dispatch failed task=%s %o',
    args.taskPublicId,
    loggableError(args.error)
  );
  const { generationId, orchestrationRunId } = failedDispatchIds(args.error);
  const failedId = generationId ?? orchestrationRunId;
  const task = await applyLocked({
    taskPublicId: args.taskPublicId,
    guard: stillInState({ stateName: args.stateName, token: args.token }),
    mutate: (t) => {
      t.activeDispatch = {
        kind: args.dispatchKind,
        id: failedId,
        status: 'failed',
        ...(args.attempt === undefined ? {} : { attempt: args.attempt }),
      };
      t.automationStatus = 'failed';
    },
  });
  if (!task) return;

  if (args.onEnter.onFailure) {
    await transitionTask({
      id: args.taskPublicId,
      transition: args.onEnter.onFailure,
      principal: { kind: 'automation', id: null, actsFor: null },
      generationId,
      orchestrationRunId,
      toolId: args.toolId,
    });
  }
};

// Discarded rather than clobbering the new state if the task moved or
// re-entered since the dispatch started.
const commitCompletion = async (args: {
  taskPublicId: string;
  stateName: string;
  token: number;
  dispatchKind: ActiveDispatch['kind'];
  attempt: number | undefined;
  dispatched: DispatchResult;
  context: Record<string, unknown>;
  payloadWrites: Record<string, unknown> | undefined;
}): Promise<TaskWithWorkflow | null> => {
  return applyLocked({
    taskPublicId: args.taskPublicId,
    guard: stillInState({ stateName: args.stateName, token: args.token }),
    mutate: (t) => {
      t.activeDispatch = {
        kind: args.dispatchKind,
        id: args.dispatched.generationId ?? args.dispatched.orchestrationRunId,
        status: 'completed',
        ...(args.attempt === undefined ? {} : { attempt: args.attempt }),
      };
      t.automationStatus = 'completed';
      // `payload_writes` is evaluated over the same `{task, result}` context
      // `on_complete` rules see, and applied after `last_result` so a
      // deterministic write is never clobbered by the generic result echo.
      const writes = applyInputMapping(args.payloadWrites, {
        ...args.context,
        result: args.dispatched.result,
      });
      if (Object.keys(writes).length > 0) {
        log(
          'commitCompletion: task=%s payload_writes=%o',
          args.taskPublicId,
          writes
        );
      }
      t.lastResult = args.dispatched.result;
      if (Object.keys(writes).length > 0) {
        t.payload = {
          ...(t.payload as Record<string, unknown>),
          ...writes,
        };
      }
    },
  });
};

/**
 * Executes a state's `on_enter` automation for a task: resolves the dispatch
 * input from the task payload, runs the single agent generation, orchestration
 * run or tool call, records provenance and `automation_status`, and routes the
 * outcome through `on_complete` / `on_failure`. Detached (fire-and-forget) —
 * callers `void` it. At most one dispatch is active per task; if the task has
 * already left the state by the time the dispatch resolves, the result is
 * discarded (cancellation-on-exit).
 */
const dispatchKindOf = (kind: string): ActiveDispatch['kind'] => {
  if (kind === 'agent') return 'generation';
  if (kind === 'tool') return 'tool_call';
  return 'orchestration_run';
};

/**
 * A failed dispatch's provenance for the `tool` kind. The success path reads it
 * off the `DispatchResult`, but a failure has no result to read — and an
 * automation move still needs a recorded cause, so it comes from the
 * definition instead.
 */
const failedToolId = (dispatch: WorkflowDispatch): string | null => {
  if (dispatch.kind !== 'tool') return null;
  return dispatch.toolId ?? null;
};

/** Marks the dispatch in flight before it starts, with no id known yet. */
const markDispatchRunning = (args: {
  task: TaskWithWorkflow;
  dispatchKind: ActiveDispatch['kind'];
  retry: OnEnter['retry'];
}): Promise<void> => {
  return setDispatchState({
    task: args.task,
    activeDispatch: {
      kind: args.dispatchKind,
      id: null,
      status: 'running',
      ...(args.retry ? { attempt: 1 } : {}),
    },
    automationStatus: 'running',
  });
};

/**
 * Whether an operator or project pause suppressed this state's dispatch before
 * it started.
 *
 * `runStateAutomation` is the one place every state dispatch passes through, so
 * the check here stops all of them at once — an agent generation, a tool call
 * and a sub-orchestration alike. Recorded rather than silently skipped,
 * so `resumeTask` knows this state's `on_enter` still owes its work.
 */
const suppressIfPaused = async (args: {
  task: TaskWithWorkflow;
  stateName: string;
  token: number;
}): Promise<boolean> => {
  if (
    !isTaskPaused(args.task) &&
    !(await adoptTaskProjectPause({
      taskId: args.task.id as number,
      projectId: args.task.projectId as number,
    }))
  ) {
    return false;
  }
  const taskPublicId = args.task.publicId as string;
  log(
    'runStateAutomation: task=%s is paused, suppressing dispatch',
    taskPublicId
  );
  await markDispatchPaused({
    taskPublicId,
    stateName: args.stateName,
    token: args.token,
  });
  return true;
};

/**
 * Runs a state's dispatch from `firstAttempt` and routes its outcome. The
 * in-process entry and the reconciler's redelivery of an interrupted tool
 * call both settle here, so a redelivered outcome routes like a live one.
 */
const settleStateDispatch = async (args: {
  taskPublicId: string;
  projectId: number;
  stateName: string;
  token: number;
  onEnter: OnEnter;
  authority: WorkAuthority | null;
  toolContext: Record<string, string> | undefined;
  context: Record<string, unknown>;
  inputs: Record<string, unknown>;
  firstAttempt: number;
}): Promise<void> => {
  const dispatch = args.onEnter.dispatch;
  const dispatchKind = dispatchKindOf(dispatch.kind);
  const outcome = await runDispatchWithRetry({
    taskPublicId: args.taskPublicId,
    stateName: args.stateName,
    token: args.token,
    projectId: args.projectId,
    dispatch,
    dispatchKind,
    inputs: args.inputs,
    taskContext: args.context,
    // No `retry` declared means one attempt and no `attempt` counter on
    // `active_dispatch`.
    retry: args.onEnter.retry ?? null,
    authority: args.authority,
    toolContext: args.toolContext,
    firstAttempt: args.firstAttempt,
  });

  if (outcome.kind === 'abandoned' || outcome.kind === 'handed_off') return;
  if (outcome.kind === 'failed') {
    // Only the last attempt reaches here, so `on_failure` (or the parked
    // `automation_status: 'failed'`) fires once per dispatch, never per attempt.
    await handleFailure({
      taskPublicId: args.taskPublicId,
      stateName: args.stateName,
      token: args.token,
      onEnter: args.onEnter,
      projectId: args.projectId,
      dispatchKind,
      attempt: outcome.attempt,
      error: outcome.error,
      toolId: failedToolId(dispatch),
    });
    return;
  }
  const dispatched: DispatchResult = outcome.dispatched;

  // Cancellation-on-exit: commit the completion only if the task hasn't moved
  // or re-entered since the dispatch started.
  const current = await commitCompletion({
    taskPublicId: args.taskPublicId,
    stateName: args.stateName,
    token: args.token,
    dispatchKind,
    attempt: outcome.attempt,
    dispatched,
    context: args.context,
    payloadWrites: dispatch.payloadWrites,
  });
  if (!current) {
    log(
      'settleStateDispatch: discarding stale result task=%s',
      args.taskPublicId
    );
    return;
  }

  await routeOnComplete({
    taskPublicId: args.taskPublicId,
    onEnter: args.onEnter,
    context: args.context,
    result: dispatched.result,
    projectId: args.projectId,
    generationId: dispatched.generationId,
    orchestrationRunId: dispatched.orchestrationRunId,
    toolId: dispatched.toolId,
  });
};

export const runStateAutomation = async (args: {
  taskPublicId: string;
  projectId: number;
  stateName: string;
  onEnter: OnEnter;
  authority: WorkAuthority | null;
}): Promise<void> => {
  const task = await loadTask(args.taskPublicId);
  if (!task || task.state !== args.stateName) return;
  const token = (task.enteredStateAt as Date).getTime();

  if (await suppressIfPaused({ task, stateName: args.stateName, token }))
    return;

  const context = await buildTaskContext(task);
  const inputs = applyInputMapping(args.onEnter.dispatch.inputMapping, context);
  await markDispatchRunning({
    task,
    dispatchKind: dispatchKindOf(args.onEnter.dispatch.kind),
    retry: args.onEnter.retry ?? null,
  });

  await settleStateDispatch({
    ...args,
    token,
    toolContext: task.toolContext ?? undefined,
    context,
    inputs,
    firstAttempt: 1,
  });
};

/**
 * Makes an interrupted tool call again, as the attempt it was, under the
 * task's stored authority. Called by the reconciler once it has claimed it.
 */
export const redeliverStateDispatch = async (args: {
  task: TaskWithWorkflow;
  onEnter: OnEnter;
}): Promise<void> => {
  const { task } = args;
  const dispatch = task.activeDispatch as ActiveDispatch | null;
  log('redeliverStateDispatch: task=%s', task.publicId);
  const context = await buildTaskContext(task);
  await settleStateDispatch({
    taskPublicId: task.publicId as string,
    projectId: task.projectId as number,
    stateName: task.state,
    token: (task.enteredStateAt as Date).getTime(),
    onEnter: args.onEnter,
    authority: parseWorkAuthority(task.authority),
    toolContext: task.toolContext ?? undefined,
    context,
    inputs: applyInputMapping(args.onEnter.dispatch.inputMapping, context),
    firstAttempt: dispatch?.attempt ?? 1,
  });
};
