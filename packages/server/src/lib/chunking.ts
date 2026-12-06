import createDebug from 'debug';

import { db } from '../db';
import { getEmbedding, projectEmbeddingBilling } from './embedding';
import type { EmbeddingWriteAsk } from './embeddingAdmission';
import type { GenerationEndUser } from './generationAttribution';

const log = createDebug('naturali-engine:chunking');

/**
 * How a document's source text is split into embeddable chunks.
 *
 * - `page`  — one chunk per source page (PDF). Non-paged sources collapse to a
 *   single chunk. `pageNumber` is set on each chunk.
 * - `whole` — a single chunk containing all source text joined by newlines.
 * - `size`  — fixed-size character windows with overlap (size/overlap
 *   configurable). Page attribution is dropped.
 */
export type ChunkStrategy = 'page' | 'whole' | 'size';

export type SourcePage = { text: string; pageNumber?: number };

export type PreparedChunk = {
  content: string;
  chunkIndex: number;
  pageNumber?: number;
};

export const DEFAULT_CHUNK_SIZE = 1000;
export const DEFAULT_CHUNK_OVERLAP = 200;

const sizeStep = (args: { chunkSize: number; chunkOverlap: number }) => {
  const size = Math.max(1, Math.floor(args.chunkSize));
  const overlap = Math.max(
    0,
    Math.min(Math.floor(args.chunkOverlap), size - 1)
  );
  return { size, step: size - overlap };
};

const chunkBySize = (args: {
  text: string;
  chunkSize: number;
  chunkOverlap: number;
}): string[] => {
  const { size, step } = sizeStep(args);

  const chunks: string[] = [];
  for (let start = 0; start < args.text.length; start += step) {
    chunks.push(args.text.slice(start, start + size));
  }
  return chunks.length > 0 ? chunks : [''];
};

/**
 * The text a document's chunks were cut from. `size` windows overlap, so every
 * window but the last contributes only its first `step` characters.
 */
export const joinChunks = (args: {
  chunks: string[];
  strategy: ChunkStrategy | null;
  chunkSize?: number | null;
  chunkOverlap?: number | null;
}): string => {
  if (args.strategy !== 'size') return args.chunks.join('\n');
  const { step } = sizeStep({
    chunkSize: args.chunkSize ?? DEFAULT_CHUNK_SIZE,
    chunkOverlap: args.chunkOverlap ?? DEFAULT_CHUNK_OVERLAP,
  });
  return args.chunks
    .map((chunk, i) => {
      return i < args.chunks.length - 1 ? chunk.slice(0, step) : chunk;
    })
    .join('');
};

/**
 * Pure function: turn source pages into the chunk records to persist. Shared by
 * plain-text document creation and file ingestion so chunking is a Document-level
 * capability, not coupled to any single source format.
 */
export const chunkPages = (args: {
  pages: SourcePage[];
  strategy: ChunkStrategy;
  chunkSize?: number;
  chunkOverlap?: number;
}): PreparedChunk[] => {
  log('chunkPages: strategy=%s pages=%d', args.strategy, args.pages.length);

  if (args.strategy === 'whole') {
    const content = args.pages
      .map((p) => {
        return p.text;
      })
      .join('\n');
    return [{ content, chunkIndex: 0 }];
  }

  if (args.strategy === 'size') {
    const combined = args.pages
      .map((p) => {
        return p.text;
      })
      .join('\n');
    const parts = chunkBySize({
      text: combined,
      chunkSize: args.chunkSize ?? DEFAULT_CHUNK_SIZE,
      chunkOverlap: args.chunkOverlap ?? DEFAULT_CHUNK_OVERLAP,
    });
    return parts.map((content, i) => {
      return { content, chunkIndex: i };
    });
  }

  // strategy === 'page'
  return args.pages.map((page, i) => {
    return { content: page.text, chunkIndex: i, pageNumber: page.pageNumber };
  });
};

export const DEFAULT_EMBEDDING_CONCURRENCY = 5;

const runBounded = async (
  count: number,
  concurrency: number,
  fn: (index: number) => Promise<void>
): Promise<void> => {
  let cursor = 0;
  const worker = async () => {
    while (cursor < count) {
      const i = cursor++;
      await fn(i);
    }
  };
  const slots = Math.min(concurrency, count);
  if (slots === 0) return;
  await Promise.all(Array.from({ length: slots }, worker));
};

/**
 * Persist prepared chunks as DocumentChunk rows. Embeddings are computed
 * with bounded concurrency (default: 5) so very large documents do not open
 * an unbounded number of simultaneous network requests. An embedding failure
 * is non-fatal — the chunk is stored without a vector.
 *
 * Each chunk row is created as soon as its embedding resolves (not in a single
 * batch at the end), so a live count of persisted chunks reflects ingestion
 * progress while the document is still `processing`. `onProgress` is invoked
 * after every successful insert with the number of chunks persisted so far.
 */
const embedChunk = async (args: {
  chunk: PreparedChunk;
  projectId: number;
  documentId: number;
  ask: EmbeddingWriteAsk | null;
  endUser?: GenerationEndUser;
}): Promise<number[] | null> => {
  if (args.ask === null) return null;
  try {
    return await getEmbedding({
      text: args.chunk.content,
      billing: projectEmbeddingBilling({
        projectId: args.projectId,
        endUser: args.endUser,
      }),
      subject: { documentId: args.documentId },
      ask: args.ask,
    });
  } catch {
    // embedding is optional — continue without it
    return null;
  }
};

export type EmbeddedChunk = PreparedChunk & { embedding: number[] | null };

/**
 * Embeds chunks without writing them, so a caller can compute the vectors
 * outside a transaction and insert the rows inside one.
 */
export const embedChunks = async (args: {
  projectId: number;
  documentId: number;
  ask: EmbeddingWriteAsk;
  chunks: PreparedChunk[];
  concurrency?: number;
}): Promise<EmbeddedChunk[]> => {
  const embedded: EmbeddedChunk[] = [];
  await runBounded(
    args.chunks.length,
    args.concurrency ?? DEFAULT_EMBEDDING_CONCURRENCY,
    async (i) => {
      const chunk = args.chunks[i];
      embedded[i] = {
        ...chunk,
        embedding: await embedChunk({
          chunk,
          projectId: args.projectId,
          documentId: args.documentId,
          ask: args.ask,
        }),
      };
    }
  );
  return embedded;
};

export const persistChunks = async (args: {
  documentId: number;
  projectId: number;
  chunks: PreparedChunk[];
  concurrency?: number;
  /**
   * The write's admission ask; `null` leaves every chunk's vector null: the
   * text is still stored, still read back and still reachable by the lexical
   * channel, and no embedding is billed.
   */
  ask: EmbeddingWriteAsk | null;
  /** Who the ingest runs for; its embeddings are metered against them. */
  endUser?: GenerationEndUser;
  onProgress?: (completed: number) => Promise<void> | void;
}): Promise<void> => {
  const concurrency = args.concurrency ?? DEFAULT_EMBEDDING_CONCURRENCY;
  log(
    'persistChunks: documentId=%d count=%d concurrency=%d',
    args.documentId,
    args.chunks.length,
    concurrency
  );

  let completed = 0;

  await runBounded(args.chunks.length, concurrency, async (i) => {
    const chunk = args.chunks[i];
    const embedding = await embedChunk({
      chunk,
      projectId: args.projectId,
      documentId: args.documentId,
      ask: args.ask,
      endUser: args.endUser,
    });

    await db.DocumentChunk.create({
      documentId: args.documentId,
      content: chunk.content,
      chunkIndex: chunk.chunkIndex,
      pageNumber: chunk.pageNumber ?? null,
      embedding,
    });

    completed += 1;
    if (args.onProgress) await args.onProgress(completed);
  });
};
