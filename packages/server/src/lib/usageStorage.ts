import {
  generatePublicId,
  PUBLIC_ID_PREFIXES,
} from '@naturali/engine-postgresdb';
import createDebug from 'debug';

import { db } from '../db';
import { PLATFORM_PROVIDER } from './platformProvider';
import { getEffectivePrice } from './priceBook';
import { computeComponentCostUsd, sumComponentCostUsd } from './priceCompute';
import { insertUsageEvent, reportLostUsageEvent } from './usageEventWrite';
import {
  projectRecordFootprint,
  type RecordFootprint,
} from './usageRecordFootprint';
import { evaluateProjectThresholds } from './usageThresholds';

const log = createDebug('naturali-engine:usage');

// Two components per event: the day's sampled gigabytes, and the indexed rows
// behind them. Bytes alone cannot price a vector corpus — an HNSW element costs
// a whole 8 KiB page whatever the chunk's text weighs, and no `pg_column_size`
// can see it — so what a byte figure reports drifts by ~3× with a chunking
// parameter the caller picks, in whichever direction the proxy happens to lean.
// The count is the term that fixed per-row cost is charged against.
//
// A separate meterType and idempotency namespace from tokens/compute, so a
// day's snapshot never collides with another meter's key.
const STORAGE_MODEL = 'gb-day';
const GB_DAY_COMPONENT = 'gb_day';
const CHUNK_COUNT_COMPONENT = 'chunk_count';
const RECORD_GB_DAY_COMPONENT = 'record_gb_day';
const COUNT_UNIT = 'count';
const BYTES_PER_GB = 1_000_000_000;

// UTC calendar day (YYYY-MM-DD) — the snapshot granularity and the idempotency
// scope: at most one storage event per project per day, so a re-run of the same
// day's snapshot upserts into a no-op instead of double-counting.
const utcDateKey = (now: Date): string => {
  return now.toISOString().slice(0, 10);
};

/**
 * What a project stores, split by where it lives so the debug line names each
 * term: a term that reads zero is the only visible symptom of one this meter
 * stopped reaching.
 *
 * Bytes and rows are read in one statement, so the two components of an event
 * can never describe two different moments of the same corpus.
 */
type StoredFootprint = {
  bytes: {
    files: number;
    documentChunks: number;
    memories: number;
    datasetItems: number;
    evalResults: number;
    collectionItems: number;
    total: number;
  };
  counts: {
    documentChunks: number;
    memories: number;
    total: number;
  };
};

// Every term is an aggregate over a one-row derived table, so the statement
// always returns exactly one row whose columns are numeric (never null) and can
// be read without defensive branching. `numeric` and `bigint` arrive as strings.
const readStoredFootprint = (rows: unknown[]): StoredFootprint => {
  const [row] = rows as Array<{
    file_bytes: string | number;
    chunk_bytes: string | number;
    chunk_rows: string | number;
    memory_bytes: string | number;
    memory_rows: string | number;
    dataset_item_bytes: string | number;
    eval_result_bytes: string | number;
    collection_item_bytes: string | number;
  }>;
  const files = Number(row.file_bytes);
  const chunkBytes = Number(row.chunk_bytes);
  const memoryBytes = Number(row.memory_bytes);
  const chunkRows = Number(row.chunk_rows);
  const memoryRows = Number(row.memory_rows);
  const datasetItemBytes = Number(row.dataset_item_bytes);
  const evalResultBytes = Number(row.eval_result_bytes);
  const collectionItemBytes = Number(row.collection_item_bytes);
  return {
    bytes: {
      files,
      documentChunks: chunkBytes,
      memories: memoryBytes,
      datasetItems: datasetItemBytes,
      evalResults: evalResultBytes,
      collectionItems: collectionItemBytes,
      total:
        files +
        chunkBytes +
        memoryBytes +
        datasetItemBytes +
        evalResultBytes +
        collectionItemBytes,
    },
    counts: {
      documentChunks: chunkRows,
      memories: memoryRows,
      total: chunkRows + memoryRows,
    },
  };
};

/**
 * Aggregated at snapshot time rather than tracked incrementally — a daily
 * sample is the accepted granularity here.
 *
 * Both vector-bearing tables are measured with `pg_column_size`, which reads
 * the stored width of the value itself rather than deriving it from
 * `EMBEDDING_DIMENSIONS`, so the figure cannot drift when that moves or when
 * the column's type changes. It reads the tuple's inline TOAST pointer and
 * never fetches the out-of-line value, which is what keeps a term dominated by
 * ~4 KB vectors as cheap as the text sums beside it.
 *
 * The inner `COALESCE` is load-bearing: an un-embedded row's `pg_column_size`
 * is null, and `text + null` would discard that row's *content* too.
 *
 * The evaluations corpus is measured the same way, and it is the term that
 * grows on its own: an eval result freezes its own copy of the item it scored,
 * so a dataset run N times stores N+1 copies of every payload, and the content
 * retention sweep clears only a result's `output`.
 *
 * Each vector-bearing term is counted by the same scan that sums it, so the
 * count costs no extra pass over either table.
 *
 * What the byte figure deliberately excludes is physical overhead — index
 * pages, TOAST chunk headers, tuple headers and bloat. None of it is
 * attributable to one project, and it moves with vacuum state; the byte term is
 * the logical bytes a project put there, and the row counts beside it are what
 * the per-row half of that overhead is priced against. Documented on
 * `modules/usage.md`.
 */
const projectStoredFootprint = async (
  projectId: number
): Promise<StoredFootprint> => {
  const [rows] = await db.sequelize.query(
    `SELECT files.file_bytes,
            chunks.chunk_bytes,
            chunks.chunk_rows,
            memory_content.memory_bytes,
            memories.memory_rows,
            dataset_items.dataset_item_bytes,
            eval_results.eval_result_bytes,
            collection_items.collection_item_bytes
       FROM (SELECT COALESCE(SUM(f."size"), 0) AS file_bytes
               FROM "files" f
              WHERE f."project_id" = :projectId) files
       CROSS JOIN
            (SELECT COALESCE(SUM(
                      OCTET_LENGTH(dc."content")
                      + COALESCE(pg_column_size(dc."embedding"), 0)
                    ), 0) AS chunk_bytes,
                    COUNT(*) AS chunk_rows
               FROM "document_chunks" dc
               JOIN "documents" d ON dc."document_id" = d."id"
               JOIN "files" f ON d."file_id" = f."id"
              WHERE f."project_id" = :projectId) chunks
       CROSS JOIN
            -- Bytes are measured on memory_contents, where the text and the
            -- vector now live. A store holds one row per distinct text, so a
            -- fact asserted twice is billed once — which is what it costs.
            (SELECT COALESCE(SUM(
                      OCTET_LENGTH(mc."content")
                      + COALESCE(pg_column_size(mc."embedding"), 0)
                    ), 0) AS memory_bytes
               FROM "memory_contents" mc
               JOIN "memory_stores" m ON mc."memory_store_id" = m."id"
              WHERE m."project_id" = :projectId) memory_content
       CROSS JOIN
            -- Rows are still counted on memories: the per-row half of the
            -- price is charged per fact the project keeps, not per distinct
            -- string behind them.
            (SELECT COUNT(*) AS memory_rows
               FROM "memories" me
               JOIN "memory_stores" m ON me."memory_store_id" = m."id"
              WHERE m."project_id" = :projectId) memories
       CROSS JOIN
            (SELECT COALESCE(SUM(
                      pg_column_size(di."input")
                      + COALESCE(OCTET_LENGTH(di."expected_output"), 0)
                      + COALESCE(pg_column_size(di."metadata"), 0)
                    ), 0) AS dataset_item_bytes
               FROM "dataset_items" di
               JOIN "datasets" ds ON di."dataset_id" = ds."id"
              WHERE ds."project_id" = :projectId) dataset_items
       CROSS JOIN
            (SELECT COALESCE(SUM(
                      pg_column_size(er."input")
                      + COALESCE(OCTET_LENGTH(er."expected_output"), 0)
                      + pg_column_size(er."scores")
                      + COALESCE(OCTET_LENGTH(er."output"), 0)
                    ), 0) AS eval_result_bytes
               FROM "eval_results" er
               JOIN "eval_runs" ers ON er."eval_run_id" = ers."id"
               JOIN "evals" e ON ers."eval_id" = e."id"
              WHERE e."project_id" = :projectId) eval_results
       CROSS JOIN
            (SELECT COALESCE(SUM(
                      pg_column_size(ci."data")
                      + OCTET_LENGTH(ci."key")
                      + COALESCE(pg_column_size(ci."tags"), 0)
                    ), 0) AS collection_item_bytes
               FROM "collection_items" ci
               JOIN "collections" c ON ci."collection_id" = c."id"
              WHERE c."project_id" = :projectId) collection_items`,
    { replacements: { projectId } }
  );
  return readStoredFootprint(rows);
};

/**
 * What the last snapshot says a project stores, in bytes, with the moment it
 * was taken. `null` when the sweep has never metered this project.
 *
 * The `storage_bytes` quota is enforced against this rather than against a live
 * `projectStoredFootprint`: that query joins every chunk row through documents
 * and files, which is a daily-snapshot cost, not a per-upload one. So a cap
 * accepts up to a day of staleness — the same posture the cost path takes
 * against its own meter tick — and the caller's own delta is added on top.
 *
 * Read as one statement over the newest storage event's `gb_day` component,
 * rather than by guessing today's or yesterday's idempotency key: a sweep that
 * has been down for days must still enforce against the last real measurement,
 * not read as an unmeasured project and disarm the cap.
 */
export const lastSnapshotStoredBytes = async (args: {
  projectId: number;
}): Promise<{ bytes: number; measuredAt: Date } | null> => {
  const [rows] = await db.sequelize.query(
    `SELECT uc."quantity" AS gb, ue."created_at" AS measured_at
       FROM "usage_events" ue
       JOIN "usage_components" uc ON uc."usage_event_id" = ue."id"
      WHERE ue."project_id" = :projectId
        AND ue."meter_type" = 'storage'
        AND uc."component" = :component
      ORDER BY ue."created_at" DESC
      LIMIT 1`,
    {
      replacements: {
        projectId: args.projectId,
        component: GB_DAY_COMPONENT,
      },
    }
  );

  const [row] = rows as Array<{
    gb: string | number;
    measured_at: string | Date;
  }>;
  if (!row) return null;

  return {
    bytes: Math.round(Number(row.gb) * BYTES_PER_GB),
    measuredAt: new Date(row.measured_at),
  };
};

/** One measured dimension of a day's snapshot, before pricing. */
type StorageComponent = {
  component: string;
  unit: string;
  quantity: number;
};

type PricedStorageComponent = StorageComponent & {
  unitPrice: string | null;
  costUsd: string | null;
  priceId: number | null;
};

/**
 * A zero-quantity component is written like any other, unlike the token path
 * that drops one: a snapshot is a daily series a rollup sums over a window, so
 * a day left out would read as a day nobody measured rather than a day the
 * project stored nothing.
 */
const storageComponents = (args: {
  footprint: StoredFootprint;
  records: RecordFootprint;
}): StorageComponent[] => {
  return [
    {
      component: GB_DAY_COMPONENT,
      unit: GB_DAY_COMPONENT,
      quantity: args.footprint.bytes.total / BYTES_PER_GB,
    },
    {
      component: CHUNK_COUNT_COMPONENT,
      unit: COUNT_UNIT,
      quantity: args.footprint.counts.total,
    },
    {
      component: RECORD_GB_DAY_COMPONENT,
      unit: GB_DAY_COMPONENT,
      quantity: args.records.total / BYTES_PER_GB,
    },
  ];
};

// Each component carries its own price row under the one storage SKU, so a
// deployment can price bytes, rows, or both — an unpriced one records its
// quantity with `cost_usd = null` rather than blocking the other.
const priceStorageComponents = async (args: {
  projectId: number;
  components: StorageComponent[];
  at: Date;
}): Promise<PricedStorageComponent[]> => {
  return Promise.all(
    args.components.map(async (component) => {
      const price = await getEffectivePrice({
        provider: PLATFORM_PROVIDER,
        model: STORAGE_MODEL,
        component: component.component,
        aiProviderId: null,
        projectId: args.projectId,
        at: args.at,
      });
      return {
        ...component,
        unitPrice: price ? String(price.unitPrice) : null,
        costUsd: computeComponentCostUsd({
          quantity: component.quantity,
          unitPrice: price ? Number(price.unitPrice) : null,
        }),
        priceId: price?.id ?? null,
      };
    })
  );
};

// Atomic + idempotent on the storage key: a re-run of the same UTC day finds the
// event already present and writes nothing.
const persistStorageEvent = async (args: {
  projectId: number;
  idempotencyKey: string;
  components: PricedStorageComponent[];
  costUsd: string | null;
}): Promise<boolean> => {
  return db.sequelize.transaction(async (transaction) => {
    const [event, created] = await insertUsageEvent({
      defaults: {
        projectId: args.projectId,
        orchestrationRunId: null,
        nodeId: null,
        agentId: null,
        generationId: null,
        traceId: null,
        aiProviderId: null,
        triggerId: null,
        actionId: null,
        meterType: 'storage',
        provider: PLATFORM_PROVIDER,
        model: STORAGE_MODEL,
        costUsd: args.costUsd,
        idempotencyKey: args.idempotencyKey,
      },
      transaction,
    });

    if (!created) return false;

    await db.UsageComponent.bulkCreate(
      args.components.map((component) => {
        return {
          publicId: generatePublicId(PUBLIC_ID_PREFIXES.usageComponent),
          usageEventId: event.id,
          component: component.component,
          quantity: String(component.quantity),
          unit: component.unit,
          billable: true,
          unitPrice: component.unitPrice,
          costUsd: component.costUsd,
          priceId: component.priceId,
        };
      }),
      { transaction }
    );
    return true;
  });
};

/**
 * Writes one `storage` usage event for a project's current footprint, sampled
 * for `now`'s UTC day: a `gb_day` component whose quantity is bytes ÷ 1e9, a
 * `chunk_count` component whose quantity is the indexed rows behind them, and a
 * `record_gb_day` component for the records of work beside them. Each
 * is priced at write time from its own `naturali-engine`/`gb-day` price-book row when one
 * is effective (`cost_usd = null` otherwise), and the event's cost is their sum.
 * Idempotent on `storage:{project}:{YYYY-MM-DD}` — a re-run for the same day is
 * a no-op. Returns whether this call wrote the event. Callers wrap per project
 * so one failure never aborts the whole snapshot.
 */
export const snapshotProjectStorage = async (args: {
  projectId: number;
  projectPublicId: string;
  now?: Date;
}): Promise<boolean> => {
  const now = args.now ?? new Date();
  const [footprint, records] = await Promise.all([
    projectStoredFootprint(args.projectId),
    projectRecordFootprint({ projectId: args.projectId }),
  ]);

  const components = await priceStorageComponents({
    projectId: args.projectId,
    components: storageComponents({ footprint, records }),
    at: now,
  });
  const costUsd = sumComponentCostUsd(
    components.map((component) => {
      return component.costUsd;
    })
  );
  const idempotencyKey = `storage:${args.projectPublicId}:${utcDateKey(now)}`;

  const created = await persistStorageEvent({
    projectId: args.projectId,
    idempotencyKey,
    components,
    costUsd,
  });
  log(
    'snapshotProjectStorage: project=%s bytes=%d files=%d chunks=%d memories=%d datasetItems=%d evalResults=%d collectionItems=%d rows=%d chunkRows=%d memoryRows=%d recordBytes=%d generations=%d traces=%d usageEvents=%d auditEntries=%d activityEntries=%d decisions=%d created=%s costUsd=%s',
    args.projectPublicId,
    footprint.bytes.total,
    footprint.bytes.files,
    footprint.bytes.documentChunks,
    footprint.bytes.memories,
    footprint.bytes.datasetItems,
    footprint.bytes.evalResults,
    footprint.bytes.collectionItems,
    footprint.counts.total,
    footprint.counts.documentChunks,
    footprint.counts.memories,
    records.total,
    records.generations,
    records.traces,
    records.usageEvents,
    records.auditEntries,
    records.activityEntries,
    records.decisions,
    created,
    costUsd
  );

  // Only a newly written event can move the windowed total across a threshold,
  // so a re-run (idempotent no-op) never re-fires. Best-effort — never throws.
  if (created) {
    await evaluateProjectThresholds({ projectId: args.projectId });
  }
  return created;
};

/**
 * The daily snapshot sweep: writes one `storage` event per project for `now`'s
 * UTC day. Returns the number of projects newly metered this run. Never throws —
 * a per-project failure is reported at error level and skipped, so one bad
 * project can't stall the sweep. A snapshot measures the footprint as it stands,
 * so a missed day is not backfilled later: a sweep inside the same UTC day
 * (`USAGE_STORAGE_SNAPSHOT_INTERVAL_MS`) is what writes it. This is the scheduler tick's only caller (no HTTP entry point).
 */
export const runStorageSnapshot = async (args?: {
  now?: Date;
}): Promise<number> => {
  const now = args?.now ?? new Date();
  const projects = await db.Project.findAll({ attributes: ['id', 'publicId'] });

  let metered = 0;
  for (const project of projects) {
    try {
      const created = await snapshotProjectStorage({
        projectId: project.id as number,
        projectPublicId: project.publicId,
        now,
      });
      if (created) metered += 1;
    } catch (error) {
      reportLostUsageEvent({
        recorder: 'runStorageSnapshot',
        detail: `project=${project.publicId}`,
        error,
      });
    }
  }
  log('runStorageSnapshot: projects=%d metered=%d', projects.length, metered);
  return metered;
};
