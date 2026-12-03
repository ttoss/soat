import type { Context } from 'src/Context';
import { notFound } from 'src/errors';
import { callerDenied } from 'src/lib/authorizationDenial';
import { projectSrn } from 'src/lib/srnNames';
import { TASK_TRANSITION_ACTION, transitionContext } from 'src/lib/taskChecks';
import { findTask, getTask } from 'src/lib/tasks';

import { requireAuth } from './helpers';
import { requireAllowed } from './resourceAccess';
import { resourcePins } from './resourcePins';

/**
 * The pins `listTasks` declares (`workflow_id`), confining every
 * `/tasks/{task_id}` route: a `builtin` tool presetting one reaches no task
 * outside it, whatever action it calls.
 */
export const taskPins = resourcePins({ listOperation: 'listTasks' });

type TaskAction =
  | 'tasks:GetTask'
  | 'tasks:UpdateTask'
  | 'tasks:DeleteTask'
  | 'tasks:MigrateTask'
  | 'tasks:PauseTask'
  | 'tasks:ResumeTask'
  | 'tasks:SetTaskPriority'
  | 'tasks:SetTaskHold'
  | 'tasks:UpdateTaskDependencies'
  | 'tasks:UpdateTaskLinks';

const taskNotFound = (id: string) => {
  return () => {
    return notFound({ noun: 'Task', id, code: 'TASK_NOT_FOUND' });
  };
};

const taskSrn = (task: {
  id: string;
  project_id?: string | null;
  workflow_id?: string | null;
}): string => {
  return projectSrn({
    projectId: task.project_id!,
    type: 'task',
    parent: { type: 'workflow', id: task.workflow_id! },
    id: task.id,
  });
};

/** A transition's check names the transition: `tasks:Transition` is read on it. */
type TaskAccess = { action: TaskAction } | { transition: string };

const checkOf = (
  access: TaskAccess
): { action: string; context?: Record<string, string> } => {
  if ('action' in access) return { action: access.action };
  return {
    action: TASK_TRANSITION_ACTION,
    context: transitionContext({ transition: access.transition }),
  };
};

/**
 * The one entry of every by-id task route: loads the task, authorizes
 * `action` on it, and answers `404` for a task outside the call's pins.
 */
export const authorizeTask = async (
  args: TaskAccess & { ctx: Context; id: string }
) => {
  requireAuth(args.ctx);
  const task = await getTask({ id: args.id });
  await requireAllowed({
    ctx: args.ctx,
    check: {
      projectPublicId: task.project_id!,
      ...checkOf(args),
      resource: taskSrn(task),
    },
    notFound: taskNotFound(args.id)(),
  });
  return taskPins.assertItem({
    ctx: args.ctx,
    item: task,
    notFound: taskNotFound(args.id),
  });
};

/**
 * Whether the caller may fire `transition` on `task`: what listing the task's
 * transitions answers per transition, as firing it would check.
 */
export const mayFireTransition = (args: {
  ctx: Context;
  task: { id: string; project_id?: string | null; workflow_id?: string | null };
}) => {
  return (transition: string): Promise<boolean> => {
    return args.ctx.authUser!.isAllowed({
      projectPublicId: args.task.project_id!,
      action: TASK_TRANSITION_ACTION,
      context: transitionContext({ transition }),
      resource: taskSrn(args.task),
    });
  };
};

/**
 * The other end of a dependency, held to the call's pins only: whether it
 * exists, and in which project, is the dependency lib's answer.
 */
export const assertTaskWithinPins = async (args: {
  ctx: Context;
  id: string;
}): Promise<void> => {
  if (!taskPins.isPinned(args.ctx)) return;
  taskPins.assertItem({
    ctx: args.ctx,
    item: await findTask({ id: args.id }),
    notFound: taskNotFound(args.id),
  });
};

/**
 * Refuses a caller who may not fire `transition` on the task: approving the
 * approval it parked needs what firing it does. A deleted task parks nothing.
 */
export const assertMayFireTransition = async (args: {
  ctx: Context;
  taskId: string;
  transition: string;
}): Promise<void> => {
  const task = await findTask({ id: args.taskId });
  if (
    !task ||
    (await mayFireTransition({ ctx: args.ctx, task })(args.transition))
  ) {
    return;
  }
  throw callerDenied({
    authUser: args.ctx.authUser!,
    action: TASK_TRANSITION_ACTION,
    resource: taskSrn(task),
  });
};
