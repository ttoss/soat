import {
  emitResourceEvent,
  type NaturaliEngineEventTypeFor,
  resolveProjectPublicId,
} from './eventBus';
import type { mapTask } from './tasks';

type MappedTask = ReturnType<typeof mapTask>;

/**
 * Fires one task lifecycle event, mirroring `orchestrationEvents.ts` and
 * `evaluationEvents.ts`: the emitters live beside the module they belong to
 * rather than inside it, so the six task modules that emit share one shape.
 *
 * `type` is drawn from the `task` entry of the event registry
 * (`naturaliEngineEvents.ts`), so a name that is not a registered task event — or that
 * belongs to some other resource — does not compile.
 *
 * `data` is the task as `GET` answers it; `facts` are what the event knows
 * beyond the record, snake_case, and may not reuse one of the task's keys.
 */
export const emitTaskEvent = async (args: {
  type: NaturaliEngineEventTypeFor<'task'>;
  projectId: number;
  task: MappedTask;
  facts?: Record<string, unknown> & { [K in keyof MappedTask]?: never };
}): Promise<void> => {
  const projectPublicId = await resolveProjectPublicId({
    projectId: args.projectId,
  });
  emitResourceEvent({
    type: args.type,
    projectId: args.projectId,
    projectPublicId,
    resourceType: 'task',
    resourceId: args.task.id,
    parentId: args.task.workflow_id,
    data: { ...args.task, ...args.facts },
  });
};
