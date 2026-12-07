import type { AuditEntry } from '@ttoss/audit';
import { runAuditSinkConformance } from '@ttoss/audit/testing';
import { db } from 'src/db';
import {
  AUDIT_COLUMNS_KEY,
  createAuditEntrySink,
  insertAuditEntries,
} from 'src/lib/auditSink';

/** An entry as `audit_entries` holds it, read back without the sink. */
const toAuditEntry = (
  row: InstanceType<(typeof db)['AuditEntry']>
): AuditEntry => {
  return {
    id: row.publicId,
    occurredAt: row.createdAt,
    action: row.action,
    outcome: row.outcome as AuditEntry['outcome'],
    actor:
      row.principalType && row.principalId
        ? { type: row.principalType, id: row.principalId }
        : null,
    resource:
      row.resourceType && row.resourcePublicId
        ? { type: row.resourceType, id: row.resourcePublicId }
        : null,
    requestId: row.requestId,
    ip: row.ip,
    userAgent: row.userAgent,
    metadata: row.detail,
    intentId: row.intentId,
  };
};

runAuditSinkConformance({
  name: 'audit_entries',
  setup: async () => {
    return {
      sink: createAuditEntrySink({ insert: insertAuditEntries }),
      unavailableSink: createAuditEntrySink({
        insert: (rows) => {
          return db.AuditEntry.schema('audit_store_unreachable').bulkCreate(
            rows,
            { returning: true }
          );
        },
      }),
      readEntries: async ({ ids }) => {
        const rows = await db.AuditEntry.findAll({
          where: { publicId: ids },
        });
        return rows.map(toAuditEntry);
      },
    };
  },
});

describe('audit_entries columns', () => {
  test('the columns key fills the columns and stays out of detail', async () => {
    const sink = createAuditEntrySink({ insert: insertAuditEntries });
    await sink.write({
      entries: [
        {
          id: 'audit_columnskeyrow1',
          occurredAt: new Date(),
          action: 'secrets:DeleteSecret',
          outcome: 'success',
          actor: { type: 'user', id: 'user_columns' },
          resource: { type: 'secret', id: 'sec_columns' },
          requestId: null,
          ip: null,
          userAgent: null,
          intentId: 'audit_columnsintent1',
          metadata: {
            additionalChecks: [],
            [AUDIT_COLUMNS_KEY]: {
              projectId: null,
              projectPublicId: null,
              actsFor: { type: 'end_user', id: 'eu_1' },
              onBehalfOf: null,
              resourceSrn: 'srn:project/proj_x/secret/sec_columns',
              resourcePathSrn: null,
              resourcePublicId: null,
              status: 204,
            },
          },
        },
      ],
    });
    const row = await db.AuditEntry.findOne({
      where: { publicId: 'audit_columnskeyrow1' },
    });
    expect(row).toMatchObject({
      status: 204,
      actsForType: 'end_user',
      actsForId: 'eu_1',
      resourceSrn: 'srn:project/proj_x/secret/sec_columns',
      resourceType: 'secret',
      resourcePublicId: 'sec_columns',
      intentId: 'audit_columnsintent1',
      detail: { additionalChecks: [] },
    });
  });
});
