import { defineMigration, type MigrationContext } from '@ttoss/postgresdb';

import { rewriteApprovalGrants } from './approvalGrantRewrite';
import { AUTHORITY_TABLES } from './srnRewriteRows';

/**
 * A wait on a person's approval is a decision holding one `approval` question.
 *
 * - `decisions` gains the columns an engine-opened decision carries.
 * - Every pending `approval_items` row becomes a pending decision under the
 *   same public id, so the run, task or generation that holds that id resumes
 *   on its answer. `approval_items` stays for the previous release.
 * - Every stored statement naming an `approvals:` action names the
 *   `deciders:` action that reaches the same wait instead.
 */
const COLUMNS: Array<{ column: string; type: string }> = [
  { column: 'proposed_action', type: 'json' },
  { column: 'reasoning', type: 'text' },
  { column: 'evidence', type: 'json' },
  { column: 'predicted_impact', type: 'text' },
  { column: 'dedup_key', type: 'varchar(255)' },
  { column: 'previous_decision_id', type: 'varchar(32)' },
  { column: 'policy_version', type: 'varchar(64)' },
  { column: 'source_type', type: 'varchar(32)' },
  { column: 'source_id', type: 'varchar(32)' },
  { column: 'source_node', type: 'varchar(255)' },
  { column: 'source_transition', type: 'varchar(255)' },
  { column: 'source_agent_id', type: 'varchar(32)' },
  { column: 'source_session_id', type: 'varchar(32)' },
  { column: 'idempotency_key', type: 'varchar(255)' },
  { column: 'idempotency_digest', type: 'varchar(64)' },
  { column: 'task_payload', type: 'json' },
];

// Built from entries: a line `name: '…'` here reads as a migration's name to
// `tests/harness/pendingContractions.test.mjs`.
const APPROVAL_QUESTIONS = JSON.stringify([
  Object.fromEntries([
    ['type', 'approval'],
    ['name', 'approval'],
    ['instructions', 'Approve or reject the proposed action.'],
  ]),
]);

const PENDING_WHERE = `a.status::text = 'pending'
  AND NOT EXISTS (SELECT 1 FROM decisions d WHERE d.public_id = a.public_id)`;

const COPY_SQL = `
  INSERT INTO decisions (
    public_id, project_id, questions, status, answerer_type, expires_at,
    created_at, updated_at, proposed_action, reasoning, evidence,
    predicted_impact, dedup_key, previous_decision_id, policy_version,
    source_type, source_id, source_node, source_transition, source_agent_id,
    source_session_id, idempotency_key, idempotency_digest, task_payload)
  SELECT
    a.public_id, a.project_id, $1::json, 'pending', 'person', a.expires_at,
    a.created_at, now(), a.proposed_action::json, a.reasoning,
    a.evidence::json, a.predicted_impact, a.dedup_key, a.previous_item_id,
    a.policy_version,
    CASE a.origin::text
      WHEN 'node' THEN 'orchestration_run'
      WHEN 'tool_call' THEN 'generation'
      ELSE 'task' END,
    CASE a.origin::text
      WHEN 'node' THEN r.public_id
      WHEN 'tool_call' THEN a.generation_id
      ELSE a.task_id END,
    a.node_id, a.task_transition, a.agent_id, a.session_id,
    a.idempotency_key, a.idempotency_digest, a.task_payload::json
  FROM approval_items a
  LEFT JOIN orchestration_runs r ON r.id = a.orchestration_run_id
  WHERE ${PENDING_WHERE}`;

const GRANT_COLUMNS = [
  { table: 'policies', column: 'document' },
  { table: 'formations', column: 'template' },
  { table: 'formation_resources', column: 'last_applied_properties' },
  ...AUTHORITY_TABLES.map((table) => {
    return { table, column: 'authority' };
  }),
];

const pendingCopies = async (context: MigrationContext): Promise<number> => {
  if (!(await context.tableExists({ table: 'approval_items' }))) return 0;
  if (
    !(await context.columnExists({ table: 'decisions', column: 'source_id' }))
  ) {
    return context.countOf({
      sql: `SELECT count(*) FROM approval_items a WHERE a.status::text = 'pending'`,
    });
  }
  return context.countOf({
    sql: `SELECT count(*) FROM approval_items a WHERE ${PENDING_WHERE}`,
  });
};

type Pending = { table: string; id: unknown; value: unknown };

const pendingGrants = async (context: MigrationContext): Promise<Pending[]> => {
  const pending: Pending[] = [];
  for (const { table, column } of GRANT_COLUMNS) {
    if (
      !(await context.tableExists({ table })) ||
      !(await context.columnExists({ table, column }))
    ) {
      continue;
    }
    const rows = await context.select<{ id: unknown; text: string }>({
      sql: `SELECT id, ${column}::text AS text FROM ${table}
            WHERE strpos(${column}::text, '"approvals:') > 0 ORDER BY id`,
    });
    for (const row of rows) {
      const before: unknown = JSON.parse(row.text);
      const value = rewriteApprovalGrants(before);
      if (JSON.stringify(value) !== JSON.stringify(before)) {
        pending.push({ table, id: row.id, value });
      }
    }
  }
  return pending;
};

const missingColumns = async (context: MigrationContext) => {
  const missing: typeof COLUMNS = [];
  for (const entry of COLUMNS) {
    if (
      !(await context.columnExists({
        table: 'decisions',
        column: entry.column,
      }))
    ) {
      missing.push(entry);
    }
  }
  return missing;
};

const rewriteGrants = async (context: MigrationContext): Promise<void> => {
  const pending = await pendingGrants(context);
  context.say(`rewriting approvals grants in ${pending.length} rows`);
  if (pending.length === 0) return;
  const touched = GRANT_COLUMNS.filter(({ table }) => {
    return pending.some((row) => {
      return row.table === table;
    });
  });
  const updates = touched.map(({ table, column }, index) => {
    return `u${index} AS (UPDATE ${table} t SET ${column} = i.value::json
      FROM input i WHERE i.tbl = '${table}' AND t.id::text = i.id RETURNING 1)`;
  });
  // One statement, so no row keeps an action no route checks any more.
  await context.run({
    sql: `WITH input AS (
        SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(tbl text, id text, value text)
      ), ${updates.join(', ')} SELECT 1`,
    values: [
      JSON.stringify(
        pending.map(({ table, id, value }) => {
          return { tbl: table, id: String(id), value: JSON.stringify(value) };
        })
      ),
    ],
  });
};

export const approvalsAreDecisions = defineMigration({
  name: '2026-12-12-approvals-are-decisions',
  description:
    'Decisions carry what an approval carried; pending approval_items become pending decisions, and approvals grants become deciders grants.',
  isApplied: async (context) => {
    if (!(await context.tableExists({ table: 'decisions' }))) return true;
    return (
      (await missingColumns(context)).length === 0 &&
      (await pendingCopies(context)) === 0 &&
      (await pendingGrants(context)).length === 0
    );
  },
  up: async (context) => {
    if (!(await context.tableExists({ table: 'decisions' }))) return;
    for (const { column, type } of await missingColumns(context)) {
      context.say(`adding decisions.${column}`);
      await context.addColumnIfMissing({ table: 'decisions', column, type });
    }
    const copies = await pendingCopies(context);
    context.say(`carrying ${copies} pending approvals into decisions`);
    if (copies > 0) {
      await context.run({ sql: COPY_SQL, values: [APPROVAL_QUESTIONS] });
    }
    await rewriteGrants(context);
  },
});
