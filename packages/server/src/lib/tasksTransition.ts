import createDebug from 'debug';
import { db } from 'src/db';

import { DomainError, notFound } from '../errors';
import type { Transaction } from './dbTransaction';
import { claimIdempotencyKey } from './idempotencyClaim';
import { emitDependencyMoments } from './taskDependencyMoments';
import { emitTaskEvent } from './taskEvents';
import { appendTaskHistory } from './taskHistory';
import { freedByClose, unheldByClose } from './taskReadiness';
import {
  type ActiveDispatch,
  computeStallDeadline,
  dispatchOnEnter,
  findTaskInstance,
  mergeTaskPayload,
  presentTask,
  stateByName,
  type TaskInstance,
} from './tasks';
import { parkTransitionForApproval } from './tasksApprovalGate';
import { cancelDispatchOnExit } from './tasksCancelOnExit';
import { resolveDispatchAuthority } from './tasksDispatchAuthority';
import {
  assertAutomationHasProvenance,
  dispatchProvenance,
  nextChainDepth,
  type TransitionArgs,
} from './tasksTransitionArgs';
import { assertTransitionAllowed } from './tasksTransitionCheck';
import { findTransitionClaim } from './tasksTransitionIdempotency';
import { resolveTaskDefinition } from './taskWorkflowDefinition';
import { acceptStoredToolContextUpdate } from './toolContextCarrier';
import { parseWorkAuthority, storedAuthority } from './workAuthority';
import type { WorkflowState, WorkflowTransition } from './workflowsValidation';

const log = createDebug('naturali-engine:tasks');

// Re-validates the move against the committed, locked state, with the move's
// payload merged in first so the guard reads what the caller sent.
const resolveLockedTransition = async (args: {
  task: TaskInstance;
  transitionArgs: TransitionArgs;
  transitions: WorkflowTransition[];
  states: WorkflowState[];
  payloadSchema: unknown;
  transaction: Transaction;
}): Promise<WorkflowTransition> => {
  const { task, transitionArgs: a, transitions } = args;
  const transition = transitions.find((t) => {
    return t.name === a.transition;
  })!;
  if (a.payload) {
    task.payload = mergeTaskPayload({
      stored: task.payload as Record<string, unknown> | null,
      patch: a.payload,
      payloadSchema: args.payloadSchema,
    });
  }
  await assertTransitionAllowed({
    task,
    transaction: args.transaction,
    transition,
    transitions,
    states: args.states,
    principal: a.principal,
  });
  return transition;
};

// Under the lock, so a retry racing its original waits for it and replays
// rather than being refused by the state the original moved to.
const claimedUnderLock = async (args: {
  task: TaskInstance;
  transitionArgs: TransitionArgs;
  transaction: Transaction;
}): Promise<boolean> => {
  const claim = args.transitionArgs.idempotency;
  if (!claim) return false;
  return findTransitionClaim({
    taskId: args.task.id as number,
    taskPublicId: args.task.publicId,
    claim,
    transaction: args.transaction,
  });
};

/**
 * Appends the move's history row and answers which dependents it frees and
 * which dependencies it releases: any close frees what the task held and
 * releases what it waited on, a cancellation included.
 */
const recordMove = async (args: {
  taskId: number;
  fromState: string;
  transition: WorkflowTransition;
  transitionArgs: TransitionArgs;
  closed: boolean;
  transaction: Transaction;
}): Promise<{ freed: number[]; unheld: number[] }> => {
  const a = args.transitionArgs;
  assertAutomationHasProvenance({
    transitionArgs: a,
    transitionName: args.transition.name,
  });
  await appendTaskHistory({
    row: {
      taskId: args.taskId,
      fromState: args.fromState,
      toState: args.transition.to,
      transition: args.transition.name,
      principalType: a.principal.kind,
      principalId: a.principal.id,
      ...dispatchProvenance(a),
      note: a.note ?? null,
      idempotencyKey: a.idempotency?.key ?? null,
      idempotencyDigest: a.idempotency?.digest ?? null,
    },
    actsFor: a.principal.actsFor,
    transaction: args.transaction,
  });
  if (!args.closed) return { freed: [], unheld: [] };
  const freed = await freedByClose({
    taskId: args.taskId,
    transaction: args.transaction,
  });
  // After every row lock: `unheldByClose` serializes on advisory locks.
  const unheld = await unheldByClose({
    taskId: args.taskId,
    transaction: args.transaction,
  });
  return { freed, unheld };
};

/** Applies the move to the locked row; answers whether it closed the task. */
const moveTaskRow = (args: {
  task: TaskInstance;
  transition: WorkflowTransition;
  states: WorkflowState[];
  chainDepth: number;
  toolContext: Record<string, string> | null | undefined;
  authority: object | null;
}): boolean => {
  const { task, transition, states, chainDepth } = args;
  const toStateDef = stateByName({ states, name: transition.to });
  const closed = toStateDef?.terminal === true;
  const enteredStateAt = new Date();
  task.state = transition.to;
  task.status = closed ? 'closed' : 'open';
  task.enteredStateAt = enteredStateAt;
  // Entering a new state clears the prior dispatch provenance; the new state's
  // on_enter (if any) sets it again.
  task.activeDispatch = null;
  task.automationStatus = null;
  task.automationChainDepth = chainDepth;
  // The gate (if any) is discharged by this move; clear it. Re-arm the stall
  // sweeper for the new state.
  task.pendingTransition = null;
  task.pendingApprovalId = null;
  // Last writer wins, and a terminal move scrubs: a closed task can never
  // dispatch again, so keeping the bag would only park a credential at rest.
  if (closed) {
    task.toolContext = null;
  } else if (args.toolContext !== undefined) {
    task.toolContext = args.toolContext;
  }
  task.authority = closed ? null : args.authority;
  task.stallDeadlineAt =
    closed || !toStateDef
      ? null
      : computeStallDeadline({ state: toStateDef, enteredStateAt });
  return closed;
};

// Runs the atomic state change under a row lock: re-reads the committed state,
// re-validates the transition against it, evaluates the guard, applies the move,
// and appends the history record. Returns what the post-commit steps need.
const performTransitionTxn = async (args: {
  transitionArgs: TransitionArgs;
  transitions: WorkflowTransition[];
  states: WorkflowState[];
  payloadSchema: unknown;
  /**
   * The already-sanitized bag to persist, or `undefined` to leave the stored one
   * alone. Sanitized by the caller so an invalid key is a rejected write rather
   * than a throw from inside the locked transaction.
   */
  toolContext: Record<string, string> | null | undefined;
  /** The stored authority the task's next dispatches run under. */
  authority: object | null;
}): Promise<
  | { replayed: true }
  | {
      replayed: false;
      previousDispatch: ActiveDispatch | null;
      toState: string;
      closed: boolean;
      freed: number[];
      unheld: number[];
      chainDepth: number;
    }
> => {
  const { transitionArgs: a } = args;
  return db.sequelize.transaction(async (t) => {
    const task = (await db.Task.findOne({
      where: { publicId: a.id },
      transaction: t,
      lock: t.LOCK.UPDATE,
    })) as TaskInstance;

    if (await claimedUnderLock({ task, transitionArgs: a, transaction: t })) {
      return { replayed: true as const };
    }

    const transition = await resolveLockedTransition({
      ...args,
      task,
      transaction: t,
    });

    // Before any mutation: a refused chain hop must leave the task exactly where
    // it was, with its dispatch provenance intact for whoever comes to look.
    const chainDepth = nextChainDepth({
      task,
      transitionArgs: a,
      transitionName: transition.name,
    });

    const fromState = task.state;
    const previousDispatch = task.activeDispatch as ActiveDispatch | null;
    const closed = moveTaskRow({ ...args, task, transition, chainDepth });
    await task.save({ transaction: t });

    const { freed, unheld } = await recordMove({
      taskId: task.id as number,
      fromState,
      transition,
      transitionArgs: a,
      closed,
      transaction: t,
    });

    return {
      replayed: false as const,
      previousDispatch,
      toState: transition.to,
      closed,
      freed,
      unheld,
      chainDepth,
    };
  });
};

const currentTask = async (id: string) => {
  return presentTask({ task: (await findTaskInstance({ id }))! });
};

const applyTransition = async (input: {
  args: TransitionArgs;
  loaded: TaskInstance;
  definition: WorkflowTransition;
  states: WorkflowState[];
  transitions: WorkflowTransition[];
  payloadSchema: unknown;
}) => {
  const { args, loaded, definition, states, transitions, payloadSchema } =
    input;
  const projectId = loaded.projectId as number;

  // Accepted before anything is claimed or locked: a key that could not become
  // a header must be a rejected write the caller is still listening for, not a
  // throw from inside the transaction (or after the approval gate is claimed).
  const toolContext = await acceptStoredToolContextUpdate({
    toolContext: args.toolContext,
    secretRefs: 'verbatim',
  });

  // A `requires_approval` transition parks as an ApprovalItem unless fired by
  // the `approval` principal, i.e. the resolution re-firing it — so guards are
  // re-evaluated against the state committed at resolution time.
  if (
    definition.requiresApproval === true &&
    args.principal.kind !== 'approval'
  ) {
    return parkTransitionForApproval({
      task: loaded,
      transition: definition,
      // The gate re-checks validity against the same pinned machine this
      // transition was resolved from, never the live workflow row.
      transitions,
      states,
      principal: args.principal,
      note: args.note ?? null,
      // A pause, not a cancellation: the requester's context is persisted so
      // the dispatch that runs on resolution — under the `approval` principal,
      // which supplies none — still carries the credential the move used.
      toolContext,
      idempotency: args.idempotency,
      payload: args.payload,
      payloadSchema,
    });
  }

  const result = await performTransitionTxn({
    transitionArgs: args,
    transitions,
    states,
    payloadSchema,
    toolContext,
    authority: await storedAuthority({
      authority: await resolveDispatchAuthority({ args, task: loaded }),
      projectId,
    }),
  });
  if (result.replayed) return currentTask(args.id);

  await cancelDispatchOnExit({
    previous: result.previousDispatch,
    projectId,
  });

  const updated = await findTaskInstance({ id: args.id });
  const mapped = await presentTask({ task: updated! });

  await emitTaskEvent({
    type: 'tasks.transitioned',
    projectId,
    task: mapped,
    facts: { transition: args.transition, from_state: loaded.state },
  });
  if (result.closed) {
    await emitTaskEvent({ type: 'tasks.closed', projectId, task: mapped });
  }
  await emitDependencyMoments({
    freed: result.freed,
    unheld: result.unheld,
    projectId,
    cause: { task_id: args.id, state: result.toState },
    chainDepth: result.chainDepth,
  });

  const toStateDef = stateByName({ states, name: result.toState });
  if (toStateDef) {
    dispatchOnEnter({
      taskPublicId: args.id,
      projectId,
      state: toStateDef,
      authority: parseWorkAuthority(updated!.authority),
    });
  }

  return mapped;
};

/**
 * The single path every task state change routes through — human, API,
 * automation outcome, approval resolution. Validates the transition exists,
 * applies it atomically under a row lock (guards enforced, history appended),
 * cancels any dispatch the task is leaving, emits events, and fires the new
 * state's on_enter automation.
 */
export const transitionTask = async (args: TransitionArgs) => {
  log(
    'transitionTask: id=%s transition=%s principal=%s',
    args.id,
    args.transition,
    args.principal.kind
  );

  const loaded = await findTaskInstance({ id: args.id });
  if (!loaded) {
    throw notFound({ noun: 'Task', id: args.id, code: 'TASK_NOT_FOUND' });
  }
  // The machine the task entered on, not the one the workflow holds now.
  const { states, transitions, payloadSchema } = await resolveTaskDefinition({
    task: loaded,
    workflow: loaded.workflow!,
  });

  // The transition must exist in the definition at all (else 400 NOT_FOUND).
  const definition = transitions.find((t) => {
    return t.name === args.transition;
  });
  if (!definition) {
    throw new DomainError(
      'TASK_TRANSITION_NOT_FOUND',
      `Transition '${args.transition}' does not exist in this workflow.`,
      { transition: args.transition }
    );
  }

  const apply = () => {
    return applyTransition({
      args,
      loaded,
      definition,
      states,
      transitions,
      payloadSchema,
    });
  };
  const claim = args.idempotency;
  if (!claim) return apply();

  const claimed = await claimIdempotencyKey({
    replay: async () => {
      const found = await findTransitionClaim({
        taskId: loaded.id as number,
        taskPublicId: args.id,
        claim,
      });
      return found ? currentTask(args.id) : null;
    },
    create: apply,
  });
  return 'created' in claimed ? claimed.created : claimed.replayed;
};
