import { DomainError } from '../errors';
import type { DependencyFiring } from './taskDependencyMoments';
import type { TaskInstance, TaskPrincipal } from './tasks';
import type { TransitionIdempotency } from './tasksTransitionIdempotency';
import type { WorkAuthority } from './workAuthority';

// An `automation` transition carries no principal id — the cause lives
// in `generationId`/`orchestrationRunId`/`toolId`/`dependencyFiring`. With all
// of those null,
// nothing records why the task moved, so the write is rejected.
export const assertAutomationHasProvenance = (args: {
  transitionArgs: TransitionArgs;
  transitionName: string;
}): void => {
  const { transitionArgs: a, transitionName } = args;
  const hasNoProvenance =
    a.principal.id == null &&
    a.generationId == null &&
    a.orchestrationRunId == null &&
    a.toolId == null &&
    a.dependencyFiring == null;
  if (a.principal.kind === 'automation' && hasNoProvenance) {
    throw new DomainError(
      'TASK_AUTOMATION_PROVENANCE_MISSING',
      `Automation transition '${transitionName}' for task '${a.id}' has no recorded cause (no principal, generation, or orchestration run id).`,
      { transition: transitionName, task_id: a.id }
    );
  }
};

/**
 * The provenance columns, one per dispatch kind and one per dependency moment
 * — exactly one of which an automation move carries
 * (`assertAutomationHasProvenance` above rejects a move with none).
 */
export const dispatchProvenance = (a: TransitionArgs) => {
  const firing = a.dependencyFiring;
  return {
    generationId: a.generationId ?? null,
    orchestrationRunId: a.orchestrationRunId ?? null,
    toolId: a.toolId ?? null,
    unblockingTask: firing?.moment === 'unblocked' ? firing.cause : null,
    unholdingTask: firing?.moment === 'unheld' ? firing.cause : null,
  };
};

export type TransitionArgs = {
  id: string;
  transition: string;
  note?: string | null;
  principal: TaskPrincipal;
  generationId?: string | null;
  orchestrationRunId?: string | null;
  /** The tool a `tool` dispatch called — that kind's only recorded cause. */
  toolId?: string | null;
  /** Set on a `fire_on` move: the dependency moment that fired it. */
  dependencyFiring?: DependencyFiring;
  /**
   * True when stored work made the request (`ctx.authUser.work`). Such a move
   * is a dispatch's own `builtin` tool continuing the chain — machinery, not a
   * person directing it — even though it names a user or an API key. Without
   * this the composed cycle is invisible here; see `isChainHop`.
   */
  viaWork?: boolean;
  /**
   * The authority a `user`, `api_key` or `trigger` move's dispatches run
   * under, which the task stores in place of the one it holds.
   */
  authority?: WorkAuthority | null;
  /**
   * Caller context for the dispatches the task makes from here on.
   *
   * The precedence rule is the whole rule: **supplying one replaces the stored
   * bag wholesale; omitting it (`undefined`) keeps what the task already has.**
   * So the credential a dispatch runs with belongs to whoever last moved the
   * task — the same principal `resolveDispatchPrincipal` already makes it run as
   * — and a bag survives every move that does not speak about it, which is what
   * carries it across an approval gate, a retry and an automation hop.
   *
   * An explicit `{}` clears it.
   */
  toolContext?: Record<string, string> | null;
  /**
   * The caller's deduplication key and request digest. A move the key already
   * names on this task replays the task instead of moving it again.
   */
  idempotency?: TransitionIdempotency;
  /**
   * Keys merged over the payload under the transition's lock before the guard
   * reads it, as `PATCH` merges them. A refused move writes none of it.
   */
  payload?: Record<string, unknown>;
};

/** How far a task may travel on automation alone before the engine refuses. */
const DEFAULT_CHAIN_LIMIT = 50;

const chainLimit = (): number => {
  const configured = Number(process.env.TASK_AUTOMATION_CHAIN_LIMIT);
  return Number.isFinite(configured) && configured > 0
    ? configured
    : DEFAULT_CHAIN_LIMIT;
};

/**
 * Whether this move continues a machine-driven chain rather than starting one.
 * Two shapes qualify, because the bounded loop can close through either: an
 * `automation` principal (the engine routing a dispatch outcome), and a call
 * stored work makes (the dispatched run calling `transition-task` under its
 * authority, which names the user who started the chain and is otherwise
 * indistinguishable from a person clicking a button).
 *
 * Everything else — a human, a plain API key, an approval resolution — is an
 * outside intervention and resets the chain. `approval` in particular is the
 * clearest evidence there is that the task is not spinning unattended.
 */
const isChainHop = (args: TransitionArgs): boolean => {
  return args.principal.kind === 'automation' || args.viaWork === true;
};

/**
 * Applies the chain budget to the locked task and returns the depth to persist.
 * Throws once the chain would exceed the limit, so the refusal lands *before*
 * the state change — the next `on_enter` never fires, which is what actually
 * breaks the cycle.
 */
export const nextChainDepth = (args: {
  task: TaskInstance;
  transitionArgs: TransitionArgs;
  transitionName: string;
}): number => {
  if (!isChainHop(args.transitionArgs)) return 0;

  const limit = chainLimit();
  // A `fire_on` hop continues the chain of the move that caused the moment.
  const next =
    Math.max(
      args.task.automationChainDepth ?? 0,
      args.transitionArgs.dependencyFiring?.chainDepth ?? 0
    ) + 1;
  if (next > limit) {
    throw new DomainError(
      'TASK_AUTOMATION_CHAIN_LIMIT',
      `Task '${args.transitionArgs.id}' has run ${limit} automated transitions with no outside intervention; '${args.transitionName}' was refused to break the cycle.`,
      {
        transition: args.transitionName,
        task_id: args.transitionArgs.id,
        limit,
      }
    );
  }
  return next;
};
