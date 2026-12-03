import type { IsAllowedFn } from '../middleware/authProjectResolvers';
import { carriedResource } from './carriedResource';
import type { SrnParent } from './srnNames';
import { TASK_CREATE_ACTION, TASK_TRANSITION_ACTION } from './taskChecks';

type StartAction = {
  action: string;
  /** The type of the resource started, named by the start's id. */
  resourceType: string;
  /** The child type a start creates under it, checked on that collection. */
  creates?: string;
  /** The child type a trigger's firing moves under it, checked on that collection. */
  moves?: string;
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
    action: TASK_CREATE_ACTION,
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

/**
 * What a trigger's firing does where that is not starting its target: a
 * workflow target moves the workflow's tasks and opens none.
 */
const FIRING_ACTIONS: Partial<Record<StartableType, StartAction>> = {
  workflow: {
    action: TASK_TRANSITION_ACTION,
    resourceType: 'workflow',
    moves: 'task',
  },
};

/**
 * A start of `type` named `id`; `firing` when a trigger's firing does it.
 * `context` holds the action keys its action declares (`taskChecks.ts`); a
 * policy conditioned on one refuses a start that carries none.
 */
type StartRef = {
  type: StartableType;
  id: string;
  firing?: boolean;
  context?: Record<string, string>;
};

/** What starting the work of `type` named `id` acts on: the resource, or the collection it creates in or moves. */
export const startTarget = (
  args: StartRef
): { action: string; type: string; parent?: SrnParent; id?: string } => {
  const start: StartAction =
    (args.firing ? FIRING_ACTIONS[args.type] : undefined) ??
    START_ACTIONS[args.type];
  const child = start.creates ?? start.moves;
  if (child === undefined) {
    return { action: start.action, type: start.resourceType, id: args.id };
  }
  return {
    action: start.action,
    type: child,
    parent: { type: start.resourceType, id: args.id },
  };
};

/** What starting the work of `type` named `id` asks, in the project that starts it. */
export const startCheck = async (
  args: StartRef & { projectPublicId: string }
): Promise<{
  action: string;
  resource: string;
  context: Record<string, string>;
}> => {
  const { action, type, parent, id } = startTarget(args);
  return {
    action,
    resource: await carriedResource({
      projectPublicId: args.projectPublicId,
      target: { resourceType: type, parent, resourceId: id },
    }),
    context: args.context ?? {},
  };
};

/** Whether `isAllowed` may start the work of `type` named `id`. */
export const mayStart = async (
  args: StartRef & { isAllowed: IsAllowedFn; projectPublicId: string }
): Promise<boolean> => {
  return args.isAllowed({
    projectPublicId: args.projectPublicId,
    ...(await startCheck(args)),
  });
};
