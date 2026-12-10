import { Cron } from 'croner';
import { db } from 'src/db';

import { DomainError } from '../errors';
import {
  assertSubscriberReadsEvents,
  effectiveEventFilter,
  type EventFilterArgs,
  isEventPatternList,
} from './eventMatching';
import { agentReferences, toolReferences } from './resourceReferences';
import { secretRefIds } from './secretUse';
import type { StartableType } from './startActions';
import { workflowFiringContext } from './taskChecks';
import { serverSideToolProblem } from './toolsCallDispatch';
import { validateTriggerEventFilter } from './triggerEventFilter';
import { assertCronMeetsIntervalFloor } from './triggerIntervalFloor';
import { assertWorkflowTargetValid } from './triggerWorkflowTarget';
import { assertWriterHolds, startOf, type Writer } from './writerRule';

export const TRIGGER_TYPES = [
  'manual',
  'webhook',
  'schedule',
  'event',
] as const;
export const TRIGGER_TARGET_TYPES = [
  'orchestration',
  'agent',
  'tool',
  'eval',
  'workflow',
] as const satisfies readonly StartableType[];

export type TriggerType = (typeof TRIGGER_TYPES)[number];
export type TriggerTargetType = (typeof TRIGGER_TARGET_TYPES)[number];

/**
 * Narrows a `target_type` to the ones a trigger can start; anything else is a
 * `400` before any permission is asked.
 */
const isTriggerTargetType = (value: string): value is TriggerTargetType => {
  return (TRIGGER_TARGET_TYPES as readonly string[]).includes(value);
};

export const readTargetType = (targetType: string): TriggerTargetType => {
  if (!isTriggerTargetType(targetType)) {
    throw new DomainError(
      'VALIDATION_FAILED',
      `Unknown target_type '${targetType}'.`
    );
  }
  return targetType;
};

/**
 * What a trigger's firing of its target performs: a workflow target fires its
 * `input.transition`, which the check carries.
 */
export const firingOf = (args: {
  targetType: string;
  targetId: string;
  input: Record<string, unknown> | null | undefined;
}) => {
  const type = readTargetType(args.targetType);
  return {
    type,
    id: args.targetId,
    firing: true,
    context: type === 'workflow' ? workflowFiringContext(args.input) : {},
  };
};

/** A trigger fires under its `policyIds` and starts its target. */
export const assertTriggerWriterHolds = async (args: {
  writer: Writer;
  projectId: number;
  policyIds: string[] | null;
  targetType: string;
  targetId: string;
  input: Record<string, unknown> | null | undefined;
  secretIds?: string[];
}): Promise<void> => {
  await assertWriterHolds({
    carrier: 'triggers',
    writer: args.writer,
    projectId: args.projectId,
    carried: {
      policyIds: args.policyIds,
      actions: [startOf(firingOf(args))],
      secretIds: args.secretIds,
    },
  });
};

/**
 * An edit is checked against the trigger it leaves. A new bag is checked by
 * its own ingress; the stored one goes wherever the edited trigger points.
 */
export const assertTriggerUpdateWriterHolds = async (args: {
  trigger: {
    projectId: number;
    policyIds: string[] | null;
    targetType: string;
    targetId: string;
    input: unknown;
    toolContext: unknown;
  };
  update: {
    writer: Writer;
    policyIds?: string[];
    targetType?: string;
    targetId?: string;
    input?: Record<string, unknown> | null;
    toolContext?: unknown;
  };
}): Promise<void> => {
  const { trigger, update } = args;
  await assertTriggerWriterHolds({
    writer: update.writer,
    projectId: trigger.projectId,
    policyIds: update.policyIds ?? trigger.policyIds,
    targetType: update.targetType ?? trigger.targetType,
    targetId: update.targetId ?? trigger.targetId,
    input:
      update.input !== undefined
        ? update.input
        : (trigger.input as Record<string, unknown> | null),
    secretIds:
      update.toolContext === undefined ? secretRefIds(trigger.toolContext) : [],
  });
};

/**
 * Validates the transport-independent shape invariants of a trigger:
 * - `cron` is required for schedule triggers and rejected for all other types.
 * - the event filter's own invariants ({@link validateTriggerEventFilter}).
 * - `action` is only valid for tool targets.
 *
 * Deeper, DB-backed rules (target existence, tool subtype requiring/forbidding
 * an action, client tools being non-executable) are enforced in
 * {@link resolveAndValidateTarget}. Throws `DomainError` on the first violation.
 */
export const validateTriggerShape = (args: {
  type: string;
  targetType: string;
  action?: string | null;
  cron?: string | null;
  events?: unknown;
  eventResources?: unknown;
  eventData?: unknown;
}): void => {
  if (args.type === 'schedule') {
    if (!args.cron) {
      throw new DomainError(
        'TRIGGER_ACTION_NOT_ALLOWED',
        'cron is required for schedule triggers.'
      );
    }
  } else if (args.cron) {
    throw new DomainError(
      'TRIGGER_ACTION_NOT_ALLOWED',
      'cron is only valid for schedule triggers.'
    );
  }

  validateTriggerEventFilter({
    type: args.type,
    events: args.events,
    eventResources: args.eventResources,
    eventData: args.eventData,
  });

  if (args.targetType !== 'tool' && args.action) {
    throw new DomainError(
      'TRIGGER_ACTION_NOT_ALLOWED',
      'action is only valid for tool targets.'
    );
  }
};

/**
 * Validates a strict 5-field cron expression evaluated in UTC. Throws
 * `INVALID_CRON_EXPRESSION` when the expression is not exactly 5 fields or
 * cannot be parsed.
 */
export const validateCronExpression = (cron: string): void => {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new DomainError(
      'INVALID_CRON_EXPRESSION',
      'A trigger cron expression must have exactly 5 fields (UTC).',
      { cron }
    );
  }
  try {
    // Constructing a Cron throws on an unparseable pattern.
    new Cron(cron, { timezone: 'UTC' });
  } catch {
    throw new DomainError(
      'INVALID_CRON_EXPRESSION',
      `Invalid cron expression: '${cron}'.`,
      { cron }
    );
  }
};

/**
 * Computes the next UTC fire time for a cron expression, relative to `from`
 * (defaults to now). Returns `null` when the schedule has no future occurrence.
 */
export const computeNextFireAt = (cron: string, from?: Date): Date | null => {
  const c = new Cron(cron, { timezone: 'UTC' });
  return from ? c.nextRun(from) : c.nextRun();
};

const assertTargetExists = async (args: {
  found: boolean;
  targetId: string;
  label: string;
}): Promise<void> => {
  if (!args.found) {
    throw new DomainError(
      'TRIGGER_TARGET_NOT_FOUND',
      `${args.label} '${args.targetId}' not found in this project.`
    );
  }
};

/**
 * Resolves a trigger's target within the project and enforces target-specific
 * rules:
 * - the target must exist in the same project and match `targetType`;
 * - `builtin`/`mcp` tool targets require an `action`; other tool types reject it;
 * - `client` tools cannot execute server-side and are rejected outright.
 *
 * Throws `DomainError` on any violation.
 */
export const resolveAndValidateTarget = async (args: {
  projectId: number;
  targetType: string;
  targetId: string;
  action?: string | null;
  input?: Record<string, unknown> | null;
}): Promise<void> => {
  const where = { publicId: args.targetId, projectId: args.projectId };

  if (args.targetType === 'workflow') {
    await assertWorkflowTargetValid({
      projectId: args.projectId,
      workflowId: args.targetId,
      input: args.input,
    });
    return;
  }

  if (args.targetType === 'orchestration') {
    const orchestration = await db.Orchestration.findOne({ where });
    await assertTargetExists({
      found: Boolean(orchestration),
      targetId: args.targetId,
      label: 'Orchestration',
    });
    return;
  }

  if (args.targetType === 'agent') {
    const agent = await agentReferences.find({
      id: args.targetId,
      projectId: args.projectId,
      reach: 'project',
    });
    await assertTargetExists({
      found: Boolean(agent),
      targetId: args.targetId,
      label: 'Agent',
    });
    return;
  }

  if (args.targetType === 'eval') {
    const evaluation = await db.Eval.findOne({ where });
    await assertTargetExists({
      found: Boolean(evaluation),
      targetId: args.targetId,
      label: 'Eval',
    });
    return;
  }

  const tool = await toolReferences.find({
    id: args.targetId,
    projectId: args.projectId,
    reach: 'shares',
  });
  await assertTargetExists({
    found: Boolean(tool),
    targetId: args.targetId,
    label: 'Tool',
  });

  const problem = serverSideToolProblem({
    tool: tool!,
    action: args.action,
    // A firing's input is the event or request that fires it.
    input: 'open',
  });
  if (problem === 'runs_on_client') {
    throw new DomainError(
      'TRIGGER_ACTION_NOT_ALLOWED',
      'client tools cannot be executed server-side and cannot be a trigger target.'
    );
  }
  if (problem === 'action_required') {
    throw new DomainError(
      'TRIGGER_ACTION_NOT_ALLOWED',
      `${tool!.type} tool targets require an 'action'.`
    );
  }
};

/**
 * Runs the full config validation for a trigger (shape → cron → the
 * project's interval floor → target → event reads). Shared by create and update so the rules live in one place.
 */
export const assertTriggerConfigValid = async (args: {
  type: string;
  targetType: string;
  targetId: string;
  projectId: number;
  policyIds: string[] | null;
  action?: string | null;
  input?: Record<string, unknown> | null;
  cron?: string | null;
  events?: unknown;
  eventResources?: unknown;
  eventData?: unknown;
  validateTarget?: boolean;
}): Promise<void> => {
  validateTriggerShape({
    type: args.type,
    targetType: args.targetType,
    action: args.action,
    cron: args.cron,
    events: args.events,
    eventResources: args.eventResources,
    eventData: args.eventData,
  });
  if (args.type === 'schedule' && args.cron) {
    validateCronExpression(args.cron);
    await assertCronMeetsIntervalFloor({
      projectId: args.projectId,
      cron: args.cron,
    });
  }
  if (args.validateTarget !== false) {
    await resolveAndValidateTarget({
      projectId: args.projectId,
      targetType: args.targetType,
      targetId: args.targetId,
      action: args.action,
      input: args.input,
    });
  }
  if (args.type === 'event' && isEventPatternList(args.events)) {
    await assertSubscriberReadsEvents({
      carrier: 'triggers',
      projectId: args.projectId,
      policyIds: args.policyIds,
      events: args.events,
      eventResources: isEventPatternList(args.eventResources)
        ? args.eventResources
        : null,
    });
  }
};

/**
 * An edit's config, checked as the trigger it leaves. The target is checked
 * again only when the edit names it or its input, which configures a
 * workflow target.
 */
export const assertTriggerUpdateConfigValid = async (args: {
  trigger: InstanceType<(typeof db)['Trigger']>;
  update: EventFilterArgs & {
    policyIds?: string[];
    targetType?: string;
    targetId?: string;
    action?: string | null;
    input?: Record<string, unknown> | null;
    cron?: string | null;
  };
}): Promise<void> => {
  const { trigger, update } = args;
  await assertTriggerConfigValid({
    type: trigger.type as string,
    targetType: update.targetType ?? (trigger.targetType as string),
    targetId: update.targetId ?? (trigger.targetId as string),
    projectId: trigger.projectId as number,
    policyIds: update.policyIds ?? trigger.policyIds,
    action: update.action !== undefined ? update.action : trigger.action,
    input:
      update.input !== undefined
        ? update.input
        : (trigger.input as Record<string, unknown> | null),
    cron: update.cron !== undefined ? update.cron : trigger.cron,
    ...effectiveEventFilter({ stored: trigger, args: update }),
    validateTarget: [
      update.targetType,
      update.targetId,
      update.action,
      update.input,
    ].some((value) => {
      return value !== undefined;
    }),
  });
};
