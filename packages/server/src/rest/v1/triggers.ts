import { Router } from '@ttoss/http-server';
import type { AuthUser, Context } from 'src/Context';
import { DomainError, notFound } from 'src/errors';
import { callerDenied } from 'src/lib/authorizationDenial';
import { emptyPage } from 'src/lib/pagination';
import { projectSrn } from 'src/lib/srnNames';
import { mayStart, startCheck } from 'src/lib/startActions';
import { sanitizeCallerToolContext } from 'src/lib/toolContext';
import { fireTriggerNow } from 'src/lib/triggerDispatch';
import { getTriggerFiring, listTriggerFirings } from 'src/lib/triggerFirings';
import {
  countTriggers,
  createTrigger,
  deleteTrigger,
  firingOf,
  getTrigger,
  getTriggerSecret,
  listTriggers,
  readTriggerEvents,
  rotateTriggerSecret,
  TRIGGER_TARGET_TYPES,
  TRIGGER_TYPES,
  updateTrigger,
} from 'src/lib/triggers';

import {
  type AuthenticatedContext,
  parseEnumQuery,
  parseNullableToolContextBody,
  parsePagination,
  parseToolContextBody,
  requireAuth,
  resolveWriteProjectId,
} from './helpers';
import { resolveListScope } from './listScope';
import { compileChildList } from './readPolicy';
import { requireAllowed } from './resourceAccess';
import { resourcePins } from './resourcePins';

const triggersRouter = new Router<Context>();

/** `type` and `target_type`, read once for the list and its count. */
const readTriggerListFilters = (ctx: Context) => {
  return {
    type: parseEnumQuery({ ctx, name: 'type', allowed: TRIGGER_TYPES }),
    targetType: parseEnumQuery({
      ctx,
      name: 'target_type',
      allowed: TRIGGER_TARGET_TYPES,
    }),
  };
};

triggersRouter.get('/triggers', async (ctx: Context) => {
  requireAuth(ctx);

  const { projectIds } = await resolveListScope({
    ctx,
    action: 'triggers:ListTriggers',
    resourceType: 'trigger',
    projectSelector: 'optional',
  });
  ctx.body = await listTriggers({
    projectIds,
    ...readTriggerListFilters(ctx),
    ...parsePagination(ctx),
  });
});

triggersRouter.get('/triggers/count', async (ctx: Context) => {
  requireAuth(ctx);

  const { projectIds } = await resolveListScope({
    ctx,
    action: 'triggers:ListTriggers',
    resourceType: 'trigger',
    projectSelector: 'optional',
  });
  ctx.body = await countTriggers({
    projectIds,
    ...readTriggerListFilters(ctx),
  });
});

/**
 * Authorizes `action` on a loaded trigger against its own SRN; a refusal is
 * `resourceRefusal`'s.
 */
const authorizeTrigger = async (args: {
  ctx: AuthenticatedContext;
  trigger: { id: string; project_id?: string };
  action: string;
}): Promise<void> => {
  const projectPublicId = args.trigger.project_id!;
  await requireAllowed({
    ctx: args.ctx,
    check: {
      projectPublicId,
      action: args.action,
      resource: projectSrn({
        projectId: projectPublicId,
        type: 'trigger',
        id: args.trigger.id,
      }),
    },
    notFound: notFound({ noun: 'Trigger', id: args.trigger.id }),
  });
};

triggersRouter.get('/triggers/:trigger_id', async (ctx: Context) => {
  requireAuth(ctx);

  const trigger = await getTrigger({ id: ctx.params.trigger_id });

  await authorizeTrigger({ ctx, trigger, action: 'triggers:GetTrigger' });

  ctx.body = trigger;
});

triggersRouter.post('/triggers', async (ctx: Context) => {
  requireAuth(ctx);
  const body = ctx.request.body as {
    project_id?: string;
    name: string;
    description?: string;
    type: string;
    target_type: string;
    target_id: string;
    action?: string;
    input?: Record<string, unknown>;
    tool_context?: unknown;
    cron?: string;
    events?: string[];
    event_pattern?: string;
    event_resources?: string[];
    event_data?: Record<string, unknown>;
    active?: boolean;
    policy_ids: string[];
  };

  const targetProjectId = await resolveWriteProjectId({
    ctx,
    projectPublicId: body.project_id,
    action: 'triggers:CreateTrigger',
    resourceType: 'trigger',
  });
  const trigger = await createTrigger({
    projectId: Number(targetProjectId),
    policyIds: body.policy_ids,
    name: body.name,
    description: body.description,
    type: body.type,
    targetType: body.target_type,
    targetId: body.target_id,
    action: body.action,
    input: body.input,
    toolContext: parseToolContextBody({
      raw: body.tool_context,
      reservedPrefix: 'refuse',
    }),
    cron: body.cron,
    events: readTriggerEvents({
      events: body.events,
      eventPattern: body.event_pattern,
    }),
    eventResources: body.event_resources,
    eventData: body.event_data,
    active: body.active,
    writer: ctx.authUser,
  });

  ctx.status = 201;
  ctx.body = trigger;
});

/** A caller-supplied object that lays something over the stored firing. */
const carriesFields = (value: unknown): boolean => {
  return (
    typeof value === 'object' && value !== null && Object.keys(value).length > 0
  );
};

/**
 * The caller must be able to start the target themselves, with the input the
 * firing runs on; `403` otherwise.
 */
const assertCallerMayStart = async (args: {
  authUser: AuthUser;
  projectPublicId: string;
  targetType: string;
  targetId: string;
  input: Record<string, unknown>;
}): Promise<void> => {
  const firing = firingOf(args);
  const canStartTarget = await mayStart({
    isAllowed: args.authUser.isAllowed,
    projectPublicId: args.projectPublicId,
    ...firing,
  });
  if (!canStartTarget) {
    const { action, resource } = await startCheck({
      projectPublicId: args.projectPublicId,
      ...firing,
    });
    throw callerDenied({ authUser: args.authUser, action, resource });
  }
};

triggersRouter.patch('/triggers/:trigger_id', async (ctx: Context) => {
  requireAuth(ctx);

  const trigger = await getTrigger({ id: ctx.params.trigger_id });

  await authorizeTrigger({ ctx, trigger, action: 'triggers:UpdateTrigger' });

  const body = ctx.request.body as {
    name?: string;
    description?: string | null;
    target_type?: string;
    target_id?: string;
    action?: string | null;
    input?: Record<string, unknown> | null;
    tool_context?: unknown;
    cron?: string | null;
    events?: string[];
    event_pattern?: string;
    event_resources?: string[] | null;
    event_data?: Record<string, unknown> | null;
    active?: boolean;
    policy_ids?: string[];
  };

  const toolContext = parseNullableToolContextBody({
    raw: body.tool_context,
    reservedPrefix: 'refuse',
  });

  const updated = await updateTrigger({
    id: ctx.params.trigger_id,
    name: body.name,
    description: body.description,
    targetType: body.target_type,
    targetId: body.target_id,
    action: body.action,
    input: body.input,
    toolContext,
    cron: body.cron,
    events: readTriggerEvents({
      events: body.events,
      eventPattern: body.event_pattern,
    }),
    eventResources: body.event_resources,
    eventData: body.event_data,
    active: body.active,
    policyIds: body.policy_ids,
    writer: ctx.authUser,
  });

  ctx.body = updated;
});

triggersRouter.delete('/triggers/:trigger_id', async (ctx: Context) => {
  requireAuth(ctx);

  const trigger = await getTrigger({ id: ctx.params.trigger_id });

  await authorizeTrigger({ ctx, trigger, action: 'triggers:DeleteTrigger' });

  await deleteTrigger({ id: ctx.params.trigger_id });
  ctx.status = 204;
});

triggersRouter.post('/triggers/:trigger_id/fire', async (ctx: Context) => {
  requireAuth(ctx);

  // No recursion: work a firing began cannot fire a trigger.
  if (ctx.authUser.work?.trigger) {
    throw new DomainError(
      'TRIGGER_RECURSION_FORBIDDEN',
      'A trigger-scoped credential cannot fire a trigger.'
    );
  }

  const trigger = await getTrigger({ id: ctx.params.trigger_id });

  await authorizeTrigger({ ctx, trigger, action: 'triggers:FireTrigger' });

  const body = ctx.request.body as {
    input?: Record<string, unknown>;
    tool_context?: unknown;
  };

  const toolContext = parseToolContextBody({
    raw: body.tool_context,
    reservedPrefix: 'refuse',
  });

  if (carriesFields(body.input) || carriesFields(toolContext)) {
    await assertCallerMayStart({
      authUser: ctx.authUser,
      projectPublicId: trigger.project_id!,
      targetType: trigger.target_type as string,
      targetId: trigger.target_id as string,
      input: {
        ...(trigger.input as Record<string, unknown> | null),
        ...body.input,
      },
    });
  }

  const firing = await fireTriggerNow({
    triggerPublicId: ctx.params.trigger_id,
    source: 'manual',
    fireInput: body.input,
    // The fired half is caller data on a live request, and a firing whose
    // target is a tool reaches it with no generation in between — so the
    // reserved identity keys are stripped here, where the caller's bytes
    // arrive, rather than trusted.
    fireToolContext: sanitizeCallerToolContext(toolContext),
    caller: ctx.authUser,
  });

  ctx.status = 200;
  ctx.body = firing;
});

triggersRouter.get('/trigger-firings', async (ctx: Context) => {
  requireAuth(ctx);

  const triggerPublicId = ctx.query.trigger_id as string | undefined;
  if (!triggerPublicId) {
    throw new DomainError('VALIDATION_FAILED', 'trigger_id is required.');
  }

  // The list is judged on the trigger's firings, then narrowed to the firings
  // evaluation allows.
  const trigger = await getTrigger({ id: triggerPublicId });
  const projectPublicId = trigger.project_id!;
  await requireAllowed({
    ctx,
    check: {
      projectPublicId,
      action: 'triggers:ListTriggerFirings',
      resource: projectSrn({
        projectId: projectPublicId,
        type: 'trigger_firing',
        parent: { type: 'trigger', id: trigger.id },
      }),
    },
    notFound: notFound({ noun: 'Trigger', id: trigger.id }),
  });
  const policyWhere = await compileChildList({
    ctx,
    projectPublicId,
    action: 'triggers:ListTriggerFirings',
    resourceType: 'trigger_firing',
    parentId: trigger.id,
  });

  ctx.body =
    policyWhere === null
      ? emptyPage(parsePagination(ctx))
      : await listTriggerFirings({
          triggerPublicId,
          policyWhere,
          ...parsePagination(ctx),
        });
});

const firingPins = resourcePins({ listOperation: 'listTriggerFirings' });

triggersRouter.get('/trigger-firings/:firing_id', async (ctx: Context) => {
  requireAuth(ctx);

  const firing = await getTriggerFiring({ id: ctx.params.firing_id });

  await requireAllowed({
    ctx,
    check: {
      projectPublicId: firing.project_id!,
      action: 'triggers:GetTriggerFiring',
      resource: projectSrn({
        projectId: firing.project_id!,
        type: 'trigger_firing',
        parent: { type: 'trigger', id: firing.trigger_id! },
        id: firing.id,
      }),
    },
    notFound: notFound({ noun: 'Trigger firing', id: ctx.params.firing_id }),
  });

  ctx.body = firingPins.assertItem({
    ctx,
    item: firing,
    notFound: () => {
      return notFound({ noun: 'Trigger firing', id: ctx.params.firing_id });
    },
  });
});

triggersRouter.get('/triggers/:trigger_id/secret', async (ctx: Context) => {
  requireAuth(ctx);

  const trigger = await getTrigger({ id: ctx.params.trigger_id });

  await authorizeTrigger({ ctx, trigger, action: 'triggers:GetTriggerSecret' });

  ctx.body = await getTriggerSecret({ id: ctx.params.trigger_id });
});

triggersRouter.post(
  '/triggers/:trigger_id/rotate-secret',
  async (ctx: Context) => {
    requireAuth(ctx);

    const trigger = await getTrigger({ id: ctx.params.trigger_id });

    await authorizeTrigger({
      ctx,
      trigger,
      action: 'triggers:RotateTriggerSecret',
    });

    ctx.body = await rotateTriggerSecret({ id: ctx.params.trigger_id });
  }
);

export { triggersRouter };
