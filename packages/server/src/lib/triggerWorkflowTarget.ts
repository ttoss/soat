import createDebug from 'debug';

import { db } from '../db';
import { DomainError } from '../errors';
import { carriedResource } from './carriedResource';
import {
  applyInputMapping,
  evaluateLogic,
  logicProblem,
} from './jsonLogicMapping';
import { isPlainObject } from './plainObject';
import { principalOfAuthority } from './principals';
import { INTERNAL_FAILURE, toStoredError } from './storedError';
import type { StructuredFilter } from './structuredFilter';
import { TASK_TRANSITION_ACTION, transitionContext } from './taskChecks';
import { transitionTask } from './tasks';
import { taskListWhere } from './tasksList';
import { assertAllowedUnder } from './turnAuthority';
import { requireWorkAuthority, type WorkAuthority } from './workAuthority';
import type { WorkflowTransition } from './workflowsTypes';

const log = createDebug('naturali-engine:triggers');

/** A workflow target's `input`: which tasks a firing moves, and how. */
export type WorkflowTargetConfig = {
  transition: string;
  fromState: string;
  /** Task field path → JSON Logic over the firing input. */
  match: Record<string, unknown>;
  payload?: Record<string, unknown>;
};

const METADATA_PREFIX = 'metadata.';

/** The task fields a `match` key may name: one `metadata` key, or `assignee`. */
const isMatchField = (field: string): boolean => {
  if (field === 'assignee') return true;
  const key = field.slice(METADATA_PREFIX.length);
  return (
    field.startsWith(METADATA_PREFIX) && key.length > 0 && !key.includes('.')
  );
};

const invalid = (message: string, meta?: Record<string, unknown>): never => {
  throw new DomainError('TRIGGER_INPUT_INVALID', message, meta);
};

const assertLogicWellFormed = (args: { value: unknown; field: string }) => {
  const problem = logicProblem(args.value);
  if (problem) {
    invalid(`input.${args.field} is not well-formed JSON Logic: ${problem}`, {
      field: args.field,
    });
  }
};

const readMatch = (match: unknown): Record<string, unknown> => {
  if (!isPlainObject(match) || Object.keys(match).length === 0) {
    return invalid(
      'A workflow target needs input.match: an object naming at least one task field.'
    );
  }
  for (const [field, value] of Object.entries(match)) {
    if (!isMatchField(field)) {
      invalid(
        `input.match names '${field}'; a match names 'assignee' or 'metadata.<key>'.`,
        { field: `match.${field}` }
      );
    }
    assertLogicWellFormed({ value, field: `match.${field}` });
  }
  return match;
};

const readPayload = (payload: unknown): Record<string, unknown> | undefined => {
  if (payload === undefined || payload === null) return undefined;
  if (!isPlainObject(payload)) {
    return invalid('input.payload must be an object.');
  }
  assertLogicWellFormed({ value: payload, field: 'payload' });
  return payload;
};

/**
 * Reads a workflow target's `input`, refusing one no firing could run: the
 * transition and its source state named, a non-empty `match` over known task
 * fields, and every expression well-formed.
 */
export const readWorkflowTargetConfig = (
  input: Record<string, unknown> | null | undefined
): WorkflowTargetConfig => {
  const { transition, from_state: fromState } = input ?? {};
  if (typeof transition !== 'string' || transition.length === 0) {
    return invalid('A workflow target needs input.transition.');
  }
  if (typeof fromState !== 'string' || fromState.length === 0) {
    return invalid('A workflow target needs input.from_state.');
  }
  return {
    transition,
    fromState,
    match: readMatch(input?.match),
    payload: readPayload(input?.payload),
  };
};

/**
 * The workflow exists in the project, and its transition leaves the state
 * the target moves tasks from.
 */
export const assertWorkflowTargetValid = async (args: {
  projectId: number;
  workflowId: string;
  input: Record<string, unknown> | null | undefined;
}): Promise<void> => {
  const workflow = await db.Workflow.findOne({
    where: { publicId: args.workflowId, projectId: args.projectId },
    attributes: ['transitions'],
  });
  if (!workflow) {
    throw new DomainError(
      'TRIGGER_TARGET_NOT_FOUND',
      `Workflow '${args.workflowId}' not found in this project.`
    );
  }
  const config = readWorkflowTargetConfig(args.input);
  const transition = (workflow.transitions as WorkflowTransition[]).find(
    (candidate) => {
      return candidate.name === config.transition;
    }
  );
  if (!transition) {
    invalid(
      `Transition '${config.transition}' does not exist in workflow '${args.workflowId}'.`,
      { transition: config.transition }
    );
  }
  if (!transition!.from.includes(config.fromState)) {
    invalid(
      `Transition '${config.transition}' does not leave state '${config.fromState}'.`,
      { transition: config.transition, from_state: config.fromState }
    );
  }
};

type Scalar = string | number | boolean;

const isScalar = (value: unknown): value is Scalar => {
  return ['string', 'number', 'boolean'].includes(typeof value);
};

/**
 * The task filter `match` evaluates to over the firing input, or null when a
 * value is absent: a field equal to nothing matches no task.
 */
const evaluateMatch = (args: {
  match: Record<string, unknown>;
  data: Record<string, unknown>;
}): { metadata: StructuredFilter; assignee?: string } | null => {
  const metadata: StructuredFilter = {};
  let assignee: string | undefined;
  for (const [field, expression] of Object.entries(args.match)) {
    const value = evaluateLogic(expression, args.data);
    if (value === null || value === undefined) return null;
    if (!isScalar(value)) {
      return invalid(
        `input.match.${field} evaluated to ${Array.isArray(value) ? 'an array' : 'an object'}; a match compares a string, number or boolean.`,
        { field: `match.${field}` }
      );
    }
    if (field === 'assignee') {
      assignee = String(value);
    } else {
      metadata[field.slice(METADATA_PREFIX.length)] = { kind: 'eq', value };
    }
  }
  return { metadata, assignee };
};

type WorkflowFiring = {
  workflowId: string;
  projectId: number;
  input: Record<string, unknown>;
  authority: WorkAuthority | null;
};

/** The open tasks in `fromState` whose fields equal what `match` evaluates to. */
const matchingTaskIds = async (args: {
  firing: WorkflowFiring;
  config: WorkflowTargetConfig;
}): Promise<string[]> => {
  const filter = evaluateMatch({
    match: args.config.match,
    data: args.firing.input,
  });
  if (!filter) return [];
  const rows = await db.Task.findAll({
    where: await taskListWhere({
      projectIds: [args.firing.projectId],
      workflowId: args.firing.workflowId,
      state: args.config.fromState,
      ...filter,
    }),
    attributes: ['publicId'],
    order: [['createdAt', 'ASC']],
  });
  return rows.map((row) => {
    return row.publicId as string;
  });
};

/** Fires the transition on one task as the firing, under its guards. */
const moveTask = async (args: {
  taskId: string;
  firing: WorkflowFiring;
  config: WorkflowTargetConfig;
  payload: Record<string, unknown> | undefined;
  authority: WorkAuthority;
  projectPublicId: string;
}): Promise<string> => {
  const { authority } = args;
  await assertAllowedUnder({
    authority,
    checks: [
      {
        projectPublicId: args.projectPublicId,
        action: TASK_TRANSITION_ACTION,
        context: transitionContext({ transition: args.config.transition }),
        resource: await carriedResource({
          projectPublicId: args.projectPublicId,
          target: {
            resourceType: 'task',
            parent: { type: 'workflow', id: args.firing.workflowId },
            resourceId: args.taskId,
          },
        }),
      },
    ],
  });
  const principal = principalOfAuthority(authority)!;
  const task = await transitionTask({
    id: args.taskId,
    transition: args.config.transition,
    payload: args.payload,
    principal: {
      kind: principal.principalType,
      id: principal.principalId,
      actsFor: principal.actsFor,
    },
    authority,
  });
  return task.state as string;
};

/**
 * Fires the target's transition on every task its `match` selects, each one
 * checked and guarded as a move through the API is; a task refused is
 * recorded beside the ones moved rather than failing the rest.
 */
export const fireWorkflowTransitions = async (args: WorkflowFiring) => {
  const config = readWorkflowTargetConfig(args.input);
  const authority = requireWorkAuthority({
    authority: args.authority,
    work: `The firing on workflow '${args.workflowId}'`,
  });
  const project = await db.Project.findByPk(args.projectId, {
    attributes: ['publicId'],
    rejectOnEmpty: true,
  });
  const payload = config.payload
    ? applyInputMapping(config.payload, args.input)
    : undefined;
  const moved: { task_id: string; state: string }[] = [];
  const refused: { task_id: string; code: string; message: string }[] = [];
  for (const taskId of await matchingTaskIds({ firing: args, config })) {
    try {
      const state = await moveTask({
        taskId,
        firing: args,
        config,
        payload,
        authority,
        projectPublicId: project.publicId as string,
      });
      moved.push({ task_id: taskId, state });
    } catch (error) {
      const { code, message } = toStoredError({
        error,
        opaque: INTERNAL_FAILURE,
        label: 'workflow trigger transition',
      });
      log('fireWorkflowTransitions: task=%s refused %s', taskId, code);
      refused.push({ task_id: taskId, code, message });
    }
  }
  return { transition: config.transition, moved, refused };
};
