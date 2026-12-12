import createDebug from 'debug';
import { db } from 'src/db';

import { DomainError, notFound } from '../errors';
import type { ActsFor } from './actsFor';
import type { Transaction } from './dbTransaction';
import { claimIdempotencyKey } from './idempotencyClaim';
import { loggableError } from './loggableError';
import type { ResourceIncludes } from './modelIncludes';
import type { ActingPrincipalType, RecordedPrincipal } from './principals';
import { rowSrn } from './srnNames';
import { gateStart } from './startGate';
import { createTaskContext } from './taskChecks';
import { emitTaskEvent } from './taskEvents';
import { appendTaskHistory } from './taskHistory';
import { readinessOfTask, type TaskReadiness } from './taskReadiness';
import { runStateAutomation } from './tasksAutomation';
import {
  findCreatedTask,
  type TaskCreateIdempotency,
  taskIdempotencyColumns,
} from './tasksCreateIdempotency';
import { assertStateHasRoom } from './tasksStateCapacity';
import { acceptStoredToolContext } from './toolContextCarrier';
import { storedAuthority, type WorkAuthority } from './workAuthority';
import {
  initialStateOf,
  validatePayload,
  type WorkflowState,
} from './workflowsValidation';

export { getTaskHistory } from './taskHistory';
export { deleteTask } from './tasksDelete';
export { migrateTask } from './tasksMigrate';
export { transitionTask } from './tasksTransition';
export {
  listTaskTransitions,
  previewTaskTransition,
} from './tasksTransitionCheck';
export { mergeTaskPayload, updateTask } from './tasksUpdate';

const log = createDebug('naturali-engine:tasks');

/**
 * Who moved a task. `principal`, not `actor`: the ids here come from Users and
 * API Keys, never from the Actors module. `automation` and `approval` are the
 * engine's own system principals.
 */
export type TaskPrincipalKind = ActingPrincipalType | 'automation' | 'approval';

export type TaskPrincipal = {
  kind: TaskPrincipalKind;
  /**
   * The principal's public id (`user_…` / `key_…`), or null when there is no
   * principal behind the move. Always null for `automation` — a generation or
   * orchestration run is a *cause*, and it is recorded as such in
   * `generationId` / `orchestrationRunId`.
   */
  id: string | null;
  /** Whom the principal moved the task for: `actsForOf` its request. */
  actsFor: ActsFor | null;
};

/** A task principal as a record names it, for `principalColumns`. */
export const recordedTaskPrincipal = (
  principal: TaskPrincipal
): RecordedPrincipal => {
  return {
    principalType: principal.kind,
    principalId: principal.id,
    actsFor: principal.actsFor,
  };
};

export type ActiveDispatch = {
  /**
   * What the state dispatched. `tool_call` (a `kind: tool` dispatch) always
   * carries a null `id`: a direct tool call leaves no addressable record the
   * way a generation or a run does.
   */
  kind: 'generation' | 'orchestration_run' | 'tool_call';
  id: string | null;
  status: string;
  /**
   * 1-based attempt number, present only while a state's `on_enter.retry`
   * policy is in effect — so a dispatch with no retry keeps exactly the shape it
   * had before retries existed.
   */
  attempt?: number;
  /**
   * When a running `tool_call` attempt started: the record the reconciler
   * reads to find a call interrupted with no recorded result.
   */
  started_at?: string;
};

export type TaskInstance = InstanceType<(typeof db)['Task']> & {
  project?: InstanceType<(typeof db)['Project']>;
  workflow?: InstanceType<(typeof db)['Workflow']>;
};

/**
 * The task as every read answers it. `readiness` is required, so no read can
 * answer a task without it; {@link presentTask} computes it.
 */
export const mapTask = (args: {
  task: TaskInstance;
  readiness: TaskReadiness;
}) => {
  const instance = args.task;
  return {
    id: instance.publicId,
    srn: rowSrn({
      type: 'task',
      row: instance,
      parent: { type: 'workflow', row: instance.workflow },
    }),
    project_id: instance.project?.publicId,
    workflow_id: instance.workflow?.publicId,
    workflow_version: instance.workflowVersion,
    title: instance.title,
    state: instance.state,
    status: instance.status,
    payload: instance.payload,
    metadata: instance.metadata ?? undefined,
    last_result: instance.lastResult ?? null,
    assignee: instance.assignee,
    priority: instance.priority ?? null,
    hold_until: instance.holdUntil ?? null,
    hold_reason: instance.holdReason ?? null,
    active_dispatch: instance.activeDispatch,
    automation_status: instance.automationStatus,
    pause_requested_at: instance.pauseRequestedAt,
    pause_reason: instance.pauseReason,
    automation_chain_depth: instance.automationChainDepth ?? 0,
    pending_transition: instance.pendingTransition,
    pending_decision_id: instance.pendingApprovalId ?? null,
    readiness: args.readiness,
    entered_state_at: instance.enteredStateAt,
    created_at: instance.createdAt,
    updated_at: instance.updatedAt,
  };
};

export type MappedTask = ReturnType<typeof mapTask>;

/**
 * The wall-clock instant a task in `state` becomes stalled, or `null` when the
 * state declares no positive `stalled_after`. Computed from the state-entry
 * timestamp so the stall sweeper can select due tasks with a single indexed
 * range query rather than scanning every open task.
 */
export const computeStallDeadline = (args: {
  state: WorkflowState;
  enteredStateAt: Date;
}): Date | null => {
  const seconds = args.state.stalledAfter;
  if (typeof seconds !== 'number' || seconds <= 0) return null;
  return new Date(args.enteredStateAt.getTime() + seconds * 1000);
};

export const taskIncludes = (): ResourceIncludes => {
  return [
    { model: db.Project, as: 'project' },
    { model: db.Workflow, as: 'workflow' },
  ];
};

/**
 * A task row read without its project and workflow, loaded with them: an
 * event names a task under its workflow, and drops one it cannot place.
 */
const withAssociations = async (args: {
  task: TaskInstance;
  transaction?: Transaction;
}): Promise<TaskInstance> => {
  if (args.task.project && args.task.workflow) return args.task;
  const loaded = (await db.Task.findByPk(args.task.id as number, {
    include: taskIncludes(),
    transaction: args.transaction,
  })) as TaskInstance | null;
  return loaded ?? args.task;
};

export const presentTask = async (args: {
  task: TaskInstance;
  transaction?: Transaction;
}): Promise<MappedTask> => {
  return mapTask({
    task: await withAssociations(args),
    readiness: await readinessOfTask({
      taskId: args.task.id as number,
      transaction: args.transaction,
    }),
  });
};

export const findTaskInstance = async (args: {
  id: string;
}): Promise<TaskInstance | null> => {
  return (await db.Task.findOne({
    where: { publicId: args.id },
    include: taskIncludes(),
  })) as TaskInstance | null;
};

export const findTask = async (args: { id: string }) => {
  const task = await findTaskInstance({ id: args.id });
  return task ? presentTask({ task }) : null;
};

export const getTask = async (args: { id: string }) => {
  const task = await findTask({ id: args.id });
  if (!task) {
    throw notFound({ noun: 'Task', id: args.id, code: 'TASK_NOT_FOUND' });
  }
  return task;
};

// ── Definition helpers ────────────────────────────────────────────────────────

export const stateByName = (args: {
  states: WorkflowState[];
  name: string;
}): WorkflowState | undefined => {
  return args.states.find((s) => {
    return s.name === args.name;
  });
};

// Dispatch is fire-and-forget, but this lets callers needing determinism —
// tests, a graceful shutdown — drain the trailing writes via
// `flushTaskAutomations` rather than leaving them in flight past teardown.
const pendingAutomations = new Set<Promise<void>>();

/**
 * Awaits every currently-pending on_enter automation, transitively: routing an
 * automation outcome can enter a new automated state, so it loops until the set
 * drains. Used by tests to avoid worker-teardown leaks from detached dispatch.
 */
export const flushTaskAutomations = async (): Promise<void> => {
  while (pendingAutomations.size > 0) {
    await Promise.allSettled([...pendingAutomations]);
  }
};

/** Kicks off a state's on_enter automation in the background, if any. */
export const dispatchOnEnter = (args: {
  taskPublicId: string;
  projectId: number;
  state: WorkflowState;
  // A task dispatch is request-less: it runs under the task's stored authority.
  authority: WorkAuthority | null;
}): void => {
  if (!args.state.onEnter || args.state.kind === 'human') return;
  const promise = runStateAutomation({
    taskPublicId: args.taskPublicId,
    projectId: args.projectId,
    stateName: args.state.name,
    onEnter: args.state.onEnter,
    authority: args.authority,
  })
    .catch((error: unknown) => {
      log(
        'dispatchOnEnter: automation failed task=%s %o',
        args.taskPublicId,
        loggableError(error)
      );
    })
    .finally(() => {
      pendingAutomations.delete(promise);
    });
  pendingAutomations.add(promise);
};

/**
 * Resolves a task's entry state: the named `state` when given (an alternate
 * entry point), otherwise the workflow's `initial` state. Throws
 * `TASK_STATE_NOT_FOUND` when `state` names no declared state.
 */
const resolveEntryState = (args: {
  states: WorkflowState[];
  workflowId: string;
  state?: string | null;
}): WorkflowState => {
  if (!args.state) return initialStateOf(args.states);
  const found = stateByName({ states: args.states, name: args.state });
  if (!found) {
    throw new DomainError(
      'TASK_STATE_NOT_FOUND',
      `Workflow '${args.workflowId}' has no state named '${args.state}'.`,
      { state: args.state }
    );
  }
  return found;
};

// ── Create ────────────────────────────────────────────────────────────────────

/** Emits `tasks.created`/`tasks.closed`, kicks off `on_enter`, and returns the mapped task. */
const finalizeCreatedTask = async (args: {
  taskPublicId: string;
  projectId: number;
  entryState: WorkflowState;
  closed: boolean;
  authority: WorkAuthority | null;
}) => {
  const created = await findTaskInstance({ id: args.taskPublicId });
  const mapped = await presentTask({ task: created! });
  await emitTaskEvent({
    type: 'tasks.created',
    projectId: args.projectId,
    task: mapped,
  });
  if (args.closed) {
    await emitTaskEvent({
      type: 'tasks.closed',
      projectId: args.projectId,
      task: mapped,
    });
  }

  dispatchOnEnter({
    taskPublicId: args.taskPublicId,
    projectId: args.projectId,
    state: args.entryState,
    // The creator's authority, which the task stores; every later hop
    // inherits it (see `resolveDispatchAuthority`).
    authority: args.authority,
  });

  return mapped;
};

export type CreateTaskArgs = {
  projectId: number;
  workflowId: string;
  title: string;
  payload?: Record<string, unknown> | null;
  assignee?: string | null;
  /**
   * Alternate entry point: name a declared state to place the task there
   * instead of the workflow's `initial` state. Entering it behaves exactly
   * like arriving via a transition — `on_enter` fires, the stall clock arms —
   * so mid-flow entry is a different first state, not a second lifecycle.
   * Defaults to the `initial` state.
   */
  state?: string | null;
  /**
   * Caller context for the automation dispatches this task makes, forwarded as
   * `X-Naturali-Engine-Context-*` headers on their tool calls. Creation is the first
   * move, so this is the bag the entry state's `on_enter` runs with; each later
   * transition may replace it.
   */
  toolContext?: Record<string, string> | null;
  /**
   * Caller-owned annotations stored on the task and returned verbatim.
   * Never read by a guard or written by a `payload_writes`, which is what makes
   * it the place for an attribution label rather than `payload`.
   */
  metadata?: Record<string, unknown>;
  /**
   * Claimed by the task this create writes, unique within the project. A
   * retry under it replays that task as it is now, flagged `idempotent`.
   */
  idempotency?: TaskCreateIdempotency;
  principal: TaskPrincipal;
  /**
   * The authority the task stores and its dispatches run under; `principal`
   * is only who is credited.
   */
  authority: WorkAuthority | null;
};

/** The workflow a task starts on and its entry state, once its authority may start it there. */
const startableWorkflow = async (args: CreateTaskArgs) => {
  const workflow = await db.Workflow.findOne({
    where: { publicId: args.workflowId, projectId: args.projectId },
  });
  if (!workflow) {
    throw notFound({
      noun: 'Workflow',
      id: args.workflowId,
      code: 'WORKFLOW_NOT_FOUND',
    });
  }
  const entryState = resolveEntryState({
    states: workflow.states as WorkflowState[],
    workflowId: args.workflowId,
    state: args.state,
  });
  await gateStart({
    type: 'workflow',
    id: args.workflowId,
    projectId: args.projectId,
    authority: args.authority,
    context: createTaskContext({ state: entryState.name }),
  });
  return { workflow, entryState };
};

const appendCreationHistory = (args: {
  taskId: number;
  entryState: WorkflowState;
  principal: TaskPrincipal;
  transaction: Transaction;
}) => {
  return appendTaskHistory({
    row: {
      taskId: args.taskId,
      fromState: null,
      toState: args.entryState.name,
      transition: null,
      principalType: args.principal.kind,
      principalId: args.principal.id,
      generationId: null,
      orchestrationRunId: null,
      note: null,
    },
    actsFor: args.principal.actsFor,
    transaction: args.transaction,
  });
};

const insertTask = async (args: CreateTaskArgs) => {
  log(
    'createTask: projectId=%d workflowId=%s title=%s state=%s',
    args.projectId,
    args.workflowId,
    args.title,
    args.state
  );

  const { workflow, entryState } = await startableWorkflow(args);
  const payload = (args.payload ?? {}) as Record<string, unknown>;
  validatePayload({ payloadSchema: workflow.payloadSchema, payload });

  // A task dispatch forwards the bag as written, so the carrier resolves no
  // refs; an absent bag and an empty one both store as `null`.
  const toolContext =
    (await acceptStoredToolContext({
      toolContext: args.toolContext,
      secretRefs: 'verbatim',
    })) ?? null;
  const closed = entryState.terminal === true;
  const enteredStateAt = new Date();

  const authority = closed
    ? null
    : await storedAuthority({
        authority: args.authority,
        projectId: args.projectId,
      });

  const taskPublicId = await db.sequelize.transaction(async (t) => {
    await assertStateHasRoom({
      workflowDbId: workflow.id as number,
      state: entryState,
      transaction: t,
    });
    const task = await db.Task.create(
      {
        projectId: args.projectId,
        workflowId: workflow.id as number,
        // The pin: the task runs on this version of the state machine, however
        // long the workflow is edited around it, until a migration moves it.
        workflowVersion: workflow.version,
        title: args.title,
        state: entryState.name,
        status: closed ? 'closed' : 'open',
        payload,
        metadata: args.metadata ?? null,
        assignee: args.assignee ?? null,
        ...taskIdempotencyColumns(args.idempotency),
        // A task created straight into a terminal state dispatches nothing and can
        // never be moved again, so it never holds a credential at rest.
        toolContext: closed ? null : toolContext,
        authority,
        activeDispatch: null,
        automationStatus: null,
        pendingTransition: null,
        pendingApprovalId: null,
        enteredStateAt,
        // A terminal entry state never stalls; otherwise arm the sweeper.
        stallDeadlineAt: closed
          ? null
          : computeStallDeadline({ state: entryState, enteredStateAt }),
      },
      { transaction: t }
    );

    await appendCreationHistory({
      taskId: task.id as number,
      entryState,
      principal: args.principal,
      transaction: t,
    });
    return task.publicId;
  });

  return finalizeCreatedTask({
    taskPublicId,
    projectId: args.projectId,
    entryState,
    closed,
    authority: args.authority,
  });
};

/**
 * A created task, plus the marker the route reads to tell a fresh create
 * (`201`) from a replay (`200`). The marker never reaches the wire.
 */
export type CreatedTask = Awaited<ReturnType<typeof insertTask>> & {
  idempotent?: true;
};

export const createTask = async (
  args: CreateTaskArgs
): Promise<CreatedTask> => {
  const claim = args.idempotency;
  if (!claim) return insertTask(args);

  const claimed = await claimIdempotencyKey({
    replay: async () => {
      const id = await findCreatedTask({ projectId: args.projectId, claim });
      return id
        ? { ...(await getTask({ id })), idempotent: true as const }
        : null;
    },
    create: () => {
      return insertTask(args);
    },
  });
  return 'created' in claimed ? claimed.created : claimed.replayed;
};
