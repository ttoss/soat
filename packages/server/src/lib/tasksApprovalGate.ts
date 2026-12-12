import createDebug from 'debug';
import { db } from 'src/db';

import { DomainError } from '../errors';
import {
  type ApprovalResumeHandler,
  type DecisionOutput,
  type HeldApproval,
  openApprovalDecision,
  registerApprovalResumeHandler,
} from './decisionApprovals';
import { emitTaskEvent } from './taskEvents';
import { appendTaskHistory } from './taskHistory';
import {
  findTaskInstance,
  type MappedTask,
  mergeTaskPayload,
  presentTask,
  type TaskInstance,
  type TaskPrincipal,
  transitionTask,
} from './tasks';
import { assertTransitionAllowed } from './tasksTransitionCheck';
import type { TransitionIdempotency } from './tasksTransitionIdempotency';
import type { WorkflowState, WorkflowTransition } from './workflowsValidation';

const log = createDebug('naturali-engine:tasks');

// Long enough for a human queue, but bounded so a gate can never park a task
// forever. The workflow schema has no per-transition override.
const DEFAULT_APPROVAL_EXPIRES_IN_SECONDS = 24 * 60 * 60;

// The approved move can no longer be applied — its guard now rejects it, or a
// concurrent change invalidated it. Both are surfaced, never silently dropped.
const REJECTION_CODES: ReadonlySet<string> = new Set([
  'TASK_GUARD_REJECTED',
  'TASK_PAYLOAD_INVALID',
  'TASK_STATE_FULL',
  'TASK_TRANSITION_CONFLICT',
]);

// Opens the gate's approval decision, rolling the claim back on failure so the
// task is never left parked with nothing behind the gate.
const emitGateApproval = async (args: {
  taskPublicId: string;
  projectId: number;
  transition: WorkflowTransition;
  note: string | null;
  /**
   * The `tool_context` the task held before the claim, restored alongside the
   * claim itself. The park is what stores the requester's bag, so a park
   * that does not survive must not leave it behind for the next dispatch — which
   * would run a later, unrelated move's work with this requester's credential.
   */
  previousToolContext: Record<string, string> | null;
  idempotency?: TransitionIdempotency;
  payload?: Record<string, unknown>;
}): Promise<HeldApproval> => {
  const base = `Transition '${args.transition.name}' on task '${args.taskPublicId}' requires approval before it can move to '${args.transition.to}'.`;
  try {
    return await openApprovalDecision({
      projectId: args.projectId,
      source: {
        type: 'task',
        id: args.taskPublicId,
        transition: args.transition.name,
      },
      proposedAction: null,
      reasoning: args.note ? `${base} Requester note: ${args.note}` : base,
      expiresInSeconds: DEFAULT_APPROVAL_EXPIRES_IN_SECONDS,
      idempotencyKey: args.idempotency?.key ?? null,
      idempotencyDigest: args.idempotency?.digest ?? null,
      taskPayload: args.payload ?? null,
    });
  } catch (error) {
    await db.Task.update(
      { pendingTransition: null, toolContext: args.previousToolContext },
      {
        where: {
          publicId: args.taskPublicId,
          pendingTransition: args.transition.name,
          pendingApprovalId: null,
        },
      }
    );
    throw error;
  }
};

/**
 * Parks a `requires_approval` transition instead of applying it: claims the
 * task's single approval gate atomically, opens a decision with a `task`
 * source, and links it back to the task. The task keeps its current state and
 * exposes `pending_transition` and `pending_decision_id` until it settles.
 * Guards are **not** evaluated here — they re-run when the approved
 * transition fires at resolution time, so a gate can be filed before the payload
 * that satisfies its guard is set.
 */
export const parkTransitionForApproval = async (args: {
  task: TaskInstance;
  transition: WorkflowTransition;
  /**
   * The transitions of the version the task is pinned to, resolved by
   * the caller. Taking them as an argument rather than reading
   * `task.workflow.transitions` is what keeps the gate on the same machine the
   * transition was validated against a moment earlier.
   */
  transitions: WorkflowTransition[];
  /** The states of that version. */
  states: WorkflowState[];
  /** Who fired the move; never `approval`, which applies rather than parks. */
  principal: TaskPrincipal;
  note: string | null;
  /**
   * The sanitized `tool_context` this move supplied, or `undefined` to keep the
   * task's stored bag. Written as part of the same guarded claim that
   * takes the gate, so the bag and the pending transition it belongs to are
   * never half-applied.
   */
  toolContext?: Record<string, string> | null;
  /** Held by the gate's decision, since a park writes no history row. */
  idempotency?: TransitionIdempotency;
  /**
   * Held by the gate's decision and merged when an approval fires the move,
   * so a rejected or expired gate writes none of it.
   */
  payload?: Record<string, unknown>;
  payloadSchema: unknown;
}): Promise<MappedTask> => {
  const { task, transition, transitions } = args;
  const taskPublicId = task.publicId;
  log(
    'parkTransitionForApproval: task=%s transition=%s',
    taskPublicId,
    transition.name
  );

  // A fast, clear error before the atomic claim, which is the authority under
  // contention.
  await assertTransitionAllowed({
    task,
    transition,
    transitions,
    states: args.states,
    principal: args.principal,
  });
  // Refused before parking; re-validated against the payload committed when
  // the approval fires.
  if (args.payload) {
    mergeTaskPayload({
      stored: task.payload as Record<string, unknown> | null,
      patch: args.payload,
      payloadSchema: args.payloadSchema,
    });
  }

  // Atomically claim the gate: at most one pending transition per task, and only
  // while it is still open and in the from-state we validated. A concurrent park
  // (or any transition) loses the guarded UPDATE and gets a conflict.
  const [claimed] = await db.Task.update(
    {
      pendingTransition: transition.name,
      ...(args.toolContext === undefined
        ? {}
        : { toolContext: args.toolContext }),
    },
    {
      where: {
        publicId: taskPublicId,
        status: 'open',
        state: task.state,
        pendingTransition: null,
      },
    }
  );
  if (claimed === 0) {
    throw new DomainError(
      'TASK_TRANSITION_CONFLICT',
      `Task '${taskPublicId}' could not be parked for approval — it moved, closed, or already has a pending transition.`
    );
  }

  const item = await emitGateApproval({
    taskPublicId,
    projectId: task.projectId as number,
    transition,
    note: args.note,
    previousToolContext: task.toolContext,
    idempotency: args.idempotency,
    payload: args.payload,
  });

  await db.Task.update(
    { pendingApprovalId: item.id },
    { where: { publicId: taskPublicId, pendingTransition: transition.name } }
  );
  log(
    'parkTransitionForApproval: parked task=%s decision=%s',
    taskPublicId,
    item.id
  );

  const refreshed = await findTaskInstance({ id: taskPublicId });
  return presentTask({ task: refreshed! });
};

// Clears the gate for exactly the decision that settled (guarded on
// `pendingApprovalId`), so a superseding gate is never clobbered and repeated
// settlement callbacks are idempotent.
const clearGate = async (args: {
  taskPublicId: string;
  decisionId: string;
}): Promise<void> => {
  await db.Task.update(
    { pendingTransition: null, pendingApprovalId: null },
    {
      where: {
        publicId: args.taskPublicId,
        pendingApprovalId: args.decisionId,
      },
    }
  );
};

// Appends the terminal (rejected/expired) outcome to the task's audited history.
// The task did not move, so from/to are the current state and `transition` is
// null — the row is a note, not a move.
const appendResolutionNote = async (args: {
  taskPublicId: string;
  decision: 'rejected' | 'expired';
  resolvedBy: string | null;
  reason: string | null;
}): Promise<void> => {
  const task = await db.Task.findOne({
    where: { publicId: args.taskPublicId },
  });
  if (!task) return;
  const note =
    args.decision === 'rejected'
      ? `Approval rejected${args.reason ? `: ${args.reason}` : ''}. Transition not applied.`
      : 'Approval expired before a decision; transition not applied.';
  await appendTaskHistory({
    row: {
      taskId: task.id as number,
      fromState: task.state,
      toState: task.state,
      transition: null,
      principalType: 'approval',
      principalId: args.resolvedBy,
      generationId: null,
      orchestrationRunId: null,
      note,
    },
    actsFor: null,
  });
};

// Guards re-run against the committed state, and a now-invalid move is
// surfaced rather than leaving the task parked against a resolved approval.
const applyApprovedTransition = async (args: {
  item: HeldApproval;
  decision: DecisionOutput;
}): Promise<void> => {
  const { item, decision } = args;
  if (!item.taskId || !item.taskTransition) return;

  // Only fire while this item is still the task's active gate (a superseding
  // move or a competing resolution may have cleared it first).
  const task = await db.Task.findOne({ where: { publicId: item.taskId } });
  if (!task || task.pendingApprovalId !== item.id) return;

  const payload = item.taskPayload ?? undefined;

  try {
    await transitionTask({
      id: item.taskId,
      transition: item.taskTransition,
      principal: {
        kind: 'approval',
        id: decision.resolvedByPrincipalId,
        actsFor: null,
      },
      note: `Approved via decision ${item.id}.`,
      payload,
    });
  } catch (error) {
    if (error instanceof DomainError && REJECTION_CODES.has(error.code)) {
      log(
        'applyApprovedTransition: transition=%s rejected (%s) task=%s',
        item.taskTransition,
        error.code,
        item.taskId
      );
      await clearGate({ taskPublicId: item.taskId, decisionId: item.id });
      const refreshed = await findTaskInstance({ id: item.taskId });
      if (refreshed) {
        await emitTaskEvent({
          type: 'tasks.approval_failed',
          projectId: refreshed.projectId as number,
          task: await presentTask({ task: refreshed }),
          facts: {
            transition: item.taskTransition,
            error_code: error.code,
          },
        });
      }
      return;
    }
    throw error;
  }
};

/**
 * The task-transition producer's resumption callback. Registered alongside the
 * orchestration and tool-call handlers; each guards on `sourceType` so only
 * its own decisions are handled. On approval it fires the gated transition; on
 * rejection or expiry it clears the gate and records the outcome in history.
 */
export const resumeTaskTransitionApproval: ApprovalResumeHandler = async ({
  item,
  decision,
}) => {
  if (item.sourceType !== 'task' || !item.taskId) return;

  if (decision.decision === 'approved') {
    await applyApprovedTransition({ item, decision });
    return;
  }

  await clearGate({ taskPublicId: item.taskId, decisionId: item.id });
  await appendResolutionNote({
    taskPublicId: item.taskId,
    decision: decision.decision,
    resolvedBy: decision.resolvedByPrincipalId,
    reason: decision.reason,
  });
};

registerApprovalResumeHandler(resumeTaskTransitionApproval);
