import createDebug from 'debug';
import { db } from 'src/db';

import { DomainError } from '../errors';
import { loggableError } from './loggableError';
import { emitTaskEvent } from './taskEvents';
import {
  presentTask,
  taskIncludes,
  type TaskInstance,
  transitionTask,
} from './tasks';
import { resolveTaskDefinition } from './taskWorkflowDefinition';
import type { FireOnMoment } from './workflowsTypes';

const log = createDebug('naturali-engine:tasks');

/** The dependency end whose close, removal or deletion made the moment. */
export type DependencyMomentCause = { task_id: string; state: string };

/** What a `fire_on` move records as its cause and how far its chain ran. */
export type DependencyFiring = {
  moment: FireOnMoment;
  cause: DependencyMomentCause;
  /** `automation_chain_depth` of the move that caused the moment. */
  chainDepth: number;
};

const MOMENT_EVENTS = {
  unblocked: { type: 'tasks.unblocked', fact: 'unblocked_by' },
  unheld: { type: 'tasks.unheld', fact: 'unheld_by' },
} as const satisfies Record<FireOnMoment, { type: string; fact: string }>;

const loadTask = async (id: number): Promise<TaskInstance | null> => {
  return (await db.Task.findByPk(id, {
    include: taskIncludes(),
  })) as TaskInstance | null;
};

/**
 * Fires the task's `fire_on` transition for the moment, if its state has one;
 * throws what the move refuses.
 */
const fireOn = async (args: {
  task: TaskInstance;
  firing: DependencyFiring;
}): Promise<void> => {
  const { task, firing } = args;
  const { transitions } = await resolveTaskDefinition({
    task,
    workflow: task.workflow!,
  });
  const transition = transitions.find((t) => {
    return t.fireOn === firing.moment && t.from.includes(task.state);
  });
  if (!transition) return;
  log(
    'fireOn: task=%s moment=%s transition=%s',
    task.publicId,
    firing.moment,
    transition.name
  );
  await transitionTask({
    id: task.publicId,
    transition: transition.name,
    principal: { kind: 'automation', id: null, actsFor: null },
    dependencyFiring: firing,
  });
};

/**
 * A refused `fire_on` move leaves the task where it is; only the chain limit
 * surfaces, as `tasks.automation_rejected`.
 */
const onFireRefused = async (args: {
  error: unknown;
  task: TaskInstance;
  projectId: number;
  firing: DependencyFiring;
}): Promise<void> => {
  const { error, task, firing } = args;
  if (!(error instanceof DomainError)) {
    log('fireOn: task=%s failed %o', task.publicId, loggableError(error));
    return;
  }
  log('fireOn: task=%s refused (%s)', task.publicId, error.code);
  if (error.code !== 'TASK_AUTOMATION_CHAIN_LIMIT') return;
  const current = await loadTask(task.id as number);
  if (!current) return;
  await emitTaskEvent({
    type: 'tasks.automation_rejected',
    projectId: args.projectId,
    task: await presentTask({ task: current }),
    facts: {
      transition: error.meta?.transition,
      error_code: error.code,
      [MOMENT_EVENTS[firing.moment].fact]: firing.cause,
    },
  });
};

/**
 * The one place a dependency moment lands: for each task a committed write
 * freed (`unblocked`) or released (`unheld`), emits the moment's event and
 * fires the transition the task's workflow marks with that `fire_on`. The
 * firing is detached from the causing write, so no refusal fails or undoes it.
 */
export const emitDependencyMoment = async (args: {
  moment: FireOnMoment;
  taskIds: number[];
  projectId: number;
  cause: DependencyMomentCause;
  chainDepth: number;
}): Promise<void> => {
  const event = MOMENT_EVENTS[args.moment];
  for (const id of args.taskIds) {
    const task = await loadTask(id);
    if (!task) continue;
    await emitTaskEvent({
      type: event.type,
      projectId: args.projectId,
      task: await presentTask({ task }),
      facts: { [event.fact]: args.cause },
    });
    const firing = {
      moment: args.moment,
      cause: args.cause,
      chainDepth: args.chainDepth,
    };
    await fireOn({ task, firing }).catch((error: unknown) => {
      return onFireRefused({ error, task, projectId: args.projectId, firing });
    });
  }
};

/** Both moments of a write whose one task is the cause of each. */
export const emitDependencyMoments = async (args: {
  freed: number[];
  unheld: number[];
  projectId: number;
  cause: DependencyMomentCause;
  chainDepth: number;
}): Promise<void> => {
  const { freed, unheld, ...rest } = args;
  await emitDependencyMoment({ moment: 'unblocked', taskIds: freed, ...rest });
  await emitDependencyMoment({ moment: 'unheld', taskIds: unheld, ...rest });
};
