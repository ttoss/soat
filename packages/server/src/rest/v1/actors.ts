import { Router } from '@ttoss/http-server';
import type { Context } from 'src/Context';
import { DomainError } from 'src/errors';
import { createActor, findOrCreateActor } from 'src/lib/actorCreation';
import {
  linkActorIdentity,
  listActorIdentities,
  unlinkActorIdentity,
} from 'src/lib/actorIdentities';
import type { IdentitySource } from 'src/lib/actorIdentityStore';
import {
  actors,
  deleteActor,
  getActor,
  listActors,
  resolveActorLinkedIds,
  updateActor,
  validateActorExclusivity,
} from 'src/lib/actors';
import { emptyPage } from 'src/lib/pagination';
import { readsShowing } from 'src/lib/permissionCatalog';
import { principalFromAuthUser } from 'src/lib/principals';
import { assertNoSystemTagKeys, readTagBag, readTagQuery } from 'src/lib/tags';

import {
  type AuthenticatedContext,
  parsePagination,
  requireAuth,
  resolveWriteProjectId,
} from './helpers';
import { resolveListScope } from './listScope';
import { compileReadPolicy } from './readPolicy';
import { makeItemRouteAuthorizer } from './resourceAccess';
import { declareBodyTags } from './tagRoutes';

const actorsRouter = new Router<Context>();

/**
 * These routes name the actor's own SRN and its tags; the shared preamble adds
 * the tenant-boundary half, so a credential pinned to another project gets its
 * own `API_KEY_PROJECT_SCOPE` rather than an opaque `Forbidden`.
 *
 * `refuse` on the read too. Whether a denied read should hide the actor
 * instead — as tools and agents do — is a contract change of its own, not a
 * side effect of sharing a preamble.
 */
const actorAccess = makeItemRouteAuthorizer({
  findScope: actors.findScope,
  resourceType: 'actor',
  shownBy: readsShowing({ module: 'actors', noun: 'Actor' }),
  param: 'actor_id',
  label: 'Actor',
});

/** An identity the request links is the caller's: the principal it names. */
const callerSource = (ctx: AuthenticatedContext): IdentitySource => {
  return { type: 'caller', principal: principalFromAuthUser(ctx.authUser) };
};

type CreateActorBody = {
  project_id?: string;
  name: string;
  external_id?: string;
  instructions?: string | null;
  agent_id?: string;
  chat_id?: string;
};

actorsRouter.get('/actors', async (ctx: Context) => {
  requireAuth(ctx);

  const externalId = ctx.query.external_id as string | undefined;
  const name = ctx.query.name as string | undefined;
  const agentId = ctx.query.agent_id as string | undefined;
  const chatId = ctx.query.chat_id as string | undefined;
  const conversationId = ctx.query.conversation_id as string | undefined;
  const tags = readTagQuery(ctx.query.tags);
  const { limit, cursor } = parsePagination(ctx);

  const { projectIds, projectPublicId } = await resolveListScope({
    ctx,
    action: 'actors:ListActors',
    resourceType: 'actor',
    projectSelector: 'optional',
  });

  const { where: policyWhere, hasAccess } = await compileReadPolicy({
    ctx,
    projectPublicId,
    projectIds,
    action: 'actors:ListActors',
    resourceType: 'actor',
  });
  if (!hasAccess) {
    ctx.body = emptyPage({ limit, cursor });
    return;
  }

  ctx.body = await listActors({
    projectIds,
    externalId,
    name,
    agentId,
    chatId,
    conversationId,
    tags,
    policyWhere,
    limit,
    cursor,
  });
});

actorsRouter.get('/actors/:actor_id', async (ctx: Context) => {
  await actorAccess.authorize({
    ctx,
    action: 'actors:GetActor',
    onDenied: 'refuse',
  });

  ctx.body = await getActor({ id: ctx.params.actor_id });
});

const performCreateActor = async (args: {
  project: { id: number };
  source: IdentitySource;
  body: CreateActorBody;
  agentDbId: number | undefined;
  chatDbId: number | undefined;
}): Promise<{ status: 200 | 201; actor: unknown }> => {
  const instructions = args.body.instructions ?? null;

  if (args.body.external_id !== undefined) {
    const result = await findOrCreateActor({
      projectId: args.project.id!,
      externalId: args.body.external_id,
      name: args.body.name,
      instructions,
      agentId: args.agentDbId,
      chatId: args.chatDbId,
      source: args.source,
    });
    return { status: result.created ? 201 : 200, actor: result.actor };
  }

  const actor = await createActor({
    projectId: args.project.id!,
    name: args.body.name,
    externalId: args.body.external_id,
    instructions,
    agentId: args.agentDbId,
    chatId: args.chatDbId,
    source: args.source,
  });

  return { status: 201 as const, actor };
};

const validateCreateActorBody = (body: CreateActorBody): string | null => {
  return validateActorExclusivity({
    agentId: body.agent_id,
    chatId: body.chat_id,
  });
};

actorsRouter.post('/actors', async (ctx: Context) => {
  requireAuth(ctx);
  const body = ctx.request.body as CreateActorBody;
  const validationError = validateCreateActorBody(body);
  if (validationError) {
    throw new DomainError('VALIDATION_FAILED', validationError);
  }

  const targetProjectId = await resolveWriteProjectId({
    ctx,
    projectPublicId: body.project_id,
    action: 'actors:CreateActor',
    resourceType: 'actor',
  });
  const projectDbId = Number(targetProjectId);
  const resolved = await resolveActorLinkedIds({
    agentId: body.agent_id,
    chatId: body.chat_id,
    projectId: projectDbId,
  });

  const result = await performCreateActor({
    project: { id: projectDbId },
    source: callerSource(ctx),
    body,
    agentDbId: resolved.agentId ?? undefined,
    chatDbId: resolved.chatId ?? undefined,
  });

  ctx.status = result.status;
  ctx.body = result.actor;
});

actorsRouter.delete('/actors/:actor_id', async (ctx: Context) => {
  await actorAccess.authorizeWrite({ ctx, action: 'actors:DeleteActor' });

  await deleteActor({ id: ctx.params.actor_id });
  ctx.status = 204;
});

actorsRouter.patch('/actors/:actor_id', async (ctx: Context) => {
  declareBodyTags(ctx);
  requireAuth(ctx);
  await actorAccess.authorizeWrite({ ctx, action: 'actors:UpdateActor' });

  const body = ctx.request.body as {
    name?: string;
    external_id?: string;
    instructions?: string | null;
    agent_id?: string | null;
    chat_id?: string | null;
    tags?: unknown;
  };

  const updated = await updateActor({
    id: ctx.params.actor_id,
    name: body.name,
    externalId: body.external_id,
    instructions: body.instructions,
    agentId: body.agent_id,
    chatId: body.chat_id,
    tags: assertNoSystemTagKeys(readTagBag(body.tags)),
    source: callerSource(ctx),
  });

  ctx.body = updated;
});

actorsRouter.get('/actors/:actor_id/identities', async (ctx: Context) => {
  await actorAccess.authorize({
    ctx,
    action: 'actors:ListActorIdentities',
    onDenied: 'refuse',
  });
  ctx.body = await listActorIdentities({
    id: ctx.params.actor_id,
    ...parsePagination(ctx),
  });
});

actorsRouter.post('/actors/:actor_id/identities', async (ctx: Context) => {
  requireAuth(ctx);
  await actorAccess.authorizeWrite({
    ctx,
    action: 'actors:LinkActorIdentity',
  });
  const { identity } = ctx.request.body as { identity: string };
  const linked = await linkActorIdentity({
    id: ctx.params.actor_id,
    identity,
    source: callerSource(ctx),
  });
  ctx.status = linked.created ? 201 : 200;
  ctx.body = linked.identity;
});

actorsRouter.delete(
  '/actors/:actor_id/identities/:identity',
  async (ctx: Context) => {
    await actorAccess.authorizeWrite({
      ctx,
      action: 'actors:UnlinkActorIdentity',
    });
    await unlinkActorIdentity({
      id: ctx.params.actor_id,
      identity: ctx.params.identity,
    });
    ctx.status = 204;
  }
);

export { actorsRouter };
