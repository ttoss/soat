import type { IsAllowedFn } from '../middleware/authProjectResolvers';
import { carriedResource } from './carriedResource';
import type { SrnParent } from './srnNames';

type StartAction = {
  action: string;
  /** The type of the resource started, named by the start's id. */
  resourceType: string;
  /** The child type a start creates under it, checked on that collection. */
  creates?: string;
};

/**
 * What starting each kind of work takes. Each start's entry point checks it
 * under the authority the work runs under, and a writer of a resource that
 * starts work later (a playbook, a trigger) is held to it, so none can start
 * what its principal could not start directly.
 */
export const START_ACTIONS = {
  agent: {
    action: 'agents:CreateAgentGeneration',
    resourceType: 'agent',
  },
  tool: {
    action: 'tools:CallTool',
    resourceType: 'tool',
  },
  decider: {
    action: 'deciders:CreateDecision',
    resourceType: 'decider',
  },
  workflow: {
    action: 'tasks:CreateTask',
    resourceType: 'workflow',
    creates: 'task',
  },
  orchestration: {
    action: 'orchestrations:StartRun',
    resourceType: 'orchestration',
  },
  eval: {
    action: 'evaluations:RunEval',
    resourceType: 'eval',
  },
} as const satisfies Record<string, StartAction>;

export type StartableType = keyof typeof START_ACTIONS;

/** What starting the work of `type` named `id` acts on: the resource, or the collection it creates in. */
export const startTarget = (args: {
  type: StartableType;
  id: string;
}): { action: string; type: string; parent?: SrnParent; id?: string } => {
  const start: StartAction = START_ACTIONS[args.type];
  if (start.creates === undefined) {
    return { action: start.action, type: start.resourceType, id: args.id };
  }
  return {
    action: start.action,
    type: start.creates,
    parent: { type: start.resourceType, id: args.id },
  };
};

/** What starting the work of `type` named `id` asks, in the project that starts it. */
export const startCheck = async (args: {
  projectPublicId: string;
  type: StartableType;
  id: string;
}): Promise<{ action: string; resource: string }> => {
  const { action, type, parent, id } = startTarget(args);
  return {
    action,
    resource: await carriedResource({
      projectPublicId: args.projectPublicId,
      target: { resourceType: type, parent, resourceId: id },
    }),
  };
};

/** Whether `isAllowed` may start the work of `type` named `id`. */
export const mayStart = async (args: {
  isAllowed: IsAllowedFn;
  projectPublicId: string;
  type: StartableType;
  id: string;
}): Promise<boolean> => {
  return args.isAllowed({
    projectPublicId: args.projectPublicId,
    ...(await startCheck(args)),
  });
};
