import { Router } from '@ttoss/http-server';
import type { Context } from 'src/Context';
import { db } from 'src/db';
import { DomainError, notFound } from 'src/errors';
import type { RetrievalMode } from 'src/lib/conversationRetrieval';
import {
  createConversation,
  deleteConversation,
  getConversation,
  listConversations,
  updateConversation,
} from 'src/lib/conversations';
import { emptyPage } from 'src/lib/pagination';
import { readTagQuery } from 'src/lib/tags';

import { requireConversationAccess } from './conversationHelpers';
import { conversationSubResourcesRouter } from './conversationSubResources';
import {
  parsePagination,
  requestPrincipalFromCtx,
  requireAuth,
  resolveWriteProjectId,
} from './helpers';
import { resolveListScope } from './listScope';
import { compileReadPolicy } from './readPolicy';

const conversationsRouter = new Router<Context>();

conversationsRouter.get('/conversations', async (ctx: Context) => {
  requireAuth(ctx);

  const actorId = ctx.query.actor_id as string | undefined;
  const tags = readTagQuery(ctx.query.tags);
  const { limit, cursor } = parsePagination(ctx);

  const { projectIds, projectPublicId } = await resolveListScope({
    ctx,
    action: 'conversations:ListConversations',
    resourceType: 'conversation',
    projectSelector: 'optional',
  });

  const { where: policyWhere, hasAccess } = await compileReadPolicy({
    ctx,
    projectPublicId,
    projectIds,
    action: 'conversations:ListConversations',
    resourceType: 'conversation',
  });
  if (!hasAccess) {
    ctx.body = emptyPage({ limit, cursor });
    return;
  }

  ctx.body = await listConversations({
    projectIds,
    actorId,
    tags,
    policyWhere,
    limit,
    cursor,
  });
});

conversationsRouter.get(
  '/conversations/:conversation_id',
  async (ctx: Context) => {
    requireAuth(ctx);

    const conversation = await getConversation({
      id: ctx.params.conversation_id,
    });
    if (!conversation) {
      throw notFound({ noun: 'Conversation', id: ctx.params.conversation_id });
    }

    await requireConversationAccess({
      ctx,
      conversation,
      action: 'conversations:GetConversation',
      notFound: notFound({
        noun: 'Conversation',
        id: ctx.params.conversation_id,
      }),
    });

    ctx.body = conversation;
  }
);

conversationsRouter.post('/conversations', async (ctx: Context) => {
  requireAuth(ctx);
  const body = ctx.request.body as {
    project_id?: string;
    status?: string;
    name?: string | null;
    actor_id?: string | null;
    retrieval?: RetrievalMode | null;
  };

  const targetProjectId = await resolveWriteProjectId({
    ctx,
    projectPublicId: body.project_id,
    action: 'conversations:CreateConversation',
    resourceType: 'conversation',
  });
  let resolvedActorId: number | null = null;
  if (body.actor_id) {
    const actor = await db.Actor.findOne({
      where: { publicId: body.actor_id },
    });
    if (!actor) {
      throw new DomainError('VALIDATION_FAILED', 'Invalid actor ID');
    }
    resolvedActorId = actor.id;
  }

  const conversation = await createConversation({
    projectId: Number(targetProjectId),
    status: body.status,
    name: body.name ?? null,
    actorId: resolvedActorId,
    retrieval: body.retrieval ?? null,
  });
  ctx.status = 201;
  ctx.body = conversation;
});

conversationsRouter.patch(
  '/conversations/:conversation_id',
  async (ctx: Context) => {
    requireAuth(ctx);

    const body = ctx.request.body as {
      status?: string;
      name?: string | null;
      retrieval?: RetrievalMode | null;
    };

    if (
      body.status === undefined &&
      body.name === undefined &&
      body.retrieval === undefined
    ) {
      throw new DomainError(
        'VALIDATION_FAILED',
        'At least one of status, name or retrieval is required'
      );
    }

    const conversation = await getConversation({
      id: ctx.params.conversation_id,
    });

    if (!conversation) {
      throw notFound({ noun: 'Conversation', id: ctx.params.conversation_id });
    }

    await requireConversationAccess({
      ctx,
      conversation,
      action: 'conversations:UpdateConversation',
      notFound: notFound({
        noun: 'Conversation',
        id: ctx.params.conversation_id,
      }),
    });

    const updated = await updateConversation({
      id: ctx.params.conversation_id,
      status: body.status,
      name: body.name,
      retrieval: body.retrieval,
      embedAs: requestPrincipalFromCtx(ctx),
    });

    ctx.body = updated;
  }
);

conversationsRouter.delete(
  '/conversations/:conversation_id',
  async (ctx: Context) => {
    requireAuth(ctx);

    const conversation = await getConversation({
      id: ctx.params.conversation_id,
    });

    if (!conversation) {
      throw notFound({ noun: 'Conversation', id: ctx.params.conversation_id });
    }

    await requireConversationAccess({
      ctx,
      conversation,
      action: 'conversations:DeleteConversation',
      notFound: notFound({
        noun: 'Conversation',
        id: ctx.params.conversation_id,
      }),
    });

    await deleteConversation({ id: ctx.params.conversation_id });

    ctx.status = 204;
  }
);

conversationsRouter.use(conversationSubResourcesRouter.routes());
conversationsRouter.use(conversationSubResourcesRouter.allowedMethods());

export { conversationsRouter };
