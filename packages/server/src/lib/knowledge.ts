import type { MemoryOwner } from './actorOwnership';
import { callerSignal } from './callerSignal';
import type { EmbeddingBilling } from './embedding';
import type { QueryDocumentResult } from './knowledgeDocuments';
import {
  DOCUMENT_METADATA_COLUMN,
  resolveDocumentSearchLists,
} from './knowledgeDocuments';
import { embedQueryOrDegrade } from './knowledgeEmbedding';
import type {
  MemoryKnowledgeResult,
  MemoryStorePolicyWhere,
} from './knowledgeMemory';
import { resolveMemoryStoreSearchLists } from './knowledgeMemory';
import type {
  SearchCandidates,
  SearchProbe,
  SearchSignals,
  SignalCandidate,
} from './knowledgeRanking';
import { fuseCandidates } from './knowledgeRanking';
import type { SimilaritySource } from './knowledgeSimilaritySource';
import {
  resolveTaskSearchLists,
  type TaskKnowledgeResult,
} from './knowledgeTasks';
import { clampKnowledgeSearchLimit } from './requestBounds';
import {
  compileStructuredWhere,
  hasStructuredFilter,
  type StructuredFilter,
} from './structuredFilter';
import { hasTagFilter } from './tags';

/**
 * Unified search across the knowledge sources. Each source's own queries live
 * beside it — `knowledgeDocuments.ts`, `knowledgeMemory.ts`,
 * `knowledgeTasks.ts`; this module owns only what needs them all: which
 * sources a request reaches, and the fusion that puts their results in one
 * order.
 */

export type KnowledgeResult =
  | {
      source_type: 'document';
      document_id: string;
      /**
       * The document version the chunk belongs to — what a caller cites to
       * say which text it read.
       */
      document_version: number;
      chunk_id: string;
      file_id?: string;
      project_id?: string;
      path?: string;
      filename?: string;
      size?: number;
      title?: string;
      metadata?: unknown;
      tags?: Record<string, string>;
      content: string | null;
      page?: number;
      /**
       * Fused relevance ranking — higher is better. The ordering it produces is
       * the contract; the absolute value is not. `similarity_score` stays
       * pinned to raw cosine.
       */
      score?: number;
      /**
       * Which channels ranked this result, and where in each channel's own
       * pre-fusion ordering. `score` is where it landed; this is how.
       */
      signals?: SearchSignals;
      similarity_score?: number;
      created_at: Date;
      updated_at: Date;
    }
  | MemoryKnowledgeResult
  | TaskKnowledgeResult;

type SearchKnowledgeArgs = {
  projectIds?: number[];
  /** See {@link resolveDocumentSearchLists}. Required, so a caller has to say. */
  embeddingBilling: EmbeddingBilling;
  query?: string;
  /**
   * A stored vector to rank by instead of `query`: the vector channel alone,
   * no embedding call, and the source's own rows left out. `rrfK` does not
   * apply.
   */
  similarTo?: SimilaritySource;
  /**
   * Raw-cosine floor a **vector** candidate must clear to enter fusion.
   * Lexical candidates are never subject to it.
   */
  minSimilarity?: number;
  /** The `k` in `1 / (k + rank)`. See {@link resolveRrfK}. */
  rrfK?: number;
  /**
   * Half-life in days of the recency decay applied to **memory store** results after
   * fusion. `0` — the default — disables it. See
   * {@link resolveRecencyHalfLifeDays}.
   */
  recencyHalfLifeDays?: number;
  limit?: number;
  paths?: string[];
  documentIds?: string[];
  memoryStoreIds?: string[];
  /**
   * Whose memories the memory half reads, in every scope: the caller's, not a
   * scope's.
   */
  owner: MemoryOwner;
  /**
   * Key-value pairs a result's own `tags` must all contain. One filter for
   * both stores: it narrows documents and memories alike, and is the
   * only filter that turns on a source on both sides at once.
   */
  tags?: Record<string, string>;
  /**
   * Structured question about a document's `metadata` bag. A document-store
   * filter: memories carry no such bag, so it names that store the way
   * `document_paths` does rather than narrowing both.
   */
  metadata?: StructuredFilter;
  /**
   * Switches the document store off even when the request would otherwise
   * reach it. Default `true`.
   *
   * Two callers use it. A request says `include_documents: false` to search
   * memories alone. Agent generation injection sets it from its own config,
   * because there `query` is derived from the chat message rather than asked
   * for: without it, a memory-scoped config would silently widen into an
   * all-project document search every turn, while `query` still needs to pass
   * through to rank memories.
   */
  includeDocuments?: boolean;
  /**
   * Switches the memory store off even when the request would otherwise reach
   * it. Default `true`. The mirror of {@link SearchKnowledgeArgs.includeDocuments},
   * for a caller that wants documents alone.
   */
  includeMemories?: boolean;
  policyWhere?: KnowledgePolicyWhere;
  /**
   * Further scopes searched with the same query, embedding and ranking: a row
   * any scope reaches is one candidate, ranked once. Each scope carries its
   * own filters and policy, so one search can read part of the corpus as one
   * principal and part as another.
   */
  alsoScopes?: KnowledgeScope[];
  /**
   * The task source, read only by a probe. Absent, no task is read: a caller
   * reaches tasks only through its compiled `tasks:GetTask` policy.
   */
  tasks?: {
    policyWhere: Record<string, unknown>;
  };
};

/** Which rows one scope of a search reaches, and the policy bounding them. */
export type KnowledgeScope = Pick<
  SearchKnowledgeArgs,
  | 'paths'
  | 'documentIds'
  | 'memoryStoreIds'
  | 'tags'
  | 'metadata'
  | 'includeDocuments'
  | 'includeMemories'
  | 'policyWhere'
>;

/**
 * The caller's compiled policy, one clause per store the search reads. Keyed
 * by resource type because each clause names columns of a different model, and
 * a clause applied to the wrong one either throws or filters nothing.
 */
export type KnowledgePolicyWhere = MemoryStorePolicyWhere & {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  document?: Record<string, any>;
};

const namesAny = (...filters: Array<string[] | undefined>): boolean => {
  return filters.some((filter) => {
    return filter !== undefined && filter.length > 0;
  });
};

/**
 * Which stores this search reads.
 *
 * A probe (`query` or `similarTo`) names no store, so it reaches **both**: a
 * caller who asked for "everything I can see" gets it. Store-specific filters narrow within a
 * store rather than choosing between them, and `include_*` is the only way to
 * take one out — a flag the caller set, never overridden by a filter that
 * happens to name the other store.
 */
const getSearchFlags = (
  args: KnowledgeScope & { probe?: SearchProbe }
): { hasDocumentSearch: boolean; hasMemoryStoreSearch: boolean } => {
  // A probe and `tags` name no store, so either one reaches both.
  const everyStore = args.probe !== undefined || hasTagFilter(args.tags);
  const hasDocumentSearch =
    args.includeDocuments !== false &&
    (everyStore ||
      namesAny(args.paths, args.documentIds) ||
      hasStructuredFilter(args.metadata));
  const hasMemoryStoreSearch =
    args.includeMemories !== false &&
    (everyStore || namesAny(args.memoryStoreIds));
  return { hasDocumentSearch, hasMemoryStoreSearch };
};

const toDocumentResult = (doc: QueryDocumentResult): KnowledgeResult => {
  return {
    source_type: 'document' as const,
    document_id: doc.id,
    document_version: doc.version,
    chunk_id: doc.chunk_id,
    file_id: doc.file_id,
    project_id: doc.project_id,
    path: doc.path,
    filename: doc.filename,
    size: doc.size,
    title: doc.title,
    metadata: doc.metadata,
    tags: doc.tags,
    content: doc.content,
    page: doc.page,
    similarity_score: doc.similarity_score,
    created_at: doc.created_at,
    updated_at: doc.updated_at,
  };
};

const toDocumentCandidate = (
  candidate: SignalCandidate<QueryDocumentResult>
): SignalCandidate<KnowledgeResult> => {
  return { item: toDocumentResult(candidate.item), signal: candidate.signal };
};

/**
 * What a store contributes when the search never reached it — carrying the same
 * discriminant that store would have returned for this request, so a skipped
 * store needs no special case downstream.
 */
const emptyCandidates = <T>(probe?: SearchProbe): SearchCandidates<T> => {
  return probe
    ? { ranked: true, vector: [], lexical: [] }
    : { ranked: false, results: [] };
};

/**
 * `ranked` follows the request's probe in both stores, so these two are
 * narrowings of the union rather than branches on store behavior: exactly one
 * of them is non-empty for any one search.
 */
const signalShardsOf = <T>(
  candidates: SearchCandidates<T>
): {
  vector: Array<SignalCandidate<T>>;
  lexical: Array<SignalCandidate<T>>;
} => {
  return candidates.ranked ? candidates : { vector: [], lexical: [] };
};

const orderedResultsOf = <T>(candidates: SearchCandidates<T>): T[] => {
  return candidates.ranked ? [] : candidates.results;
};

/** The recency blend's one input beyond the clock: which results carry a fact. */
const isMemoryResult = (result: KnowledgeResult): boolean => {
  return result.source_type === 'memory';
};

/**
 * Fusion identity. A chunk and an entry can never collide — the two id spaces
 * are prefixed — but keying on the discriminant as well says so in the code
 * rather than relying on a property of the id generator.
 */
const knowledgeKey = (result: KnowledgeResult): string => {
  switch (result.source_type) {
    case 'document':
      return `document:${result.chunk_id}`;
    case 'memory':
      return `memory:${result.memory_id}`;
    case 'task':
      return `task:${result.task_id}`;
  }
};

const dedupeByKey = (results: KnowledgeResult[]): KnowledgeResult[] => {
  const seen = new Set<string>();
  return results.filter((result) => {
    const key = knowledgeKey(result);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

/** One scope's contribution from each store, before ranking. */
const collectScope = async (args: {
  scope: KnowledgeScope;
  owner: MemoryOwner;
  projectIds?: number[];
  probe: SearchProbe | undefined;
  similarTo?: SimilaritySource;
  minSimilarity?: number;
  limit: number;
}): Promise<{
  documents: SearchCandidates<QueryDocumentResult>;
  memoryStores: SearchCandidates<MemoryKnowledgeResult>;
}> => {
  const { scope, probe, limit } = args;
  const { hasDocumentSearch, hasMemoryStoreSearch } = getSearchFlags({
    ...scope,
    probe,
  });
  const metadataWhere = compileStructuredWhere({
    filter: scope.metadata,
    attribute: 'metadata',
    column: DOCUMENT_METADATA_COLUMN,
  });

  const [documents, memoryStores] = await Promise.all([
    hasDocumentSearch
      ? resolveDocumentSearchLists({
          projectIds: args.projectIds,
          probe,
          policyWhere: scope.policyWhere?.document,
          config: {
            minSimilarity: args.minSimilarity,
            limit,
            paths: scope.paths,
            documentIds: scope.documentIds,
            excludeDocumentIds: args.similarTo?.excludeDocumentIds,
            tags: scope.tags,
            metadataWhere,
          },
        })
      : Promise.resolve(emptyCandidates<QueryDocumentResult>(probe)),
    hasMemoryStoreSearch
      ? resolveMemoryStoreSearchLists({
          projectIds: args.projectIds,
          probe,
          policyWhere: scope.policyWhere,
          config: {
            memoryStoreIds: scope.memoryStoreIds,
            owner: args.owner,
            tags: scope.tags,
            excludeMemoryIds: args.similarTo?.excludeMemoryIds,
            minSimilarity: args.minSimilarity,
            limit,
          },
        })
      : Promise.resolve(emptyCandidates<MemoryKnowledgeResult>(probe)),
  ]);
  return { documents, memoryStores };
};

/**
 * Embedded once, for every store and scope. Embedding per store would bill the
 * same text twice and let the halves disagree: one call failing would leave
 * documents with a `similarity_score` and memory stores without, which the
 * contract reserves for a search that answered from the lexical channel alone.
 */
const resolveProbe = async (
  args: Pick<SearchKnowledgeArgs, 'query' | 'similarTo' | 'embeddingBilling'>
): Promise<SearchProbe | undefined> => {
  if (args.similarTo) return { embedding: args.similarTo.embedding };
  if (!args.query) return undefined;
  return {
    text: args.query,
    embedding: await embedQueryOrDegrade({
      text: args.query,
      billing: args.embeddingBilling,
    }),
  };
};

/**
 * The task source's shards. A task carries no tags, so a `tags` filter, which
 * every result must match, leaves every task out.
 */
const collectTasks = async (args: {
  args: SearchKnowledgeArgs;
  probe: SearchProbe;
  limit: number;
}): Promise<{
  vector: Array<SignalCandidate<KnowledgeResult>>;
  lexical: Array<SignalCandidate<KnowledgeResult>>;
}> => {
  const { tasks } = args.args;
  if (!tasks || hasTagFilter(args.args.tags))
    return { vector: [], lexical: [] };
  return signalShardsOf<KnowledgeResult>(
    await resolveTaskSearchLists({
      projectIds: args.args.projectIds,
      probe: args.probe,
      config: {
        policyWhere: tasks.policyWhere,
        metadata: args.args.metadata,
        excludeTaskIds: args.args.similarTo?.excludeTaskIds,
        minSimilarity: args.args.minSimilarity,
        limit: args.limit,
      },
    })
  );
};

/** A result of a search that reads no task. */
export type StoreKnowledgeResult = Exclude<
  KnowledgeResult,
  TaskKnowledgeResult
>;

/** A search naming no task source answers documents and memories only. */
export function searchKnowledge(
  args: SearchKnowledgeArgs & { tasks?: undefined }
): Promise<StoreKnowledgeResult[]>;
export function searchKnowledge(
  args: SearchKnowledgeArgs
): Promise<KnowledgeResult[]>;
export async function searchKnowledge(
  args: SearchKnowledgeArgs
): Promise<KnowledgeResult[]> {
  // Clamped here rather than at the route: every caller — the search route,
  // agent knowledge injection and the orchestration node — reaches the vector
  // scan through this one function.
  const limit = clampKnowledgeSearchLimit(args.limit);

  const probe = await resolveProbe(args);
  // An abandoned caller's search stops before it scans.
  callerSignal()?.throwIfAborted();

  const scopes = await Promise.all(
    [args, ...(args.alsoScopes ?? [])].map((scope) => {
      return collectScope({
        scope,
        owner: args.owner,
        projectIds: args.projectIds,
        probe,
        similarTo: args.similarTo,
        minSimilarity: args.minSimilarity,
        limit,
      });
    })
  );

  if (!probe) {
    // No probe, no ranking signal: each store contributed its one deterministic
    // read — chunk order, then oldest-first entries.
    return dedupeByKey([
      ...scopes.flatMap((scope) => {
        return orderedResultsOf(scope.documents).map(toDocumentResult);
      }),
      ...scopes.flatMap((scope) => {
        return orderedResultsOf(scope.memoryStores);
      }),
    ]).slice(0, limit);
  }

  const tasks = await collectTasks({ args, probe, limit });

  const shards = scopes.map((scope) => {
    return {
      documents: signalShardsOf(scope.documents),
      memoryStores: signalShardsOf(scope.memoryStores),
    };
  });

  // Two rankings, not four: each signal's per-store shards are merged on that
  // signal's own comparable value first, so a store cannot claim result slots
  // by position alone. See `mergeSignalShards`.
  return fuseCandidates<KnowledgeResult>({
    vector: shards
      .flatMap((scope) => {
        return [
          scope.documents.vector.map(toDocumentCandidate),
          scope.memoryStores.vector,
        ];
      })
      .concat([tasks.vector]),
    lexical: shards
      .flatMap((scope) => {
        return [
          scope.documents.lexical.map(toDocumentCandidate),
          scope.memoryStores.lexical,
        ];
      })
      .concat([tasks.lexical]),
    keyOf: knowledgeKey,
    rrfK: args.similarTo ? undefined : args.rrfK,
    isMemory: isMemoryResult,
    recencyHalfLifeDays: args.recencyHalfLifeDays,
    limit,
  });
}
