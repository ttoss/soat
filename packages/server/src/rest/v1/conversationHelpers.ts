import type { Context } from 'src/Context';
import { DomainError } from 'src/errors';
import type { getConversation } from 'src/lib/conversations';
import { projectSrn } from 'src/lib/srnNames';
import { buildResourceTagContext } from 'src/lib/tags';

import { requireAllowed } from './resourceAccess';
import { assertServedActorItem } from './servedActor';

export type ConversationRecord = Awaited<ReturnType<typeof getConversation>>;

export const buildConversationContext = (
  conversation: NonNullable<ConversationRecord>
): Record<string, string> => {
  return buildResourceTagContext({
    resourceType: 'conversation',
    tags: conversation.tags,
  });
};

/**
 * Authorizes `action` on a conversation; one outside the actor the request
 * serves is `notFound`.
 */
export const requireConversationAccess = async (args: {
  ctx: Context;
  conversation: NonNullable<ConversationRecord>;
  action: string;
  notFound: DomainError;
}): Promise<void> => {
  const { conversation } = args;
  assertServedActorItem({
    ctx: args.ctx,
    actorId: conversation.actor_id,
    notFound: () => {
      return args.notFound;
    },
  });
  await requireAllowed({
    ctx: args.ctx,
    check: {
      projectPublicId: conversation.project_id!,
      action: args.action,
      resource: projectSrn({
        projectId: conversation.project_id!,
        type: 'conversation',
        id: conversation.id,
      }),
      context: buildConversationContext(conversation),
    },
    notFound: args.notFound,
  });
};

/** A transcript's `?order`: `asc` (default) or `desc`. */
export const parseMessageOrder = (
  order: unknown
): 'asc' | 'desc' | undefined => {
  if (order === undefined || order === 'asc' || order === 'desc') return order;
  throw new DomainError(
    'VALIDATION_FAILED',
    `order must be asc or desc; got ${JSON.stringify(order)}.`,
    { field: 'order' }
  );
};
