import { Router } from '@ttoss/http-server';
import type { Context } from 'src/Context';
import { DomainError } from 'src/errors';
import type { MemoryOwner } from 'src/lib/actorOwnership';
import { projectEmbeddingBilling } from 'src/lib/embedding';
import { searchKnowledge } from 'src/lib/knowledge';
import { compileKnowledgeSearchPolicy } from 'src/lib/knowledgeSearchPolicy';
import {
  resolveSimilaritySource,
  type SimilaritySource,
  type SimilaritySourceRef,
} from 'src/lib/knowledgeSimilaritySource';
import { assertProjectSpendWithinQuota } from 'src/lib/quotaEnforcement';
import { readScopePolicySets } from 'src/lib/scopePolicySets';
import {
  hasStructuredFilter,
  readStructuredFilter,
  type StructuredFilter,
} from 'src/lib/structuredFilter';
import { hasTagFilter, readTagBag } from 'src/lib/tags';

import {
  requireAuth,
  resolveEmbeddingSpendProjectId,
  resolveReadProjectIds,
} from './helpers';
import { servedListActor } from './servedActor';

/**
 * Whose memories a search reads: the served actor's, else the actor it
 * names; naming none, every memory the caller may read.
 */
const knowledgeOwner = (args: {
  ctx: Context;
  actorId: string | undefined;
}): MemoryOwner => {
  const actorId = servedListActor({
    ctx: args.ctx,
    actorId: args.actorId || undefined,
  });
  return actorId ? { actorId } : 'any';
};

const knowledgeRouter = new Router<Context>();

type KnowledgeSearchBody = {
  project_id?: string;
  query?: string;
  similar_to_document_id?: string;
  similar_to_memory_id?: string;
  similar_to_task_id?: string;
  min_similarity?: number;
  rrf_k?: number;
  recency_half_life_days?: number;
  limit?: number;
  memory_store_ids?: string[];
  actor_id?: string;
  document_paths?: string[];
  document_ids?: string[];
  tags?: unknown;
  metadata?: unknown;
  include_documents?: boolean;
  include_memories?: boolean;
  include_tasks?: boolean;
};

/** One probe per search: a stored row's vector, or `query`, never both. */
const readSimilaritySourceRef = (
  body: KnowledgeSearchBody
): SimilaritySourceRef | undefined => {
  const refs: SimilaritySourceRef[] = [
    ...(body.similar_to_document_id === undefined
      ? []
      : [{ documentId: body.similar_to_document_id }]),
    ...(body.similar_to_memory_id === undefined
      ? []
      : [{ memoryId: body.similar_to_memory_id }]),
    ...(body.similar_to_task_id === undefined
      ? []
      : [{ taskId: body.similar_to_task_id }]),
  ];
  if (refs.length > 1) {
    throw new DomainError(
      'VALIDATION_FAILED',
      'Only one of similar_to_document_id, similar_to_memory_id and similar_to_task_id can be set'
    );
  }
  const [ref] = refs;
  if (ref && body.query !== undefined) {
    throw new DomainError(
      'VALIDATION_FAILED',
      'query cannot be combined with a similar_to_* source'
    );
  }
  return ref;
};

const hasSearchFilters = (
  body: KnowledgeSearchBody,
  tags: Record<string, string> | undefined,
  metadata: StructuredFilter | undefined
): boolean => {
  const hasDocumentFilters =
    (body.document_paths !== undefined && body.document_paths.length > 0) ||
    (body.document_ids !== undefined && body.document_ids.length > 0) ||
    hasStructuredFilter(metadata);
  const hasMemoryStoreFilters =
    body.memory_store_ids !== undefined && body.memory_store_ids.length > 0;
  return (
    Boolean(body.query) ||
    readSimilaritySourceRef(body) !== undefined ||
    hasDocumentFilters ||
    hasMemoryStoreFilters ||
    hasTagFilter(tags)
  );
};

/**
 * Refused rather than answered `[]`: a search of no source is a request the
 * caller cannot have meant, and an empty result would read as "nothing
 * matched".
 */
const assertSomeSource = (body: KnowledgeSearchBody): void => {
  if (
    body.include_documents === false &&
    body.include_memories === false &&
    body.include_tasks === false
  ) {
    throw new DomainError(
      'VALIDATION_FAILED',
      'include_documents, include_memories and include_tasks cannot all be false'
    );
  }
};

/** Tasks are read only under the caller's compiled `tasks:GetTask`. */
const taskSource = (args: {
  body: KnowledgeSearchBody;
  taskWhere: Record<string, unknown> | null;
}): { policyWhere: Record<string, unknown> } | undefined => {
  if (args.body.include_tasks === false || args.taskWhere === null) {
    return undefined;
  }
  return { policyWhere: args.taskWhere };
};

knowledgeRouter.post('/knowledge/search', async (ctx: Context) => {
  requireAuth(ctx);

  const body = ctx.request.body as KnowledgeSearchBody;
  const tags = readTagBag(body.tags);
  const metadata = readStructuredFilter({
    name: 'metadata',
    value: body.metadata,
  });

  if (!hasSearchFilters(body, tags, metadata)) {
    throw new DomainError(
      'VALIDATION_FAILED',
      'At least one of query, tags, metadata, memory_store_ids, document_paths, or document_ids is required'
    );
  }

  assertSomeSource(body);

  const projectIds = await resolveReadProjectIds({
    ctx,
    projectPublicId: body.project_id,
    action: 'knowledge:SearchKnowledge',
    resourceType: 'document',
  });

  const policySets = await readScopePolicySets({
    getPolicies: ctx.authUser.getPolicies,
    getSrnLinks: ctx.authUser.getSrnLinks,
    projectPublicId: body.project_id,
    projectIds,
  });
  const sourceRef = readSimilaritySourceRef(body);
  const similarTo: SimilaritySource | undefined = sourceRef
    ? await resolveSimilaritySource({
        source: sourceRef,
        projectIds,
        policySets,
      })
    : undefined;

  const policy = compileKnowledgeSearchPolicy({ policySets });
  if (policy.forbidden) {
    ctx.body = { results: [] };
    return;
  }

  // One query embedding, billed once, and only when there is a query to embed.
  const billedProjectId = body.query
    ? await resolveEmbeddingSpendProjectId({ ctx, scope: projectIds })
    : null;
  if (billedProjectId !== null) {
    await assertProjectSpendWithinQuota({ projectId: billedProjectId });
  }

  const results = await searchKnowledge({
    projectIds,
    embeddingBilling: projectEmbeddingBilling({ projectId: billedProjectId }),
    policyWhere: policy.policyWhere,
    query: body.query,
    similarTo,
    minSimilarity: body.min_similarity,
    rrfK: body.rrf_k,
    recencyHalfLifeDays: body.recency_half_life_days,
    limit: body.limit,
    paths: body.document_paths,
    documentIds: body.document_ids,
    memoryStoreIds: body.memory_store_ids,
    owner: knowledgeOwner({ ctx, actorId: body.actor_id }),
    tags,
    metadata,
    includeDocuments: body.include_documents,
    includeMemories: policy.memoriesForbidden ? false : body.include_memories,
    tasks: taskSource({ body, taskWhere: policy.taskWhere }),
  });
  ctx.body = { results };
});

export { knowledgeRouter };
