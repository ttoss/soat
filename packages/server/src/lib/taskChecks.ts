/**
 * The one place a task create or transition check is built: each carries the
 * action key its action declares in `permissions/tasks.json`, so a policy
 * conditioned on it is read at every site that fires or creates
 * (`tests/harness/taskChecks.test.mjs`).
 */
export const TASK_CREATE_ACTION = 'tasks:CreateTask';

export const TASK_TRANSITION_ACTION = 'tasks:TransitionTask';

const STATE_KEY = 'tasks:State';

const TRANSITION_KEY = 'tasks:Transition';

/** What a create's check carries: the state the task enters. */
export const createTaskContext = (args: {
  state: string;
}): Record<string, string> => {
  return { [STATE_KEY]: args.state };
};

/** What a transition's check carries: the transition fired. */
export const transitionContext = (args: {
  transition: string;
}): Record<string, string> => {
  return { [TRANSITION_KEY]: args.transition };
};

/**
 * What firing a workflow trigger carries: its `input.transition`, none when it
 * names none, which a conditioned grant then refuses.
 */
export const workflowFiringContext = (
  input: Record<string, unknown> | null | undefined
): Record<string, string> => {
  const transition = input?.transition;
  return typeof transition === 'string'
    ? transitionContext({ transition })
    : {};
};
