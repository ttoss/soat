import createDebug from 'debug';

import { DomainError, notFound } from '../errors';
import { AUTHORIZATION_DENIAL_CODE } from './authorizationDenial';
import type { Transaction } from './dbTransaction';
import { evaluateLogic } from './jsonLogicMapping';
import { type Page, pageOf } from './pagination';
import { taskExpressionContext } from './taskExpressionContext';
import { readinessOfTask, type TaskReadiness } from './taskReadiness';
import {
  findTaskInstance,
  stateByName,
  type TaskInstance,
  type TaskPrincipal,
} from './tasks';
import { stateCapacityRefusal } from './tasksStateCapacity';
import { mergeTaskPayload } from './tasksUpdate';
import { resolveTaskDefinition } from './taskWorkflowDefinition';
import type { FireOnMoment } from './workflowsTypes';
import {
  findValidTransition,
  type WorkflowState,
  type WorkflowTransition,
} from './workflowsValidation';

const log = createDebug('naturali-engine:tasks');

const guardRejection = (args: {
  transition: WorkflowTransition;
  task: TaskInstance;
  readiness: TaskReadiness;
  principal: TaskPrincipal;
}): DomainError | null => {
  if (args.transition.guard == null) return null;
  const ok = Boolean(
    evaluateLogic(args.transition.guard, {
      task: taskExpressionContext({
        task: args.task,
        readiness: args.readiness,
      }),
      transition: { name: args.transition.name },
      principal: { kind: args.principal.kind, id: args.principal.id },
    })
  );
  if (ok) return null;
  return new DomainError(
    'TASK_GUARD_REJECTED',
    `The guard for transition '${args.transition.name}' rejected this move.`,
    { transition: args.transition.name }
  );
};

/**
 * Why firing `transition` on `task` as `principal` would be refused, or `null`
 * when it would be accepted. The one decision behind the write, the approval
 * park and the transition list, so the three cannot disagree.
 *
 * A `requires_approval` transition fired by anyone but `approval` parks rather
 * than moves, and the park defers the guard and the target's `max_tasks` to
 * resolution time.
 */
const transitionRefusal = async (args: {
  task: TaskInstance;
  readiness: TaskReadiness;
  transition: WorkflowTransition;
  transitions: WorkflowTransition[];
  states: WorkflowState[];
  principal: TaskPrincipal;
  /** Given, the target's `max_tasks` is counted under its lock. */
  transaction?: Transaction;
}): Promise<DomainError | null> => {
  const { task, transition, principal } = args;
  if (task.status === 'closed') {
    return new DomainError(
      'TASK_TRANSITION_CONFLICT',
      `Task '${task.publicId}' is closed and can no longer transition.`
    );
  }
  // A pending gate is a true park: only the `approval` principal, firing the
  // gated transition, moves the task out from under it.
  if (task.pendingTransition && principal.kind !== 'approval') {
    return new DomainError(
      'TASK_TRANSITION_CONFLICT',
      `Task '${task.publicId}' has transition '${task.pendingTransition}' pending approval.`,
      { pending_transition: task.pendingTransition }
    );
  }
  const valid = findValidTransition({
    transitions: args.transitions,
    name: transition.name,
    fromState: task.state,
  });
  if (!valid) {
    return new DomainError(
      'TASK_TRANSITION_CONFLICT',
      `Transition '${transition.name}' is not valid from state '${task.state}'.`,
      { transition: transition.name, from_state: task.state }
    );
  }
  const parks =
    valid.requiresApproval === true && principal.kind !== 'approval';
  if (parks) return null;
  const rejected = guardRejection({
    transition: valid,
    task,
    readiness: args.readiness,
    principal,
  });
  if (rejected) return rejected;
  const target = stateByName({ states: args.states, name: valid.to });
  if (!target) return null;
  return stateCapacityRefusal({
    workflowDbId: task.workflowId as number,
    state: target,
    taskId: task.id as number,
    transaction: args.transaction,
  });
};

export const assertTransitionAllowed = async (args: {
  task: TaskInstance;
  transition: WorkflowTransition;
  transitions: WorkflowTransition[];
  states: WorkflowState[];
  principal: TaskPrincipal;
  transaction?: Transaction;
}): Promise<void> => {
  const refusal = await transitionRefusal({
    ...args,
    readiness: await readinessOfTask({
      taskId: args.task.id as number,
      transaction: args.transaction,
    }),
  });
  if (refusal) throw refusal;
};

export type TransitionOption = {
  name: string;
  to: string;
  requires_approval: boolean;
  fire_on: FireOnMoment | null;
  allowed: boolean;
  error_code: string | null;
};

const optionOf = (args: {
  transition: WorkflowTransition;
  refusal: DomainError | null;
}): TransitionOption => {
  return {
    name: args.transition.name,
    to: args.transition.to,
    requires_approval: args.transition.requiresApproval === true,
    fire_on: args.transition.fireOn ?? null,
    allowed: args.refusal === null,
    error_code: args.refusal?.code ?? null,
  };
};

/** The answer for a transition the caller's policies do not let it fire. */
const forbiddenOption = (args: {
  transition: WorkflowTransition;
}): TransitionOption => {
  return {
    ...optionOf({ transition: args.transition, refusal: null }),
    allowed: false,
    error_code: AUTHORIZATION_DENIAL_CODE,
  };
};

const loadTaskDefinition = async (args: { id: string }) => {
  const task = await findTaskInstance({ id: args.id });
  if (!task) {
    throw notFound({ noun: 'Task', id: args.id, code: 'TASK_NOT_FOUND' });
  }
  const definition = await resolveTaskDefinition({
    task,
    workflow: task.workflow!,
  });
  return { task, ...definition };
};

/**
 * Every transition of the task's pinned machine with what firing it as
 * `principal` would answer now: `FORBIDDEN` where `mayFire` refuses it, as the
 * fire's own check would. Advisory: the fire re-validates under the lock.
 */
export const listTaskTransitions = async (args: {
  id: string;
  principal: TaskPrincipal;
  mayFire: (transition: string) => Promise<boolean>;
  limit?: number;
  cursor?: string;
}): Promise<Page<TransitionOption>> => {
  log('listTaskTransitions: id=%s principal=%s', args.id, args.principal.kind);
  const { task, transitions, states } = await loadTaskDefinition(args);
  const page = pageOf({
    items: transitions,
    limit: args.limit,
    cursor: args.cursor,
    filters: { id: args.id },
  });
  const readiness = await readinessOfTask({ taskId: task.id as number });
  const data = await Promise.all(
    page.data.map(async (transition) => {
      if (!(await args.mayFire(transition.name))) {
        return forbiddenOption({ transition });
      }
      const refusal = await transitionRefusal({
        task,
        readiness,
        transition,
        transitions,
        states,
        principal: args.principal,
      });
      return optionOf({ transition, refusal });
    })
  );
  return { ...page, data };
};

const payloadRefusal = (args: {
  task: TaskInstance;
  payload: Record<string, unknown> | undefined;
  payloadSchema: unknown;
}): DomainError | null => {
  if (!args.payload) return null;
  try {
    args.task.payload = mergeTaskPayload({
      stored: args.task.payload as Record<string, unknown> | null,
      patch: args.payload,
      payloadSchema: args.payloadSchema,
    });
    return null;
  } catch (error) {
    if (error instanceof DomainError) return error;
    throw error;
  }
};

/**
 * What firing `transition` with `payload` as `principal` would answer now,
 * checked in the write's order: a move merges the payload before the guard, a
 * park checks the move before the payload. Advisory, and writes nothing.
 */
export const previewTaskTransition = async (args: {
  id: string;
  transition: string;
  payload?: Record<string, unknown>;
  principal: TaskPrincipal;
  mayFire: (transition: string) => Promise<boolean>;
}): Promise<TransitionOption> => {
  log('previewTaskTransition: id=%s transition=%s', args.id, args.transition);
  const { task, transitions, states, payloadSchema } =
    await loadTaskDefinition(args);
  const transition = transitions.find((t) => {
    return t.name === args.transition;
  });
  if (!transition) {
    throw new DomainError(
      'TASK_TRANSITION_NOT_FOUND',
      `Transition '${args.transition}' does not exist in this workflow.`,
      { transition: args.transition }
    );
  }
  if (!(await args.mayFire(transition.name))) {
    return forbiddenOption({ transition });
  }
  const readiness = await readinessOfTask({ taskId: task.id as number });
  const refusalOf = () => {
    return transitionRefusal({
      task,
      readiness,
      transition,
      transitions,
      states,
      principal: args.principal,
    });
  };
  const payloadOf = () => {
    return payloadRefusal({ task, payload: args.payload, payloadSchema });
  };
  const parks =
    transition.requiresApproval === true && args.principal.kind !== 'approval';
  const refusal = parks
    ? ((await refusalOf()) ?? payloadOf())
    : (payloadOf() ?? (await refusalOf()));
  return optionOf({ transition, refusal });
};
