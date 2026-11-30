import { defineMigration } from '@ttoss/postgresdb';

const TABLE = 'principal_revocations';
const COLUMN = 'revoked_at';

/**
 * When a principal was revoked. `sync` never alters an existing table, so
 * the column is a migration; a row already stored revokes every credential
 * issued up to the migration, and the database default dates a row the
 * previous release writes.
 */
export const principalRevocationRevokedAt = defineMigration({
  name: '2026-11-30-principal-revocation-revoked-at',
  description:
    'principal_revocations.revoked_at, so a revocation stops only work started on a credential issued until then.',
  isApplied: async (context) => {
    if (!(await context.tableExists({ table: TABLE }))) return true;
    return context.columnExists({ table: TABLE, column: COLUMN });
  },
  up: async (context) => {
    context.say(`adding ${TABLE}.${COLUMN}`);
    await context.addColumnIfMissing({
      table: TABLE,
      column: COLUMN,
      type: 'timestamptz NOT NULL DEFAULT now()',
    });
  },
});
