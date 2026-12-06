import createDebug from 'debug';
import { db } from 'src/db';

import { emitDependencyMoments } from './taskDependencyMoments';
import { freedAmong, unheldAmong } from './taskReadiness';

const log = createDebug('naturali-engine:tasks');

/**
 * Deletes the task and, by cascade, its edges; a dependent it was the last
 * open blocker of is freed, and a dependency it was the last open dependent of
 * is released.
 */
export const deleteTask = async (args: { id: string }) => {
  log('deleteTask: id=%s', args.id);
  const task = await db.Task.findOne({
    where: { publicId: args.id },
    rejectOnEmpty: true,
  });
  const moments = await db.sequelize.transaction(async (t) => {
    const dependents = await db.TaskDependency.findAll({
      where: { dependsOnTaskId: task.id as number },
      attributes: ['taskId'],
      transaction: t,
    });
    const dependencies = await db.TaskDependency.findAll({
      where: { taskId: task.id as number },
      attributes: ['dependsOnTaskId'],
      transaction: t,
    });
    await task.destroy({ transaction: t });
    if (task.status !== 'open') return { freed: [], unheld: [] };
    const freed = await freedAmong({
      candidateIds: dependents.map((edge) => {
        return edge.taskId;
      }),
      transaction: t,
    });
    const unheld = await unheldAmong({
      candidateIds: dependencies.map((edge) => {
        return edge.dependsOnTaskId;
      }),
      transaction: t,
    });
    return { freed, unheld };
  });
  await emitDependencyMoments({
    ...moments,
    projectId: task.projectId as number,
    cause: { task_id: task.publicId, state: task.state },
    chainDepth: 0,
  });
};
