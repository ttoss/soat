import { db } from 'src/db';

import { createTaskContext, TASK_CREATE_ACTION } from './taskChecks';
import { initialStateOf, type WorkflowState } from './workflowsValidation';

const initialStateName = async (
  workflowId: unknown
): Promise<string | undefined> => {
  if (typeof workflowId !== 'string') return undefined;
  const workflow = await db.Workflow.findOne({
    where: { publicId: workflowId },
    attributes: ['states'],
  });
  if (!workflow) return undefined;
  return initialStateOf(workflow.states as WorkflowState[]).name;
};

/**
 * What a create's project probe asks: `tasks:CreateTask` with the state the
 * task would enter, the named one else the workflow's initial state. A
 * workflow nothing names supplies no state; the create then answers `404`.
 */
export const createTaskProbe = async (args: {
  workflowId: unknown;
  state: unknown;
}): Promise<{ action: string; context: Record<string, string> }> => {
  const state =
    typeof args.state === 'string' && args.state.length > 0
      ? args.state
      : await initialStateName(args.workflowId);
  return {
    action: TASK_CREATE_ACTION,
    context: state === undefined ? {} : createTaskContext({ state }),
  };
};
