import createDebug from 'debug';
import { db } from 'src/db';
import { paginatedList } from 'src/lib/pagination';
import { makeResourceAccessor } from 'src/lib/resourceAccessor';

import { DomainError } from '../errors';
import { servedActsFor } from './actsFor';
import {
  effectiveEventFilter,
  type EventFilterArgs,
  storedEventFilter,
} from './eventMatching';
import { type ProjectScope, projectScopeWhere } from './projectScope';
import {
  decryptStoredSecret,
  encryptValue,
  generateSecretValue,
} from './secrets';
import { rowSrn } from './srnNames';
import {
  acceptStoredToolContext,
  acceptStoredToolContextUpdate,
} from './toolContextCarrier';
import {
  triggerAuthorColumns,
  type TriggerWriterCredential,
} from './triggerAuthor';
import {
  assertTriggerConfigValid,
  assertTriggerUpdateWriterHolds,
  assertTriggerWriterHolds,
  computeNextFireAt,
  type TriggerTargetType,
  type TriggerType,
} from './triggerValidation';
import type { Writer } from './writerRule';

export { readTriggerEvents } from './triggerEventFilter';
export type { TriggerTargetType, TriggerType } from './triggerValidation';
export {
  readTargetType,
  TRIGGER_TARGET_TYPES,
  TRIGGER_TYPES,
  validateCronExpression,
  validateTriggerShape,
} from './triggerValidation';

const log = createDebug('soat:triggers');

const generateSecret = generateSecretValue;

const decryptTriggerSecret = (stored: string): string => {
  return decryptStoredSecret({ stored, label: 'decryptTriggerSecret' });
};

type TriggerInstance = InstanceType<(typeof db)['Trigger']> & {
  project?: InstanceType<(typeof db)['Project']>;
};

const mapTrigger = (
  instance: TriggerInstance,
  args?: { includeSecret?: boolean }
) => {
  return {
    id: instance.publicId,
    srn: rowSrn({ type: 'trigger', row: instance }),
    project_id: instance.project?.publicId,
    name: instance.name,
    description: instance.description,
    type: instance.type,
    target_type: instance.targetType,
    target_id: instance.targetId,
    action: instance.action,
    input: instance.input,
    cron: instance.cron,
    events: instance.events,
    event_resources: instance.eventResources,
    event_data: instance.eventData,
    active: instance.active,
    policy_ids: instance.policyIds ?? [],
    next_fire_at: instance.nextFireAt,
    acts_for: servedActsFor({
      type: instance.actsForType,
      id: instance.actsForId,
    }),
    ...(args?.includeSecret
      ? { secret: decryptTriggerSecret(instance.secret as string) }
      : {}),
    created_at: instance.createdAt,
    updated_at: instance.updatedAt,
  };
};

const triggerIncludes = () => {
  return [{ model: db.Project, as: 'project' }];
};

const triggers = makeResourceAccessor<TriggerInstance>({
  model: () => {
    return db.Trigger;
  },
  includes: triggerIncludes,
  label: 'Trigger',
});

const assertNameAvailable = async (args: {
  projectId: number;
  name: string;
}): Promise<void> => {
  const existing = await db.Trigger.findOne({
    where: { projectId: args.projectId, name: args.name },
  });
  if (existing) {
    throw new DomainError(
      'NAME_CONFLICT',
      `Trigger '${args.name}' already exists in this project.`,
      { name: args.name }
    );
  }
};

const findTriggerOrThrow = async (args: { id: string }) => {
  return triggers.getByPublicId({ id: args.id });
};

// ── CRUD ───────────────────────────────────────────────────────────────────

type TriggerListFilters = {
  projectIds: ProjectScope;
  type?: TriggerType;
  targetType?: TriggerTargetType;
};

const buildTriggerListWhere = (
  args: TriggerListFilters
): Record<string, unknown> => {
  const where: Record<string, unknown> = projectScopeWhere({
    projectIds: args.projectIds,
  });
  if (args.type) where.type = args.type;
  if (args.targetType) where.targetType = args.targetType;
  return where;
};

export const listTriggers = async (
  args: TriggerListFilters & { limit?: number; cursor?: string }
) => {
  log(
    'listTriggers: projectIds=%o type=%s targetType=%s',
    args.projectIds,
    args.type,
    args.targetType
  );
  return paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: {
      projectIds: args.projectIds,
      type: args.type,
      targetType: args.targetType,
    },
    where: buildTriggerListWhere(args),
    order: [['createdAt', 'DESC']],
    query: ({ where, limit, order }) => {
      return db.Trigger.findAll({
        where,
        include: triggerIncludes(),
        order,
        limit,
      });
    },
    map: (t) => {
      return mapTrigger(t);
    },
  });
};

/** How many triggers {@link listTriggers} pages through under the same filters. */
export const countTriggers = async (
  args: TriggerListFilters
): Promise<{ count: number }> => {
  log('countTriggers: projectIds=%o', args.projectIds);
  return {
    count: await db.Trigger.count({ where: buildTriggerListWhere(args) }),
  };
};

export const findTrigger = async (args: { id: string }) => {
  const trigger = await triggers.findByPublicId({ id: args.id });
  return trigger ? mapTrigger(trigger) : null;
};

export const getTrigger = async (args: { id: string }) => {
  return mapTrigger(await triggers.getByPublicId({ id: args.id }));
};

/**
 * Loads the minimal context needed to authenticate and dispatch an inbound
 * hook delivery: the trigger's public id, active flag, and signing secret.
 * Returns `null` for an unknown trigger *or* a non-webhook trigger, so the
 * inbound endpoint can respond `404` without leaking which case it was.
 */
export const findWebhookTriggerForDelivery = async (args: { id: string }) => {
  const trigger = await db.Trigger.findOne({ where: { publicId: args.id } });
  if (!trigger || trigger.type !== 'webhook') return null;
  return {
    id: trigger.publicId as string,
    active: trigger.active as boolean,
    secret: decryptTriggerSecret(trigger.secret as string),
  };
};

/**
 * Returns a webhook trigger's signing secret. Throws `RESOURCE_NOT_FOUND` when
 * the trigger does not exist, and `TRIGGER_ACTION_NOT_ALLOWED` when it is not a
 * webhook trigger (only webhook triggers have a secret).
 */
export const getTriggerSecret = async (args: { id: string }) => {
  const trigger = await db.Trigger.findOne({ where: { publicId: args.id } });
  if (!trigger) throw triggers.notFound(args.id);
  if (trigger.type !== 'webhook') {
    throw new DomainError(
      'TRIGGER_ACTION_NOT_ALLOWED',
      'Only webhook triggers have a secret.'
    );
  }
  return { secret: decryptTriggerSecret(trigger.secret as string) };
};

type CreateTriggerArgs = EventFilterArgs & {
  projectId: number;
  policyIds?: string[];
  name: string;
  description?: string | null;
  type: string;
  targetType: string;
  targetId: string;
  action?: string | null;
  input?: Record<string, unknown> | null;
  toolContext?: Record<string, string> | null;
  cron?: string | null;
  active?: boolean;
  writer: Writer & TriggerWriterCredential;
};

/**
 * An inactive trigger never fires, so it has no next fire; activating one
 * computes it from now rather than resuming an occurrence that fell due while
 * it was off.
 */
const deriveNextFireAt = (args: {
  type: string;
  cron?: string | null;
  active: boolean;
}): Date | null => {
  return args.type === 'schedule' && args.cron && args.active
    ? computeNextFireAt(args.cron)
    : null;
};

/**
 * Derives the state-dependent fields: a trigger is active unless created
 * otherwise, a webhook gets a secret, an active schedule its next fire.
 */
const deriveCreateState = (args: {
  type: string;
  cron?: string | null;
  active?: boolean;
}) => {
  const active = args.active ?? true;
  return {
    active,
    secret: args.type === 'webhook' ? encryptValue(generateSecret()) : null,
    nextFireAt: deriveNextFireAt({ type: args.type, cron: args.cron, active }),
  };
};

const buildCreateAttributes = (args: CreateTriggerArgs) => {
  return {
    projectId: args.projectId,
    policyIds: args.policyIds ?? null,
    name: args.name,
    description: args.description ?? null,
    type: args.type,
    targetType: args.targetType,
    targetId: args.targetId,
    action: args.action ?? null,
    input: args.input ?? null,
    toolContext: args.toolContext ?? null,
    cron: args.cron ?? null,
    ...storedEventFilter(args),
    ...deriveCreateState({
      type: args.type,
      cron: args.cron,
      active: args.active,
    }),
  };
};

export const createTrigger = async (args: CreateTriggerArgs) => {
  log(
    'createTrigger: projectId=%d name=%s type=%s targetType=%s',
    args.projectId,
    args.name,
    args.type,
    args.targetType
  );

  await assertTriggerWriterHolds({
    writer: args.writer,
    projectId: args.projectId,
    policyIds: args.policyIds ?? [],
    targetType: args.targetType,
    targetId: args.targetId,
  });
  await assertTriggerConfigValid({
    type: args.type,
    targetType: args.targetType,
    targetId: args.targetId,
    projectId: args.projectId,
    policyIds: args.policyIds ?? [],
    action: args.action,
    cron: args.cron,
    events: args.events,
    eventResources: args.eventResources,
    eventData: args.eventData,
  });
  // A firing resolves the stored bag's `{{secret:...}}` tokens, so the trigger
  // is the carrier that declares `resolved`.
  const toolContext = await acceptStoredToolContext({
    toolContext: args.toolContext,
    projectId: args.projectId,
    secretRefs: 'resolved',
    isAllowed: args.writer.isAllowed,
  });
  await assertNameAvailable({ projectId: args.projectId, name: args.name });

  const trigger = await db.Trigger.create({
    ...buildCreateAttributes({ ...args, toolContext }),
    ...triggerAuthorColumns(args.writer),
  });
  log('createTrigger: created id=%s', trigger.publicId);

  return mapTrigger(await triggers.reload(trigger), {
    includeSecret: args.type === 'webhook',
  });
};

type UpdateTriggerArgs = EventFilterArgs & {
  id: string;
  policyIds?: string[];
  name?: string;
  description?: string | null;
  targetType?: string;
  targetId?: string;
  action?: string | null;
  input?: Record<string, unknown> | null;
  toolContext?: Record<string, string> | null;
  cron?: string | null;
  active?: boolean;
  writer: Writer & TriggerWriterCredential;
};

/**
 * The update fields that are copied straight onto the column of the same name,
 * paired one to one. `cron` and `active` also derive `nextFireAt`, which
 * {@link applyUpdateFields} recomputes when either changes.
 *
 * A pair list rather than a chain of `if`s because the chain grew past the
 * complexity ceiling as fields were added — and every name still appears
 * literally on both sides, so nothing here rewrites a key.
 */
const DIRECT_UPDATE_FIELDS = [
  ['name', 'name'],
  ['description', 'description'],
  ['policyIds', 'policyIds'],
  ['targetType', 'targetType'],
  ['targetId', 'targetId'],
  ['action', 'action'],
  ['input', 'input'],
  ['toolContext', 'toolContext'],
  ['events', 'events'],
  ['eventResources', 'eventResources'],
  ['eventData', 'eventData'],
  ['active', 'active'],
] as const satisfies readonly (readonly [
  keyof UpdateTriggerArgs,
  keyof InstanceType<(typeof db)['Trigger']>,
])[];

/** Applies the provided update fields onto the trigger instance in place. */
const applyUpdateFields = (
  trigger: InstanceType<(typeof db)['Trigger']>,
  args: UpdateTriggerArgs
): void => {
  for (const [argKey, column] of DIRECT_UPDATE_FIELDS) {
    const value = args[argKey];
    if (value !== undefined) trigger.set(column, value);
  }
  if (args.cron !== undefined) trigger.cron = args.cron;
  if (args.cron !== undefined || trigger.changed('active')) {
    trigger.nextFireAt = deriveNextFireAt({
      type: trigger.type as string,
      cron: trigger.cron,
      active: trigger.active as boolean,
    });
  }
};

export const updateTrigger = async (args: UpdateTriggerArgs) => {
  log('updateTrigger: id=%s', args.id);

  const trigger = await findTriggerOrThrow({ id: args.id });

  await assertTriggerUpdateWriterHolds({ trigger, update: args });

  const targetChanged =
    args.targetType !== undefined ||
    args.targetId !== undefined ||
    args.action !== undefined;

  await assertTriggerConfigValid({
    type: trigger.type as string,
    targetType: args.targetType ?? (trigger.targetType as string),
    targetId: args.targetId ?? (trigger.targetId as string),
    projectId: trigger.projectId as number,
    policyIds: args.policyIds ?? trigger.policyIds,
    action: args.action !== undefined ? args.action : trigger.action,
    cron: args.cron !== undefined ? args.cron : trigger.cron,
    ...effectiveEventFilter({ stored: trigger, args }),
    validateTarget: targetChanged,
  });

  const toolContext = await acceptStoredToolContextUpdate({
    toolContext: args.toolContext,
    projectId: trigger.projectId as number,
    secretRefs: 'resolved',
    isAllowed: args.writer.isAllowed,
  });

  if (args.name !== undefined && args.name !== trigger.name) {
    await assertNameAvailable({
      projectId: trigger.projectId as number,
      name: args.name,
    });
  }

  applyUpdateFields(trigger, { ...args, toolContext });
  // Whoever writes the trigger last is whom its firings act for.
  trigger.set(triggerAuthorColumns(args.writer));
  await trigger.save();

  return mapTrigger(await triggers.reload(trigger));
};

export const deleteTrigger = async (args: { id: string }) => {
  log('deleteTrigger: id=%s', args.id);
  const trigger = await db.Trigger.findOne({ where: { publicId: args.id } });
  if (!trigger) throw triggers.notFound(args.id);
  await trigger.destroy();
};

export const rotateTriggerSecret = async (args: { id: string }) => {
  log('rotateTriggerSecret: id=%s', args.id);
  const trigger = await findTriggerOrThrow({ id: args.id });
  if (trigger.type !== 'webhook') {
    throw new DomainError(
      'TRIGGER_ACTION_NOT_ALLOWED',
      'Only webhook triggers have a secret.'
    );
  }
  trigger.secret = encryptValue(generateSecret());
  await trigger.save();
  return mapTrigger(trigger, { includeSecret: true });
};
