import { Router } from '@ttoss/http-server';
import type { Context } from 'src/Context';
import { emptyPage } from 'src/lib/pagination';
import {
  addTaskDependency,
  DEPENDENCY_OTHER_END,
  type DependencyDirection,
  listTaskDependencies,
  removeTaskDependency,
} from 'src/lib/taskDependencies';

import { parsePagination, requireAuth } from './helpers';
import { compileReadPolicy } from './readPolicy';
import { assertTaskWithinPins, authorizeTask } from './taskAccess';
import { principalFromCtx } from './tasks';

const taskDependenciesRouter = new Router<Context>();

/**
 * @openapi
 * Managed via packages/server/src/rest/openapi/v1/tasks.yaml
 */
taskDependenciesRouter.post(
  '/tasks/:task_id/dependencies',
  async (ctx: Context) => {
    await authorizeTask({
      ctx,
      action: 'tasks:UpdateTaskDependencies',
      id: ctx.params.task_id,
    });
    const body = ctx.request.body as {
      depends_on_task_id: string;
      kind?: string;
      note?: string | null;
    };
    await assertTaskWithinPins({ ctx, id: body.depends_on_task_id });
    const { dependency, created } = await addTaskDependency({
      taskId: ctx.params.task_id,
      dependsOnTaskId: body.depends_on_task_id,
      kind: body.kind,
      note: body.note ?? null,
      principal: principalFromCtx(ctx),
    });
    ctx.status = created ? 201 : 200;
    ctx.body = dependency;
  }
);

/**
 * One direction of a task's edges, each shown only when the caller may read
 * the task at its other end.
 */
const listEdges = async (args: {
  ctx: Context;
  direction: DependencyDirection;
}) => {
  const { ctx } = args;
  const task = await authorizeTask({
    ctx,
    action: 'tasks:GetTask',
    id: ctx.params.task_id,
  });
  requireAuth(ctx);
  const { where: policyWhere, hasAccess } = await compileReadPolicy({
    ctx,
    projectPublicId: task.project_id,
    projectIds: undefined,
    action: 'tasks:GetTask',
    resourceType: 'task',
    columnRoot: DEPENDENCY_OTHER_END[args.direction],
  });
  if (!hasAccess) return emptyPage(parsePagination(ctx));
  return listTaskDependencies({
    taskId: ctx.params.task_id,
    direction: args.direction,
    policyWhere,
    ...parsePagination(ctx),
  });
};

taskDependenciesRouter.get(
  '/tasks/:task_id/dependencies',
  async (ctx: Context) => {
    ctx.body = await listEdges({ ctx, direction: 'dependencies' });
  }
);

taskDependenciesRouter.get(
  '/tasks/:task_id/dependents',
  async (ctx: Context) => {
    ctx.body = await listEdges({ ctx, direction: 'dependents' });
  }
);

taskDependenciesRouter.delete(
  '/tasks/:task_id/dependencies/:depends_on_task_id',
  async (ctx: Context) => {
    await authorizeTask({
      ctx,
      action: 'tasks:UpdateTaskDependencies',
      id: ctx.params.task_id,
    });
    await assertTaskWithinPins({ ctx, id: ctx.params.depends_on_task_id });
    await removeTaskDependency({
      taskId: ctx.params.task_id,
      dependsOnTaskId: ctx.params.depends_on_task_id,
    });
    ctx.status = 204;
  }
);

export { taskDependenciesRouter };
