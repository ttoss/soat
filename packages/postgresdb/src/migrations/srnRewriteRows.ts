/**
 * The stored rows `2026-12-02-hierarchical-srns` rewrites, each store's read
 * and the update its rewrite becomes. Rows are read and rewritten in full
 * before any is written, so a pattern nothing maps fails the migration
 * naming its row and leaves every store as it was.
 */
import type { MigrationContext } from '@ttoss/postgresdb';

import { insertManualReview, literal } from './eventFilterPolicyConversion';
import {
  rewriteEventResources,
  rewritePolicyDocument,
} from './srnRewriteDocuments';
import { withLookups } from './srnRewriteLookups';
import { type RowScope, scoped } from './srnRewriteOldForm';
import {
  renameFormationType,
  renameFormationTypeValues,
  rewriteAuthority,
  rewriteFormationProperties,
  rewriteFormationTemplate,
  rewritePriceResource,
} from './srnRewriteStores';
import type { SrnLookups } from './srnRewriteVocabulary';

export const AUTHORITY_TABLES = [
  'generations',
  'orchestration_runs',
  'tasks',
  'playbook_executions',
  'eval_runs',
  'trigger_firings',
];

/** One row's rewrite: the columns it sets, and the reports its project files. */
export type RowUpdate = {
  table: string;
  id: number;
  set: Record<string, string | null>;
  projectId: number | null;
  reports: string[];
};

type Row = {
  id: number;
  project_id: number | null;
  project: string | null;
} & Record<string, unknown>;

const parse = (value: unknown): unknown => {
  return typeof value === 'string' ? JSON.parse(value) : value;
};

const json = (value: unknown): string => {
  return JSON.stringify(value);
};

const present = async (
  context: MigrationContext,
  table: string,
  column: string
): Promise<boolean> => {
  return (
    (await context.tableExists({ table })) &&
    (await context.columnExists({ table, column }))
  );
};

const selectRows = async (
  context: MigrationContext,
  sql: string
): Promise<Row[]> => {
  return context.select<Row>({ sql });
};

/** Each row through `rewrite`, against lookups answering every row's questions. */
const rewriteRows = async (args: {
  context: MigrationContext;
  rows: Row[];
  rewrite: (row: Row, lookups: SrnLookups) => RowUpdate | null;
}): Promise<RowUpdate[]> => {
  return withLookups({
    context: args.context,
    rewrite: (lookups) => {
      return args.rows.flatMap((row) => {
        const update = args.rewrite(row, lookups);
        return update ? [update] : [];
      });
    },
  });
};

const policyUpdates = async (
  context: MigrationContext,
  rows: RowScope
): Promise<RowUpdate[]> => {
  if (!(await present(context, 'policies', 'document'))) return [];
  const read = await selectRows(
    context,
    `SELECT p.id, p.project_id, pr.public_id AS project, p.document::text AS document
       FROM policies p LEFT JOIN projects pr ON pr.id = p.project_id
       WHERE ${scoped({ rows, where: 'TRUE', column: 'p.document' })} ORDER BY p.id`
  );
  return rewriteRows({
    context,
    rows: read,
    rewrite: (row, lookups) => {
      const result = rewritePolicyDocument({
        document: parse(row.document),
        lookups,
        where: `policies row ${row.id}`,
      });
      if (!result.changed) return null;
      return {
        table: 'policies',
        id: row.id,
        set: { document: json(result.value) },
        projectId: row.project_id,
        reports: result.reports,
      };
    },
  });
};

const authorityUpdates = async (
  context: MigrationContext,
  table: string,
  rows: RowScope
): Promise<RowUpdate[]> => {
  if (!(await present(context, table, 'authority'))) return [];
  const read = await selectRows(
    context,
    `SELECT t.id, pr.id AS project_id, pr.public_id AS project, t.authority::text AS authority
       FROM ${table} t LEFT JOIN projects pr ON pr.public_id = t.authority::json->>'project'
       WHERE ${scoped({ rows, where: `t.authority::text LIKE '%"statement"%'`, column: 't.authority' })} ORDER BY t.id`
  );
  return rewriteRows({
    context,
    rows: read,
    rewrite: (row, lookups) => {
      const result = rewriteAuthority({
        authority: parse(row.authority),
        lookups,
        where: `${table} row ${row.id} authority`,
      });
      if (!result.changed) return null;
      return {
        table,
        id: row.id,
        set: { authority: json(result.value) },
        projectId: row.project_id,
        reports: result.reports,
      };
    },
  });
};

const subscriberUpdates = async (
  context: MigrationContext,
  table: string,
  rows: RowScope
): Promise<RowUpdate[]> => {
  if (!(await present(context, table, 'event_resources'))) return [];
  const read = await selectRows(
    context,
    `SELECT id, project_id, event_resources::text AS event_resources
       FROM ${table}
       WHERE ${scoped({ rows, where: 'event_resources IS NOT NULL', column: 'event_resources' })} ORDER BY id`
  );
  return rewriteRows({
    context,
    rows: read,
    rewrite: (row, lookups) => {
      const result = rewriteEventResources({
        resources: parse(row.event_resources),
        lookups,
        where: `${table} row ${row.id} event_resources`,
      });
      if (!result.changed) return null;
      return {
        table,
        id: row.id,
        set: { event_resources: json(result.value) },
        projectId: row.project_id,
        reports: result.reports,
      };
    },
  });
};

const formationUpdates = async (
  context: MigrationContext,
  rows: RowScope
): Promise<RowUpdate[]> => {
  if (!(await present(context, 'formations', 'template'))) return [];
  const read = await selectRows(
    context,
    `SELECT f.id, f.project_id, pr.public_id AS project, f.template::text AS template
       FROM formations f LEFT JOIN projects pr ON pr.id = f.project_id
       WHERE ${scoped({ rows, where: 'f.template IS NOT NULL', column: 'f.template', also: `f.template::text LIKE '%"project_price"%'` })} ORDER BY f.id`
  );
  return rewriteRows({
    context,
    rows: read,
    rewrite: (row, lookups) => {
      const result = rewriteFormationTemplate({
        template: parse(row.template),
        lookups,
        where: `formations row ${row.id} template`,
      });
      if (!result.changed) return null;
      return {
        table: 'formations',
        id: row.id,
        set: { template: json(result.value) },
        projectId: row.project_id,
        reports: result.reports,
      };
    },
  });
};

const formationResourceUpdates = async (
  context: MigrationContext,
  rows: RowScope
): Promise<RowUpdate[]> => {
  if (!(await present(context, 'formation_resources', 'resource_type')))
    return [];
  const read = await selectRows(
    context,
    `SELECT r.id, f.project_id, r.resource_type, r.last_applied_properties::text AS properties
       FROM formation_resources r JOIN formations f ON f.id = r.formation_id
       WHERE ${scoped({ rows, where: 'TRUE', column: 'r.last_applied_properties', also: `r.resource_type = 'project_price'` })} ORDER BY r.id`
  );
  return rewriteRows({
    context,
    rows: read,
    rewrite: (row, lookups) => {
      const type = renameFormationType(String(row.resource_type));
      const result = rewriteFormationProperties({
        type,
        properties: parse(row.properties),
        lookups,
        where: `formation_resources row ${row.id} last_applied_properties`,
      });
      if (!result.changed && type === row.resource_type) return null;
      return {
        table: 'formation_resources',
        id: row.id,
        set: {
          resource_type: type,
          ...(result.changed
            ? { last_applied_properties: json(result.value) }
            : {}),
        },
        projectId: row.project_id,
        reports: result.reports,
      };
    },
  });
};

const formationOperationUpdates = async (
  context: MigrationContext
): Promise<RowUpdate[]> => {
  if (!(await present(context, 'formation_operations', 'events'))) return [];
  const rows = await selectRows(
    context,
    `SELECT id, NULL AS project_id, events::text AS events, plan::text AS plan
       FROM formation_operations
       WHERE events::text LIKE '%"project_price"%' OR plan::text LIKE '%"project_price"%' ORDER BY id`
  );
  return rows.map((row) => {
    const set: Record<string, string | null> = {};
    for (const column of ['events', 'plan']) {
      if (row[column] !== null)
        set[column] = json(renameFormationTypeValues(parse(row[column])));
    }
    return {
      table: 'formation_operations',
      id: row.id,
      set,
      projectId: null,
      reports: [],
    };
  });
};

const priceUpdates = async (
  context: MigrationContext
): Promise<RowUpdate[]> => {
  if (!(await present(context, 'price_books', 'resource'))) return [];
  const rows = await selectRows(
    context,
    `SELECT id, project_id, resource, model FROM price_books
       WHERE resource ~ '^srn:[^:/]+:' ORDER BY id`
  );
  return rewriteRows({
    context,
    rows,
    rewrite: (row, lookups) => {
      const name = rewritePriceResource({
        resource: String(row.resource),
        lookups,
      });
      if (name === null)
        throw new Error(
          `price_books row ${row.id}: resource '${String(row.resource)}' names no tool or agent`
        );
      const set: Record<string, string | null> = { resource: name };
      if (row.model === row.resource) set.model = name;
      return {
        table: 'price_books',
        id: row.id,
        set,
        projectId: row.project_id,
        reports: [],
      };
    },
  });
};

/** Every row update the stores need, failing on the first pattern nothing maps. */
export const storeUpdates = async (args: {
  context: MigrationContext;
  rows: RowScope;
}): Promise<RowUpdate[]> => {
  const { context, rows } = args;
  const updates = [...(await policyUpdates(context, rows))];
  for (const table of AUTHORITY_TABLES)
    updates.push(...(await authorityUpdates(context, table, rows)));
  for (const table of ['triggers', 'webhooks'])
    updates.push(...(await subscriberUpdates(context, table, rows)));
  updates.push(...(await formationUpdates(context, rows)));
  updates.push(...(await formationResourceUpdates(context, rows)));
  updates.push(...(await formationOperationUpdates(context)));
  updates.push(...(await priceUpdates(context)));
  return updates;
};

/** One row's `UPDATE`, and the review its project files for each lossy rewrite. */
export const updateStatements = (update: RowUpdate): string[] => {
  const assignments = Object.entries(update.set).map(([column, value]) => {
    return `${column} = ${value === null ? 'NULL' : literal(value)}`;
  });
  const statements = [
    `UPDATE ${update.table} SET ${assignments.join(', ')} WHERE id = ${update.id};`,
  ];
  if (update.reports.length > 0 && update.projectId !== null) {
    statements.push(
      insertManualReview({
        projectId: update.projectId,
        title: `Review the rewritten SRNs of ${update.table} row ${update.id}`,
        detail: {
          table: update.table,
          row: update.id,
          rewrites: update.reports,
        },
        dedupKey: `hierarchical-srns:${update.table}:${update.id}`,
      })
    );
  }
  return statements;
};
