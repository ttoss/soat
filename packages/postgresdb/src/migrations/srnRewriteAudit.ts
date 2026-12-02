/**
 * Audit rows rewritten to the identity name and checked path, in keyset
 * batches: the log is append-only to the model, and too large to hold whole.
 * Each batch is one statement, and a rewritten row no longer matches
 * `OLD_AUDIT_NAME`, so a rerun resumes where a failed one stopped.
 */
import type { MigrationContext } from '@ttoss/postgresdb';

import { literal } from './eventFilterPolicyConversion';
import { withLookups } from './srnRewriteLookups';
import { rewriteAuditName } from './srnRewriteStores';

/** A `srn:` or `soat:` name in the colon form. */
export const OLD_AUDIT_NAME = `'^(srn|soat):[^:/]+:'`;

const BATCH = 2000;

type AuditRow = {
  id: number;
  resource_srn: string;
  resource_public_id: string | null;
  resource_path_srn: string | null;
};

export const rewriteAuditRows = async (
  context: MigrationContext
): Promise<void> => {
  if (!(await context.tableExists({ table: 'audit_entries' }))) return;
  await context.run({
    sql: 'ALTER TABLE audit_entries ADD COLUMN IF NOT EXISTS resource_path_srn text;',
  });
  let after = 0;
  for (;;) {
    const rows = await context.select<AuditRow>({
      sql: `SELECT id, resource_srn, resource_public_id, resource_path_srn FROM audit_entries
        WHERE id > ${after} AND resource_srn ~ ${OLD_AUDIT_NAME} ORDER BY id LIMIT ${BATCH}`,
    });
    if (rows.length === 0) return;
    after = rows[rows.length - 1].id;
    const statements = await withLookups({
      context,
      rewrite: (lookups) => {
        return rows.map((row) => {
          const { name, path } = rewriteAuditName({
            srn: row.resource_srn,
            publicId: row.resource_public_id,
            lookups,
          });
          const pathSet =
            path !== null && row.resource_path_srn === null
              ? `, resource_path_srn = ${literal(path)}`
              : '';
          return `UPDATE audit_entries SET resource_srn = ${name === null ? 'NULL' : literal(name)}${pathSet} WHERE id = ${row.id};`;
        });
      },
    });
    context.say(`rewrote ${rows.length} audit rows through id ${after}`);
    await context.run({ sql: statements.join('\n') });
  }
};
