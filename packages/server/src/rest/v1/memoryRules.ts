import type { MemoryRuleEvent } from '@soat/postgresdb';
import { Router } from '@ttoss/http-server';
import type { Context } from 'src/Context';
import { notFound } from 'src/errors';
import {
  assertSourceAgentIds,
  resolveMemoryRuleRefs,
} from 'src/lib/memoryRuleRefs';
import {
  createMemoryRule,
  deleteMemoryRule,
  getMemoryRule,
  listMemoryRules,
  updateMemoryRule,
} from 'src/lib/memoryRules';
import { findMemoryStoreScope, getMemoryStore } from 'src/lib/memoryStores';
import { emptyPage } from 'src/lib/pagination';
import { projectSrn } from 'src/lib/srnNames';
import { setAuditResourceHint } from 'src/middleware/audit';

import { parsePagination, requireAuth } from './helpers';
import { resolveListScope } from './listScope';
import { requireMemoryStore } from './memoryStoreAccess';
import { compileReadPolicy } from './readPolicy';
import { resourceRefusal } from './resourceAccess';

const memoryRulesRouter = new Router<Context>();

type RuleBody = {
  on?: MemoryRuleEvent;
  source_agent_ids?: string[] | null;
  agent_id?: string | null;
  tool_id?: string | null;
  action?: string | null;
  preset_parameters?: Record<string, unknown> | null;
  prompt?: string | null;
  ai_provider_id?: string | null;
  model?: string | null;
  enabled?: boolean;
  policy_ids?: string[];
};

/**
 * `memory_store_id` is `required` in the spec, so `strictFields` has already
 * answered `400` for a body without it before a handler runs. Typed as present
 * rather than re-checked here: a second guard on the same field would be dead
 * code claiming to be a safety net.
 */
type CreateBody = RuleBody & { memory_store_id: string };

type StoreScope = {
  id: number;
  projectId: number;
  publicId: string;
  projectPublicId: string;
  tags: Record<string, string> | null;
};

/**
 * Authorizes `action` against the memory store, with the store's tags as the
 * condition context, and returns its internal scope.
 */
const authorizeStore = async (args: {
  ctx: Context;
  memoryStorePublicId: string;
  action: string;
}): Promise<StoreScope> => {
  const store = await requireMemoryStore({
    ctx: args.ctx,
    memoryStorePublicId: args.memoryStorePublicId,
    action: args.action,
  });
  const scope = await findMemoryStoreScope({ id: args.memoryStorePublicId });
  return {
    ...scope!,
    publicId: args.memoryStorePublicId,
    projectPublicId: store.project_id!,
    tags: store.tags ?? null,
  };
};

/**
 * Loads the rule a request names and authorizes `action` on
 * `srn:project/<pid>/memory_store/<sid>/memory_rule/<id>`, then on its store,
 * as the rule list does. The rule's own name is asked first, so admission
 * sees it. The rule is read unscoped: its project is its store's.
 */
const authorizeRule = async (args: {
  ctx: Context;
  ruleId: string;
  action: string;
}): Promise<StoreScope> => {
  requireAuth(args.ctx);
  const rule = await getMemoryRule({ id: args.ruleId });
  const store = await getMemoryStore({ id: rule.memory_store_id });
  if (store) {
    const projectPublicId = store.project_id!;
    const resource = projectSrn({
      projectId: projectPublicId,
      parent: { type: 'memory_store', id: store.id },
      type: 'memory_rule',
      id: rule.id,
    });
    const allowed = await args.ctx.authUser.isAllowed({
      projectPublicId,
      action: args.action,
      resource,
      tagBags: [store.tags ?? {}],
    });
    if (!allowed) {
      throw await resourceRefusal({
        ctx: args.ctx,
        projectPublicId,
        notFound: notFound({ noun: 'MemoryRule', id: args.ruleId }),
        action: args.action,
        resource,
      });
    }
  }
  return authorizeStore({
    ctx: args.ctx,
    memoryStorePublicId: rule.memory_store_id,
    action: args.action,
  });
};

const resolveWriteRefs = async (args: {
  body: RuleBody;
  projectId: number;
}) => {
  await assertSourceAgentIds({
    projectId: args.projectId,
    sourceAgentIds: args.body.source_agent_ids,
  });
  return resolveMemoryRuleRefs({
    projectId: args.projectId,
    agentId: args.body.agent_id,
    toolId: args.body.tool_id,
    aiProviderId: args.body.ai_provider_id,
  });
};

const writeArgs = (body: RuleBody) => {
  return {
    on: body.on,
    sourceAgentIds: body.source_agent_ids,
    action: body.action,
    presetParameters: body.preset_parameters,
    prompt: body.prompt,
    model: body.model,
    enabled: body.enabled,
    policyIds: body.policy_ids,
  };
};

memoryRulesRouter.get('/memory-rules', async (ctx: Context) => {
  requireAuth(ctx);

  const memoryStorePublicId = ctx.query.memory_store_id as string | undefined;

  // Scoped to one store, the store authorizes; unscoped, the project scope
  // every listing uses does. Either way each rule is narrowed by the compiled
  // clause, and no access yields an empty page rather than an error.
  const action = 'memories:ListMemoryRules';
  if (memoryStorePublicId) {
    const store = await authorizeStore({ ctx, memoryStorePublicId, action });
    const { where: policyWhere, hasAccess } = await compileReadPolicy({
      ctx,
      projectPublicId: store.projectPublicId,
      projectIds: undefined,
      action,
      resourceType: 'memory_rule',
      parent: { id: store.publicId, tags: store.tags },
    });
    ctx.body = hasAccess
      ? await listMemoryRules({
          memoryStoreId: store.id,
          policyWhere,
          ...parsePagination(ctx),
        })
      : emptyPage(parsePagination(ctx));
    return;
  }

  // Passed through, never defaulted to `[]`: `undefined` is an unrestricted
  // (admin) scope, and collapsing it into an empty array would answer an
  // empty page instead of everything.
  const { projectIds, projectPublicId } = await resolveListScope({
    ctx,
    action: 'memories:ListMemoryRules',
    resourceType: 'memory_store',
    projectSelector: 'optional',
  });
  const { where: policyWhere, hasAccess } = await compileReadPolicy({
    ctx,
    projectPublicId,
    projectIds,
    action,
    resourceType: 'memory_rule',
  });
  ctx.body = hasAccess
    ? await listMemoryRules({
        projectIds,
        policyWhere,
        ...parsePagination(ctx),
      })
    : emptyPage(parsePagination(ctx));
});

memoryRulesRouter.get('/memory-rules/:memory_rule_id', async (ctx: Context) => {
  requireAuth(ctx);

  await authorizeRule({
    ctx,
    ruleId: ctx.params.memory_rule_id,
    action: 'memories:GetMemoryRule',
  });

  ctx.body = await getMemoryRule({ id: ctx.params.memory_rule_id });
});

memoryRulesRouter.post('/memory-rules', async (ctx: Context) => {
  requireAuth(ctx);
  const body = ctx.request.body as CreateBody;

  const store = await authorizeStore({
    ctx,
    memoryStorePublicId: body.memory_store_id,
    action: 'memories:CreateMemoryRule',
  });

  const refs = await resolveWriteRefs({ body, projectId: store.projectId });

  ctx.status = 201;
  ctx.body = await createMemoryRule({
    memoryStoreId: store.id,
    ...writeArgs(body),
    ...refs,
    writer: ctx.authUser,
  });
});

memoryRulesRouter.patch(
  '/memory-rules/:memory_rule_id',
  async (ctx: Context) => {
    requireAuth(ctx);
    const body = ctx.request.body as RuleBody;

    const store = await authorizeRule({
      ctx,
      ruleId: ctx.params.memory_rule_id,
      action: 'memories:UpdateMemoryRule',
    });

    const refs = await resolveWriteRefs({ body, projectId: store.projectId });

    ctx.body = await updateMemoryRule({
      id: ctx.params.memory_rule_id,
      ...writeArgs(body),
      ...refs,
      writer: ctx.authUser,
    });
  }
);

memoryRulesRouter.delete(
  '/memory-rules/:memory_rule_id',
  async (ctx: Context) => {
    requireAuth(ctx);

    const store = await authorizeRule({
      ctx,
      ruleId: ctx.params.memory_rule_id,
      action: 'memories:DeleteMemoryRule',
    });

    // `204 No Content` leaves the audit middleware no body to backfill the
    // project and SRN from, so it is handed the resolved resource first.
    setAuditResourceHint(ctx, {
      projectPublicId: store.projectPublicId,
      resourceSrn: projectSrn({
        projectId: store.projectPublicId,
        parent: { type: 'memory_store', id: store.publicId },
        type: 'memory_rule',
        id: ctx.params.memory_rule_id,
      }),
      resourcePublicId: ctx.params.memory_rule_id,
    });

    await deleteMemoryRule({ id: ctx.params.memory_rule_id });
    ctx.status = 204;
  }
);

export { memoryRulesRouter };
