import { defineMigration, type MigrationContext } from '@ttoss/postgresdb';

import { AUTHORITY_TABLES } from './srnRewriteRows';

/**
 * Every stored name, action and resource type of the scope above the project
 * in its `organization` form: SRN roots, `organizations:*` actions and the
 * `iam:ResourceType` value. One pass, no dual read.
 */
export const ORGANIZATION_RENAMES: Array<{ from: string; to: string }> = [
  { from: 'srn:project_group/', to: 'srn:organization/' },
  { from: '"project-groups:', to: '"organizations:' },
  { from: '"project_group"', to: '"organization"' },
];

/** Leading tokens of a plain-text column: an audit name or action. */
const TEXT_RENAMES: Array<{ from: string; to: string }> = [
  { from: 'srn:project_group/', to: 'srn:organization/' },
  { from: 'project-groups:', to: 'organizations:' },
];

const DOCUMENT_COLUMNS: Array<{ table: string; column: string }> = [
  { table: 'policies', column: 'document' },
  { table: 'formations', column: 'template' },
  { table: 'formation_resources', column: 'last_applied_properties' },
  { table: 'triggers', column: 'event_resources' },
  { table: 'webhooks', column: 'event_resources' },
  ...AUTHORITY_TABLES.map((table) => {
    return { table, column: 'authority' };
  }),
];

const TEXT_COLUMNS: Array<{ table: string; column: string }> = [
  { table: 'audit_entries', column: 'resource_srn' },
  { table: 'audit_entries', column: 'resource_path_srn' },
  { table: 'audit_entries', column: 'action' },
];

const quote = (value: string): string => {
  return `'${value.replaceAll("'", "''")}'`;
};

const present = async (args: {
  context: MigrationContext;
  table: string;
  column: string;
}): Promise<boolean> => {
  return (
    (await args.context.tableExists({ table: args.table })) &&
    (await args.context.columnExists({
      table: args.table,
      column: args.column,
    }))
  );
};

const columnType = async (args: {
  context: MigrationContext;
  table: string;
  column: string;
}): Promise<string> => {
  const [row] = await args.context.select<{ data_type: string }>({
    sql: `SELECT data_type FROM information_schema.columns
           WHERE table_schema = current_schema()
             AND table_name = ${quote(args.table)} AND column_name = ${quote(args.column)}`,
  });
  return row.data_type;
};

const documentWhere = (column: string): string => {
  return ORGANIZATION_RENAMES.map(({ from }) => {
    return `strpos(${column}::text, ${quote(from)}) > 0`;
  }).join(' OR ');
};

const textWhere = (column: string): string => {
  return TEXT_RENAMES.map(({ from }) => {
    return `${column} LIKE ${quote(`${from}%`)}`;
  }).join(' OR ');
};

export const holdsProjectGroupForm = async (
  context: MigrationContext
): Promise<boolean> => {
  const probes = [
    ...DOCUMENT_COLUMNS.map((c) => {
      return { ...c, where: documentWhere(c.column) };
    }),
    ...TEXT_COLUMNS.map((c) => {
      return { ...c, where: textWhere(c.column) };
    }),
  ];
  for (const probe of probes) {
    if (!(await present({ context, ...probe }))) continue;
    const rows = await context.select({
      sql: `SELECT 1 FROM ${probe.table} WHERE ${probe.where} LIMIT 1`,
    });
    if (rows.length > 0) return true;
  }
  return false;
};

export const organizationRename = defineMigration({
  name: '2026-12-02-organization-rename',
  description:
    'Stored SRNs, actions and resource types of project groups in the organization form: policies, work authority, formations, event_resources and audit rows.',
  isApplied: async (context) => {
    return !(await holdsProjectGroupForm(context));
  },
  up: async (context) => {
    for (const { table, column } of DOCUMENT_COLUMNS) {
      if (!(await present({ context, table, column }))) continue;
      const type = await columnType({ context, table, column });
      const replaced = ORGANIZATION_RENAMES.reduce((expr, { from, to }) => {
        return `replace(${expr}, ${quote(from)}, ${quote(to)})`;
      }, `${column}::text`);
      await context.run({
        sql: `UPDATE ${table} SET ${column} = (${replaced})::${type} WHERE ${documentWhere(column)};`,
      });
    }
    for (const { table, column } of TEXT_COLUMNS) {
      if (!(await present({ context, table, column }))) continue;
      for (const { from, to } of TEXT_RENAMES) {
        await context.run({
          sql: `UPDATE ${table} SET ${column} = ${quote(to)} || substr(${column}, ${from.length + 1}) WHERE ${column} LIKE ${quote(`${from}%`)};`,
        });
      }
    }
    context.say(
      'renamed project group names, actions and types to organization'
    );
  },
});
