import { defineMigration, type MigrationContext } from '@ttoss/postgresdb';

import { AUTHORITY_TABLES } from './srnRewriteRows';

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};

/** A trigger-held grant as the resource grant naming the same trigger. */
const resourceGrant = (grant: unknown): unknown => {
  return isRecord(grant) &&
    grant.holder === 'trigger' &&
    typeof grant.trigger === 'string'
    ? { holder: 'resource', carrier: 'triggers', id: grant.trigger }
    : grant;
};

/** The authority with its grant and each grant cap read as a resource grant; key order kept. */
const rewriteAuthority = (authority: unknown): unknown => {
  if (!isRecord(authority)) return authority;
  return Object.fromEntries(
    Object.entries(authority).map(([key, value]) => {
      if (key === 'grant') return [key, resourceGrant(value)];
      if (key === 'caps' && Array.isArray(value)) {
        return [
          key,
          value.map((cap) => {
            return isRecord(cap) && cap.kind === 'grant'
              ? { ...cap, grant: resourceGrant(cap.grant) }
              : cap;
          }),
        ];
      }
      return [key, value];
    })
  );
};

type Pending = { table: string; id: string; value: string };

const pendingRows = async (context: MigrationContext): Promise<Pending[]> => {
  const pending: Pending[] = [];
  for (const table of AUTHORITY_TABLES) {
    if (
      !(await context.tableExists({ table })) ||
      !(await context.columnExists({ table, column: 'authority' }))
    ) {
      continue;
    }
    const rows = await context.select<{ id: unknown; text: string }>({
      sql: `SELECT id, authority::text AS text FROM ${table}
            WHERE authority::jsonb->'grant'->>'holder' = 'trigger'
               OR jsonb_path_exists(authority::jsonb,
                    '$.caps[*] ? (@.kind == "grant").grant ? (@.holder == "trigger")')
            ORDER BY id`,
    });
    for (const row of rows) {
      pending.push({
        table,
        id: String(row.id),
        value: JSON.stringify(rewriteAuthority(JSON.parse(row.text))),
      });
    }
  }
  return pending;
};

/**
 * Every stored work authority names a trigger's grant as the resource grant
 * of carrier `triggers`, in `grant` and in each grant cap.
 */
export const triggerGrantHolder = defineMigration({
  name: '2026-12-03-trigger-grant-holder',
  description:
    "Rewrites each stored work authority's trigger-held grant, and each grant cap's, to the resource grant naming the trigger.",
  isApplied: async (context) => {
    return (await pendingRows(context)).length === 0;
  },
  up: async (context) => {
    const pending = await pendingRows(context);
    context.say(`rewriting the trigger grant in ${pending.length} authorities`);
    if (pending.length === 0) return;
    const touched = AUTHORITY_TABLES.filter((table) => {
      return pending.some((row) => {
        return row.table === table;
      });
    });
    const updates = touched.map((table, index) => {
      return `u${index} AS (UPDATE ${table} t SET authority = i.value::json
        FROM input i WHERE i.tbl = '${table}' AND t.id::text = i.id RETURNING 1)`;
    });
    // One statement, so no authority is left naming a holder nothing reads.
    await context.run({
      sql: `WITH input AS (
          SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(tbl text, id text, value text)
        ), ${updates.join(', ')} SELECT 1`,
      values: [
        JSON.stringify(
          pending.map(({ table, id, value }) => {
            return { tbl: table, id, value };
          })
        ),
      ],
    });
  },
});
