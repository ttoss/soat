import type { AuditEntry, AuditSink } from '@ttoss/audit';
import createDebug from 'debug';
import { db } from 'src/db';
import { isPlainObject } from 'src/lib/plainObject';

import { type ActsFor, actsForColumns } from './actsFor';
import { emitAuditEntryCreated } from './auditLog';
import type { OnBehalfOf } from './onBehalfOf';

const log = createDebug('naturali-engine:audit');

type AuditEntryRow = InstanceType<(typeof db)['AuditEntry']>;

/**
 * The `audit_entries` columns `@ttoss/audit`'s entry has no field for. They
 * travel in its `metadata` under {@link AUDIT_COLUMNS_KEY}; every other
 * metadata key is the entry's `detail`.
 */
export type AuditColumns = {
  projectId: number | null;
  projectPublicId: string | null;
  actsFor: ActsFor | null;
  onBehalfOf: OnBehalfOf | null;
  resourceSrn: string | null;
  resourcePathSrn: string | null;
  /** The resource's id when no `resource` names its type. */
  resourcePublicId: string | null;
  status: number | null;
};

export const AUDIT_COLUMNS_KEY = 'columns';

/** The metadata an engine entry is recorded with. */
export const auditMetadata = (args: {
  columns: AuditColumns;
  detail: Record<string, unknown> | null;
}): Record<string, unknown> => {
  return { ...args.detail, [AUDIT_COLUMNS_KEY]: args.columns };
};

const splitMetadata = (
  metadata: Record<string, unknown> | null
): {
  columns: Partial<AuditColumns>;
  detail: Record<string, unknown> | null;
} => {
  if (!metadata) return { columns: {}, detail: null };
  const { [AUDIT_COLUMNS_KEY]: columns, ...detail } = metadata;
  return {
    columns: isPlainObject(columns) ? (columns as Partial<AuditColumns>) : {},
    detail: Object.keys(detail).length > 0 ? detail : null,
  };
};

const columnRow = (columns: Partial<AuditColumns>) => {
  return {
    ...actsForColumns(columns.actsFor ?? null),
    onBehalfOf: columns.onBehalfOf ?? null,
    projectId: columns.projectId ?? null,
    resourceSrn: columns.resourceSrn ?? null,
    resourcePathSrn: columns.resourcePathSrn ?? null,
    status: columns.status ?? null,
  };
};

export type AuditEntryValues = ReturnType<typeof toRow>;

const toRow = (entry: AuditEntry) => {
  const { columns, detail } = splitMetadata(entry.metadata);
  return {
    ...columnRow(columns),
    publicId: entry.id,
    createdAt: entry.occurredAt,
    action: entry.action,
    outcome: entry.outcome,
    intentId: entry.intentId,
    principalType: entry.actor?.type ?? null,
    principalId: entry.actor?.id ?? null,
    resourceType: entry.resource?.type ?? null,
    resourcePublicId: entry.resource?.id ?? columns.resourcePublicId ?? null,
    requestId: entry.requestId,
    ip: entry.ip,
    userAgent: entry.userAgent,
    detail,
  };
};

/** Inserts rows into `audit_entries` in one statement. */
export const insertAuditEntries = (
  rows: AuditEntryValues[]
): Promise<AuditEntryRow[]> => {
  return db.AuditEntry.bulkCreate(rows, { returning: true });
};

/**
 * Stores `@ttoss/audit` entries as `audit_entries` rows, a batch in one
 * statement, then fires `audit_entries.created` for each stored row.
 */
export const createAuditEntrySink = (args: {
  /** Inserts the rows in one statement and answers them as stored. */
  insert: (rows: AuditEntryValues[]) => Promise<AuditEntryRow[]>;
}): AuditSink => {
  return {
    write: async ({ entries }) => {
      if (entries.length === 0) return;
      const rows = await args.insert(entries.map(toRow));
      log('auditSink.write: stored=%d', rows.length);
      for (const [index, row] of rows.entries()) {
        emitAuditEntryCreated({
          entry: row,
          projectPublicId:
            splitMetadata(entries[index].metadata).columns.projectPublicId ??
            null,
        });
      }
    },
  };
};
