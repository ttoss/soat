import createDebug from 'debug';
import { db } from 'src/db';
import { DomainError } from 'src/errors';

import { readinessOf } from './taskReadiness';
import { type TaskInstance } from './tasks';
import { type TaskListFilters, taskListWhere } from './tasksList';

const log = createDebug('naturali-engine:tasks');

/** How many tasks one graph answers before it is refused. */
const DEFAULT_GRAPH_LIMIT = 500;

const graphLimit = (): number => {
  const configured = Number(process.env.TASK_GRAPH_LIMIT);
  return Number.isFinite(configured) && configured > 0
    ? Math.trunc(configured)
    : DEFAULT_GRAPH_LIMIT;
};

/**
 * A summary of each task `listTasks` would select with the same filters, and
 * the dependencies between them. Answered whole: a graph cut into pages would
 * show a held task as free, so above the ceiling it is refused, never truncated.
 */
export const getTaskGraph = async (args: TaskListFilters) => {
  log(
    'getTaskGraph: projectIds=%o workflowId=%s upstreamOf=%s',
    args.projectIds,
    args.workflowId,
    args.upstreamOf
  );
  const where = await taskListWhere(args);
  // The read policy may name a task's workflow, reached through this join.
  const include = [{ model: db.Workflow, as: 'workflow', attributes: [] }];
  const limit = graphLimit();
  const count = await db.Task.count({ where, include });
  if (count > limit) {
    throw new DomainError(
      'TASK_GRAPH_TOO_LARGE',
      `The graph holds ${count} tasks, above the limit of ${limit}. Narrow it with a filter such as upstream_of or status.`,
      { count, limit }
    );
  }

  const rows = (await db.Task.findAll({
    where,
    include,
    attributes: [
      'id',
      'publicId',
      'title',
      'state',
      'status',
      'priority',
      'metadata',
    ],
    order: [
      ['createdAt', 'DESC'],
      ['id', 'DESC'],
    ],
  })) as TaskInstance[];
  const ids = rows.map((row) => {
    return row.id as number;
  });
  const publicIds = new Map(
    rows.map((row) => {
      return [row.id as number, row.publicId];
    })
  );
  const readiness = await readinessOf({ taskIds: ids });
  const dependencies =
    ids.length === 0
      ? []
      : await db.TaskDependency.findAll({
          where: { taskId: ids, dependsOnTaskId: ids },
          attributes: ['taskId', 'dependsOnTaskId', 'kind', 'note'],
          order: [['id', 'ASC']],
        });

  return {
    data: {
      nodes: rows.map((row) => {
        return {
          id: row.publicId,
          title: row.title,
          state: row.state,
          status: row.status,
          priority: row.priority ?? null,
          blocked: readiness.get(row.id as number)!.blocked,
          metadata: row.metadata ?? undefined,
        };
      }),
      edges: dependencies.map((dependency) => {
        return {
          task_id: publicIds.get(dependency.taskId as number)!,
          depends_on_task_id: publicIds.get(
            dependency.dependsOnTaskId as number
          )!,
          kind: dependency.kind,
          note: dependency.note ?? null,
        };
      }),
    },
  };
};
