import createDebug from 'debug';

import { settlesUnknown } from './dispatchInterruption';
import { toolCallTimeoutMs } from './externalToolCall';
import { emitTaskEvent } from './taskEvents';
import { type ActiveDispatch, presentTask, transitionTask } from './tasks';
import { redeliverStateDispatch } from './tasksAutomation';
import { applyLocked, type TaskWithWorkflow } from './tasksAutomationLocking';
import { UNKNOWN_AUTOMATION_STATUS } from './tasksAutomationStatus';
import { taskDispatchIdempotencyKey } from './tasksToolAttempt';
import type { OnEnter } from './workflowsTypes';

const log = createDebug('naturali-engine:tasks');

/**
 * A running tool call whose attempt started longer ago than its own timeout
 * plus the reconcile grace: no live awaiter is left, since the call is
 * aborted at the timeout and settles within the grace.
 */
const interruptedStart = (args: {
  dispatch: ActiveDispatch | null;
  graceMs: number;
}): string | null => {
  const { dispatch } = args;
  if (dispatch?.kind !== 'tool_call' || dispatch.status !== 'running') {
    return null;
  }
  if (typeof dispatch.started_at !== 'string') return null;
  const startedAt = Date.parse(dispatch.started_at);
  const deadline = Date.now() - args.graceMs - toolCallTimeoutMs();
  return Number.isFinite(startedAt) && startedAt <= deadline
    ? dispatch.started_at
    : null;
};

/**
 * Claims an interrupted tool call, atomically and only while it is still the
 * attempt found. `unknown` settles it (`automation_status: unknown`) and it is
 * never made again; `redeliver` restamps `started_at`, so a second sweeper
 * finds it live, and leaves it to {@link routeInterruptedToolCall}.
 */
export const claimInterruptedToolCall = async (args: {
  task: TaskWithWorkflow;
  onEnter: OnEnter;
  graceMs: number;
}): Promise<boolean> => {
  const dispatch = args.task.activeDispatch as ActiveDispatch | null;
  const startedAt = interruptedStart({ dispatch, graceMs: args.graceMs });
  if (!dispatch || startedAt === null) return false;
  if (args.onEnter.dispatch.kind !== 'tool') return false;
  const unknown = settlesUnknown(args.onEnter.dispatch.onInterrupted);
  const enteredAt = (args.task.enteredStateAt as Date).getTime();

  const claimed = await applyLocked({
    taskPublicId: args.task.publicId as string,
    guard: (t) => {
      const current = t.activeDispatch as ActiveDispatch | null;
      return (
        t.automationStatus === 'running' &&
        t.state === args.task.state &&
        (t.enteredStateAt as Date).getTime() === enteredAt &&
        current?.kind === 'tool_call' &&
        current.status === 'running' &&
        current.started_at === startedAt
      );
    },
    mutate: (t) => {
      const { started_at: _startedAt, ...rest } = dispatch;
      void _startedAt;
      if (unknown) {
        t.activeDispatch = { ...rest, status: UNKNOWN_AUTOMATION_STATUS };
        t.automationStatus = UNKNOWN_AUTOMATION_STATUS;
        return;
      }
      t.activeDispatch = { ...rest, started_at: new Date().toISOString() };
    },
  });
  if (claimed) {
    log(
      'claimInterruptedToolCall: task=%s settles %s',
      args.task.publicId,
      unknown ? 'unknown' : 'by redelivery'
    );
  }
  return Boolean(claimed);
};

/**
 * Settles a claimed interrupted tool call: an unknown one emits
 * `tasks.automation_unknown` and fires `on_unknown` when the state declares
 * it; a redelivered one is made again under the same idempotency key.
 */
export const routeInterruptedToolCall = async (args: {
  task: TaskWithWorkflow;
  onEnter: OnEnter;
}): Promise<void> => {
  const { task, onEnter } = args;
  if (task.automationStatus !== UNKNOWN_AUTOMATION_STATUS) {
    await redeliverStateDispatch({ task, onEnter });
    return;
  }
  const dispatch = task.activeDispatch as ActiveDispatch | null;
  const taskPublicId = task.publicId as string;
  const attempt = dispatch?.attempt ?? 1;
  const toolId = onEnter.dispatch.toolId ?? null;
  await emitTaskEvent({
    type: 'tasks.automation_unknown',
    projectId: task.projectId as number,
    task: await presentTask({ task }),
    facts: {
      tool_id: toolId,
      attempt,
      idempotency_key: taskDispatchIdempotencyKey({
        taskPublicId,
        stateToken: (task.enteredStateAt as Date).getTime(),
        attempt,
      }),
    },
  });
  if (!onEnter.onUnknown) return;
  await transitionTask({
    id: taskPublicId,
    transition: onEnter.onUnknown,
    principal: { kind: 'automation', id: null, actsFor: null },
    generationId: null,
    orchestrationRunId: null,
    toolId,
  });
};
