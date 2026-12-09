import createDebug from 'debug';

import { DomainError } from '../errors';
import { evaluateLogic } from './jsonLogicMapping';
import { emitTaskEvent } from './taskEvents';
import { taskExpressionContext } from './taskExpressionContext';
import { readinessOfTask } from './taskReadiness';
import { presentTask, transitionTask } from './tasks';
import {
  applyLocked,
  loadTask,
  type TaskWithWorkflow,
} from './tasksAutomationLocking';
import type { OnEnter } from './workflowsValidation';

const log = createDebug('naturali-engine:tasks');

export const buildTaskContext = async (task: TaskWithWorkflow) => {
  return {
    task: taskExpressionContext({
      task,
      readiness: await readinessOfTask({ taskId: task.id as number }),
    }),
  };
};

// The matched rule could not be applied — guard-rejected, its target state
// full, or invalidated by a concurrent move. Surfaced rather than swallowed, so
// the task is never left silently parked as `completed`.
const REJECTION_CODES: ReadonlySet<string> = new Set([
  'TASK_GUARD_REJECTED',
  'TASK_STATE_FULL',
  'TASK_TRANSITION_CONFLICT',
  // Routed here to make the bound visible: otherwise it reaches the
  // fire-and-forget `.catch` in `dispatchOnEnter` and the cycle stops silently,
  // barely better than looping.
  'TASK_AUTOMATION_CHAIN_LIMIT',
]);

/**
 * Surfaces a dispatch whose outcome did not route: either no `on_complete` rule
 * matched, or the matched rule's transition was rejected. Emits an event so the
 * task is never silently stuck. For a rejected transition it also flags the task
 * `automation_status: 'unrouted'` (atomically, only while our completion is
 * still current, so a concurrent transition's state is never clobbered) so
 * board queries can find it.
 */
const surfaceUnrouted = async (args: {
  taskPublicId: string;
  projectId: number;
  result: unknown;
  rejected?: { transition: string; code: string };
}): Promise<void> => {
  let task: TaskWithWorkflow | null = null;
  if (args.rejected) {
    task = await applyLocked({
      taskPublicId: args.taskPublicId,
      guard: (t) => {
        return t.automationStatus === 'completed';
      },
      mutate: (t) => {
        t.automationStatus = 'unrouted';
      },
    });
  }
  if (!task) {
    task = await loadTask(args.taskPublicId);
  }
  if (!task) return;

  await emitTaskEvent({
    type: args.rejected
      ? 'tasks.automation_rejected'
      : 'tasks.automation_unrouted',
    projectId: args.projectId,
    task: await presentTask({ task }),
    facts: {
      result: args.result,
      ...(args.rejected
        ? {
            transition: args.rejected.transition,
            error_code: args.rejected.code,
          }
        : {}),
    },
  });
};

export const routeOnComplete = async (args: {
  taskPublicId: string;
  onEnter: OnEnter;
  context: Record<string, unknown>;
  result: unknown;
  projectId: number;
  generationId: string | null;
  orchestrationRunId: string | null;
  toolId: string | null;
}): Promise<void> => {
  const rules = args.onEnter.onComplete ?? [];
  const matched = rules.find((rule) => {
    return Boolean(
      evaluateLogic(rule.when, { ...args.context, result: args.result })
    );
  });

  if (matched) {
    log(
      'routeOnComplete: task=%s -> transition=%s',
      args.taskPublicId,
      matched.transition
    );
    try {
      await transitionTask({
        id: args.taskPublicId,
        transition: matched.transition,
        // No principal moved the task: `generationId` / `orchestrationRunId`
        // below carry the cause, so the id is not duplicated here.
        principal: { kind: 'automation', id: null, actsFor: null },
        generationId: args.generationId,
        orchestrationRunId: args.orchestrationRunId,
        toolId: args.toolId,
      });
    } catch (error) {
      // Otherwise this reaches the fire-and-forget `.catch` in
      // `dispatchOnEnter` and leaves the task looking `completed` with no signal.
      if (error instanceof DomainError && REJECTION_CODES.has(error.code)) {
        log(
          'routeOnComplete: transition=%s rejected (%s) task=%s',
          matched.transition,
          error.code,
          args.taskPublicId
        );
        await surfaceUnrouted({
          taskPublicId: args.taskPublicId,
          projectId: args.projectId,
          result: args.result,
          rejected: { transition: matched.transition, code: error.code },
        });
        return;
      }
      throw error;
    }
    return;
  }

  // No rule matched — the task stays put, automation_status stays 'completed',
  // and we surface the fact rather than leaving it silently stuck.
  await surfaceUnrouted({
    taskPublicId: args.taskPublicId,
    projectId: args.projectId,
    result: args.result,
  });
};

/**
 * Routes an already-committed dispatch outcome through `on_complete` /
 * `on_failure`. The in-process path routes through `routeOnComplete` from
 * `tasksAutomation.ts`; the reconciler (`tasksReconciliation`) calls it for a task whose
 * awaiter died with its process, so a recovered outcome routes through exactly
 * the same rules — including `surfaceUnrouted` when nothing matches — rather
 * than a parallel implementation that could disagree about which rule wins.
 */
export const routeSettledDispatch = async (args: {
  task: TaskWithWorkflow;
  onEnter: OnEnter;
  succeeded: boolean;
  result: unknown;
  orchestrationRunId: string | null;
}): Promise<void> => {
  const taskPublicId = args.task.publicId as string;
  const projectId = args.task.projectId as number;

  if (!args.succeeded) {
    if (!args.onEnter.onFailure) return;
    await transitionTask({
      id: taskPublicId,
      transition: args.onEnter.onFailure,
      principal: { kind: 'automation', id: null, actsFor: null },
      generationId: null,
      orchestrationRunId: args.orchestrationRunId,
    });
    return;
  }

  await routeOnComplete({
    taskPublicId,
    onEnter: args.onEnter,
    context: await buildTaskContext(args.task),
    result: args.result,
    projectId,
    generationId: null,
    orchestrationRunId: args.orchestrationRunId,
    // The reconciler only ever recovers orchestration dispatches, so a tool is
    // never the cause here (`tasksReconciliation.settledRun`).
    toolId: null,
  });
};
