import { defineMigration, type MigrationContext } from '@ttoss/postgresdb';

import { AUTHORITY_TABLES } from './srnRewriteRows';
import { oldGlobMatches } from './srnRewriteVocabulary';

/**
 * Each evaluations operation on a run, a result or a dataset item, and each
 * update, has an action of its own. Every stored statement, Allow and Deny,
 * gains the actions its old ones reached, unless a pattern it holds already
 * matches them: policy documents, formation templates and applied properties,
 * and the documents a work authority carries. Runs before the hierarchical
 * SRN rewrite, which takes child actions off an Allow on a parent.
 */
const SPLIT_NAMES: Readonly<Record<string, readonly string[]>> = {
  GetEval: ['GetEvalRun'],
  ListEvals: ['ListEvalRuns', 'ListEvalResults'],
  CreateEval: ['UpdateEval'],
  CreateDataset: [
    'UpdateDataset',
    'CreateDatasetItem',
    'UpdateDatasetItem',
    'DeleteDatasetItem',
  ],
  ListDatasets: ['ListDatasetItems'],
};

const SPLIT = Object.entries(SPLIT_NAMES).map(([old, added]) => {
  return {
    old: `evaluations:${old}`,
    added: added.map((name) => {
      return `evaluations:${name}`;
    }),
  };
});

const COLUMNS = [
  { table: 'policies', column: 'document' },
  { table: 'formations', column: 'template' },
  { table: 'formation_resources', column: 'last_applied_properties' },
  ...AUTHORITY_TABLES.map((table) => {
    return { table, column: 'authority' };
  }),
];

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};

const isStringArray = (value: unknown): value is string[] => {
  return (
    Array.isArray(value) &&
    value.every((item) => {
      return typeof item === 'string';
    })
  );
};

const isStatement = (value: Record<string, unknown>): boolean => {
  return (
    (value.effect === 'Allow' || value.effect === 'Deny') &&
    isStringArray(value.action)
  );
};

/** The actions, each followed by the split ones it reached that none matches. */
const splitActions = (actions: string[]): string[] => {
  const out: string[] = [];
  const held = (action: string) => {
    return [...actions, ...out].some((pattern) => {
      return oldGlobMatches(pattern, action);
    });
  };
  for (const pattern of actions) {
    out.push(pattern);
    for (const { old, added } of SPLIT) {
      if (!oldGlobMatches(pattern, old)) continue;
      for (const action of added) {
        if (!held(action)) out.push(action);
      }
    }
  }
  return out;
};

/** The value with every statement's `action` split; key order kept. */
export const splitEvaluationActions = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(splitEvaluationActions);
  if (!isRecord(value)) return value;
  const statement = isStatement(value);
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      if (statement && key === 'action' && isStringArray(item)) {
        return [key, splitActions(item)];
      }
      return [key, splitEvaluationActions(item)];
    })
  );
};

const presentColumns = async (context: MigrationContext) => {
  const present: typeof COLUMNS = [];
  for (const entry of COLUMNS) {
    if (
      (await context.tableExists({ table: entry.table })) &&
      (await context.columnExists(entry))
    ) {
      present.push(entry);
    }
  }
  return present;
};

type Pending = { table: string; id: unknown; value: unknown };

const pendingRows = async (context: MigrationContext): Promise<Pending[]> => {
  const pending: Pending[] = [];
  for (const { table, column } of await presentColumns(context)) {
    const rows = await context.select<{ id: unknown; text: string }>({
      sql: `SELECT id, ${column}::text AS text FROM ${table}
            WHERE strpos(${column}::text, '"statement"') > 0 ORDER BY id`,
    });
    for (const row of rows) {
      const before: unknown = JSON.parse(row.text);
      const value = splitEvaluationActions(before);
      if (JSON.stringify(value) !== JSON.stringify(before)) {
        pending.push({ table, id: row.id, value });
      }
    }
  }
  return pending;
};

export const evaluationActionSplit = defineMigration({
  name: '2026-12-01-evaluation-action-split',
  description:
    'The split evaluations actions beside every stored action that reached their routes: policies, formation templates and applied properties, work authority.',
  isApplied: async (context) => {
    return (await pendingRows(context)).length === 0;
  },
  up: async (context) => {
    const pending = await pendingRows(context);
    context.say(`splitting evaluations actions in ${pending.length} rows`);
    if (pending.length === 0) return;
    const touched = COLUMNS.filter(({ table }) => {
      return pending.some((row) => {
        return row.table === table;
      });
    });
    const updates = touched.map(({ table, column }, index) => {
      return `u${index} AS (UPDATE ${table} t SET ${column} = i.value::json
        FROM input i WHERE i.tbl = '${table}' AND t.id::text = i.id RETURNING 1)`;
    });
    // One statement, so no row is left with an action its route no longer checks.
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
  },
});
