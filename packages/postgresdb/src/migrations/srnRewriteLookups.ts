/**
 * The rows `srnRewritePatterns.ts` asks about, fetched in bulk: a rewrite runs
 * once against a recorder to learn which ids it needs, then against the
 * answers.
 */
import type { MigrationContext } from '@ttoss/postgresdb';

import { literal } from './eventFilterPolicyConversion';
import type { SrnLookups } from './srnRewriteVocabulary';

type ChildTable = {
  table: string;
  idColumn: string;
  foreignKey: string;
  parentTable: string;
};

const CHILD_TABLES: Readonly<Record<string, ChildTable>> = {
  task: {
    table: 'tasks',
    idColumn: 'public_id',
    foreignKey: 'workflow_id',
    parentTable: 'workflows',
  },
  orchestration_run: {
    table: 'orchestration_runs',
    idColumn: 'public_id',
    foreignKey: 'orchestration_id',
    parentTable: 'orchestrations',
  },
  eval_run: {
    table: 'eval_runs',
    idColumn: 'public_id',
    foreignKey: 'eval_id',
    parentTable: 'evals',
  },
  trigger_firing: {
    table: 'trigger_firings',
    idColumn: 'public_id',
    foreignKey: 'trigger_id',
    parentTable: 'triggers',
  },
  playbook_case: {
    table: 'playbook_cases',
    idColumn: 'public_id',
    foreignKey: 'playbook_id',
    parentTable: 'playbooks',
  },
  dataset_item: {
    table: 'dataset_items',
    idColumn: 'public_id',
    foreignKey: 'dataset_id',
    parentTable: 'datasets',
  },
  collection_item: {
    table: 'collection_items',
    idColumn: 'key',
    foreignKey: 'collection_id',
    parentTable: 'collections',
  },
  memory: {
    table: 'memories',
    idColumn: 'public_id',
    foreignKey: 'memory_store_id',
    parentTable: 'memory_stores',
  },
  memory_rule: {
    table: 'memory_rules',
    idColumn: 'public_id',
    foreignKey: 'memory_store_id',
    parentTable: 'memory_stores',
  },
};

const OWNER_TABLES: Readonly<Record<string, string>> = {
  tool: 'tools',
  agent: 'agents',
  ai_provider: 'ai_providers',
  share: 'shares',
};

/** A key matching rows under more than one parent names none of them. */
const AMBIGUOUS = '\u0000';

type Needs = {
  parents: Map<string, Set<string>>;
  owners: Map<string, Set<string>>;
};

const need = (map: Map<string, Set<string>>, type: string, id: string) => {
  const ids = map.get(type) ?? new Set<string>();
  ids.add(id);
  map.set(type, ids);
};

/** Lookups that answer nothing and remember every question. */
export const recordingLookups = (): { lookups: SrnLookups; needs: Needs } => {
  const needs: Needs = { parents: new Map(), owners: new Map() };
  return {
    needs,
    lookups: {
      parentOf: ({ type, id }) => {
        need(needs.parents, type, id);
        return null;
      },
      ownerOf: ({ type, id }) => {
        need(needs.owners, type, id);
        return null;
      },
    },
  };
};

const inList = (ids: Set<string>): string => {
  return [...ids].map(literal).join(', ');
};

const fetchParents = async (args: {
  context: MigrationContext;
  type: string;
  ids: Set<string>;
}): Promise<Map<string, string>> => {
  const answers = new Map<string, string>();
  const child = CHILD_TABLES[args.type];
  if (!child || !(await args.context.tableExists({ table: child.table })))
    return answers;
  const rows = await args.context.select<{
    id: string;
    project: string;
    parent: string;
  }>({
    sql: `SELECT c.${child.idColumn} AS id, pr.public_id AS project, par.public_id AS parent
      FROM ${child.table} c
      JOIN ${child.parentTable} par ON par.id = c.${child.foreignKey}
      JOIN projects pr ON pr.id = par.project_id
      WHERE c.${child.idColumn} IN (${inList(args.ids)})`,
  });
  for (const row of rows) {
    const key = `${row.project}/${row.id}`;
    const seen = answers.get(key);
    answers.set(
      key,
      seen === undefined || seen === row.parent ? row.parent : AMBIGUOUS
    );
  }
  return answers;
};

const fetchOwners = async (args: {
  context: MigrationContext;
  type: string;
  ids: Set<string>;
}): Promise<Map<string, string>> => {
  const answers = new Map<string, string>();
  const table = OWNER_TABLES[args.type];
  if (!table || !(await args.context.tableExists({ table }))) return answers;
  const rows = await args.context.select<{ id: string; project: string }>({
    sql: `SELECT t.public_id AS id, pr.public_id AS project
      FROM ${table} t JOIN projects pr ON pr.id = t.project_id
      WHERE t.public_id IN (${inList(args.ids)})`,
  });
  for (const row of rows) answers.set(row.id, row.project);
  return answers;
};

/** Lookups answering every question the recorder heard. */
export const fetchLookups = async (args: {
  context: MigrationContext;
  needs: Needs;
}): Promise<SrnLookups> => {
  const parents = new Map<string, Map<string, string>>();
  for (const [type, ids] of args.needs.parents) {
    parents.set(type, await fetchParents({ context: args.context, type, ids }));
  }
  const owners = new Map<string, Map<string, string>>();
  for (const [type, ids] of args.needs.owners) {
    owners.set(type, await fetchOwners({ context: args.context, type, ids }));
  }
  return {
    parentOf: ({ type, project, id }) => {
      const parent = parents.get(type)?.get(`${project}/${id}`);
      return parent === undefined || parent === AMBIGUOUS ? null : parent;
    },
    ownerOf: ({ type, id }) => {
      return owners.get(type)?.get(id) ?? null;
    },
  };
};

/** Runs `rewrite` once to learn its questions, then against their answers. */
export const withLookups = async <T>(args: {
  context: MigrationContext;
  rewrite: (lookups: SrnLookups) => T;
}): Promise<T> => {
  const recorder = recordingLookups();
  try {
    args.rewrite(recorder.lookups);
  } catch {
    // The answered run raises the same failure, naming its row.
  }
  return args.rewrite(
    await fetchLookups({ context: args.context, needs: recorder.needs })
  );
};
