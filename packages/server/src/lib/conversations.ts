import { hasPolicyConstraints } from '@ttoss/iam-postgresdb';

import { db } from '../db';
import { mapMessage } from './conversationMessages';
import {
  embedConversationBacklog,
  retrievalEmbeds,
  type RetrievalMode,
} from './conversationRetrieval';
import { destroyConversation } from './conversationTurnDocuments';
import {
  askEmbeddingWrite,
  type EmbeddingWriteAsk,
} from './embeddingAdmission';
import { assertEnumField } from './enumField';
import { emitResourceEvent } from './eventBus';
import { emptyPage, paginatedList } from './pagination';
import {
  type CompiledPolicy,
  registerResourceFieldMap,
} from './policyCompiler';
import type { RequestPrincipal } from './principals';
import { projectScopeWhere } from './projectScope';
import { makeResourceAccessor } from './resourceAccessor';
import { rowSrn } from './srnNames';
import { applyTagFilter, mergeTags } from './tags';

export type { CompiledPolicy };

export const CONVERSATION_STATUSES = ['open', 'closed'] as const;

registerResourceFieldMap({
  resourceType: 'conversation',
  publicIdColumn: { column: 'publicId' },
  tagsColumn: { column: 'tags' },
});

type ConversationRow = InstanceType<(typeof db)['Conversation']> & {
  project?: InstanceType<(typeof db)['Project']>;
  actor?: InstanceType<(typeof db)['Actor']> | null;
};

const conversationIncludes = () => {
  return [
    { model: db.Project, as: 'project' },
    { model: db.Actor, as: 'actor' },
  ];
};

export const conversations = makeResourceAccessor<ConversationRow>({
  model: () => {
    return db.Conversation;
  },
  includes: conversationIncludes,
  label: 'Conversation',
});

const mapConversation = (conversation: ConversationRow) => {
  return {
    id: conversation.publicId,
    srn: rowSrn({ type: 'conversation', row: conversation }),
    project_id: conversation.project?.publicId,
    actor_id: conversation.actor?.publicId ?? null,
    name: conversation.name ?? null,
    status: conversation.status,
    retrieval: conversation.retrieval ?? null,
    tags: conversation.tags ?? undefined,
    created_at: conversation.createdAt,
    updated_at: conversation.updatedAt,
  };
};

export const listConversations = async (args: {
  projectIds?: number[];
  actorId?: string;
  tags?: Record<string, string>;
  policyWhere?: Record<string, unknown>;
  limit?: number;
  cursor?: string;
}) => {
  if (args.projectIds !== undefined && args.projectIds.length === 0) {
    return emptyPage(args);
  }

  const where: Record<string, unknown> = {};

  Object.assign(where, projectScopeWhere({ projectIds: args.projectIds }));
  applyTagFilter({ where, tags: args.tags });

  if (args.actorId !== undefined) {
    const actor = await db.Actor.findOne({ where: { publicId: args.actorId } });
    if (!actor) {
      return emptyPage(args);
    }
    where.actorId = actor.id;
  }

  if (args.policyWhere) {
    Object.assign(where, args.policyWhere);
  }

  return paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: {
      projectIds: args.projectIds,
      actorId: args.actorId,
      tags: args.tags,
    },
    where: hasPolicyConstraints(where) ? where : undefined,
    order: [['createdAt', 'ASC']],
    query: ({ where: pageWhere, limit, order }) => {
      return db.Conversation.findAll({
        where: pageWhere,
        include: [
          { model: db.Project, as: 'project' },
          { model: db.Actor, as: 'actor' },
        ],
        order,
        limit,
      });
    },
    map: mapConversation,
  });
};

export const getConversation = async (args: { id: string }) => {
  const conversation = await conversations.findByPublicId({ id: args.id });

  if (!conversation) {
    return null;
  }

  return mapConversation(conversation);
};

export const createConversation = async (args: {
  projectId: number;
  status?: string;
  name?: string | null;
  actorId?: number | null;
  retrieval?: RetrievalMode | null;
}) => {
  assertEnumField({
    field: 'status',
    value: args.status,
    allowed: CONVERSATION_STATUSES,
  });

  const conversation = await db.Conversation.create({
    projectId: args.projectId,
    status: args.status ?? 'open',
    name: args.name ?? null,
    actorId: args.actorId ?? null,
    retrieval: args.retrieval ?? null,
  });

  const conversationWithAssociations = await conversations.reload(conversation);

  const mapped = mapConversation(conversationWithAssociations);

  emitResourceEvent({
    type: 'conversations.created',
    projectId: conversationWithAssociations!.projectId,
    projectPublicId: mapped.project_id!,
    resourceType: 'conversation',
    resourceId: mapped.id,
    data: mapped,
  });

  return mapped;
};

/** The ask of a `retrieval` change that embeds the backlog; `null` when it does not. */
const askBacklogEmbedding = async (args: {
  projectId: number;
  retrieval: RetrievalMode | null | undefined;
  embedAs: RequestPrincipal | null;
}): Promise<EmbeddingWriteAsk | null> => {
  if (args.retrieval === undefined) return null;
  if (!(await retrievalEmbeds({ ...args, retrieval: args.retrieval }))) {
    return null;
  }
  return askEmbeddingWrite({
    projectId: args.projectId,
    principal: args.embedAs,
    work: 'The conversation backlog embed',
  });
};

export const updateConversation = async (args: {
  id: string;
  name?: string | null;
  status?: string;
  retrieval?: RetrievalMode | null;
  /** Who embedding the backlog acts as, when the change switches retrieval on. */
  embedAs: RequestPrincipal | null;
}) => {
  assertEnumField({
    field: 'status',
    value: args.status,
    allowed: CONVERSATION_STATUSES,
  });

  const conversation = await db.Conversation.findOne({
    where: { publicId: args.id },
  });

  if (!conversation) {
    return null;
  }

  const updates: Record<string, unknown> = {};
  if (args.name !== undefined) {
    updates.name = args.name;
  }
  if (args.status !== undefined) {
    updates.status = args.status;
  }
  if (args.retrieval !== undefined) {
    updates.retrieval = args.retrieval;
  }

  const backlogAsk = await askBacklogEmbedding({
    projectId: conversation.projectId,
    retrieval: args.retrieval,
    embedAs: args.embedAs,
  });

  await conversation.update(updates);

  // Switching retrieval on makes the whole conversation retrievable, not just
  // what is said next — otherwise the turns that prompted the switch stay
  // invisible to the vector channel forever.
  if (backlogAsk) {
    await embedConversationBacklog({
      conversationId: conversation.id as number,
      projectId: conversation.projectId,
      ask: backlogAsk,
    });
  }

  const updated = await conversations.reload(conversation);

  const mapped = mapConversation(updated);

  emitResourceEvent({
    type: 'conversations.updated',
    projectId: updated.projectId,
    projectPublicId: mapped.project_id!,
    resourceType: 'conversation',
    resourceId: mapped.id,
    data: mapped,
  });

  return mapped;
};

export const deleteConversation = async (args: { id: string }) => {
  const conversation = await db.Conversation.findOne({
    where: { publicId: args.id },
  });

  if (!conversation) {
    return null;
  }

  const projectId = conversation.projectId;
  // Mapped before the delete: the event carries the conversation as it stood.
  const record = mapConversation(await conversations.reload(conversation));

  await destroyConversation({ conversationId: conversation.id as number });

  emitResourceEvent({
    type: 'conversations.deleted',
    projectId,
    resourceType: 'conversation',
    resourceId: args.id,
    data: record,
  });

  return { id: args.id };
};

export const getConversationTags = async (args: { id: string }) => {
  const conversation = await db.Conversation.findOne({
    where: { publicId: args.id },
  });

  if (!conversation) {
    return null;
  }

  return conversation.tags ?? {};
};

export const updateConversationTags = async (args: {
  id: string;
  tags: Record<string, string>;
  merge?: boolean;
}) => {
  const conversation = await db.Conversation.findOne({
    where: { publicId: args.id },
  });

  if (!conversation) {
    return null;
  }

  const newTags = mergeTags({
    current: conversation.tags,
    incoming: args.tags,
    merge: args.merge,
  });
  await conversation.update({ tags: newTags });

  const updated = await conversations.reload(conversation);

  const mapped = mapConversation(updated);

  emitResourceEvent({
    type: 'conversations.updated',
    projectId: updated.projectId,
    projectPublicId: mapped.project_id!,
    resourceType: 'conversation',
    resourceId: mapped.id,
    data: mapped,
  });

  // The tag routes' contract is the tag map itself, not the conversation.
  return newTags;
};

export const listConversationMessages = async (args: {
  conversationId: string;
  order?: 'asc' | 'desc';
  limit?: number;
  cursor?: string;
}) => {
  const conversation = await db.Conversation.findOne({
    where: { publicId: args.conversationId },
  });

  if (!conversation) {
    return null;
  }

  const direction = args.order ?? 'asc';
  return paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: { conversationId: args.conversationId, order: direction },
    where: { conversationId: conversation.id },
    order: [['position', direction === 'desc' ? 'DESC' : 'ASC']],
    // `position` is unique within one conversation.
    tiebreak: [],
    query: ({ where, limit, order }) => {
      return db.ConversationMessage.findAll({
        where,
        include: [
          {
            model: db.Document,
            as: 'document',
            include: [{ model: db.File, as: 'file' }],
          },
          { model: db.Actor, as: 'actor' },
          { model: db.Agent, as: 'agent' },
        ],
        order,
        limit,
      });
    },
    map: mapMessage,
  });
};
