import { defineMigration, type MigrationContext } from '@ttoss/postgresdb';

/**
 * Expand of the organization rename: `project_groups` becomes `organizations`,
 * with an updatable view under the old name for the previous release, and
 * each carrier gains `organization_id`, a trigger keeping it equal to
 * `project_group_id` in both directions. The contract drops the view, the
 * old columns and the trigger.
 */
export const ORGANIZATION_CARRIERS: Array<{
  table: string;
  onDelete: 'CASCADE' | 'SET NULL';
}> = [
  { table: 'policies', onDelete: 'CASCADE' },
  { table: 'projects', onDelete: 'SET NULL' },
  { table: 'api_keys', onDelete: 'CASCADE' },
];

const RENAMED_RELATIONS = [
  [
    'INDEX',
    'project_groups_public_id_unique',
    'organizations_public_id_unique',
  ],
  [
    'INDEX',
    'project_groups_owner_user_id_idx',
    'organizations_owner_user_id_idx',
  ],
  ['INDEX', 'project_groups_pkey', 'organizations_pkey'],
  ['SEQUENCE', 'project_groups_id_seq', 'organizations_id_seq'],
] as const;

const SYNC_FUNCTION = `CREATE OR REPLACE FUNCTION organization_id_sync() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.organization_id := COALESCE(NEW.organization_id, NEW.project_group_id);
    NEW.project_group_id := NEW.organization_id;
  ELSIF NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
    NEW.project_group_id := NEW.organization_id;
  ELSIF NEW.project_group_id IS DISTINCT FROM OLD.project_group_id THEN
    NEW.organization_id := NEW.project_group_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;`;

const isBaseTable = async (
  context: MigrationContext,
  table: string
): Promise<boolean> => {
  const rows = await context.select({
    sql: `SELECT 1 FROM information_schema.tables
           WHERE table_schema = current_schema() AND table_name = '${table}'
             AND table_type = 'BASE TABLE'`,
  });
  return rows.length > 0;
};

const relationExists = async (
  context: MigrationContext,
  name: string
): Promise<boolean> => {
  const rows = await context.select({
    sql: `SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = current_schema() AND c.relname = '${name}'`,
  });
  return rows.length > 0;
};

const carrierPending = async (
  context: MigrationContext,
  table: string
): Promise<boolean> => {
  return (
    (await context.tableExists({ table })) &&
    (await context.columnExists({ table, column: 'project_group_id' })) &&
    !(await context.columnExists({ table, column: 'organization_id' }))
  );
};

export const organizationTables = defineMigration({
  name: '2026-12-02-organization-tables',
  description:
    'project_groups renamed to organizations behind a view under the old name; organization_id beside project_group_id on policies, projects and api_keys, kept equal by a trigger.',
  isApplied: async (context) => {
    if (await isBaseTable(context, 'project_groups')) return false;
    for (const { table } of ORGANIZATION_CARRIERS) {
      if (await carrierPending(context, table)) return false;
    }
    return true;
  },
  up: async (context) => {
    const statements: string[] = [];
    if (await isBaseTable(context, 'project_groups')) {
      statements.push('ALTER TABLE project_groups RENAME TO organizations;');
      for (const [kind, from, to] of RENAMED_RELATIONS) {
        if (await relationExists(context, from)) {
          statements.push(`ALTER ${kind} ${from} RENAME TO ${to};`);
        }
      }
      statements.push(
        'CREATE VIEW project_groups AS SELECT * FROM organizations;'
      );
    }
    const carriers: typeof ORGANIZATION_CARRIERS = [];
    for (const carrier of ORGANIZATION_CARRIERS) {
      if (await carrierPending(context, carrier.table)) carriers.push(carrier);
    }
    if (carriers.length > 0) statements.push(SYNC_FUNCTION);
    for (const { table, onDelete } of carriers) {
      statements.push(
        `ALTER TABLE ${table} ADD COLUMN organization_id integer REFERENCES organizations (id) ON DELETE ${onDelete} ON UPDATE CASCADE;`,
        `UPDATE ${table} SET organization_id = project_group_id WHERE project_group_id IS NOT NULL;`,
        `CREATE TRIGGER ${table}_organization_id_sync BEFORE INSERT OR UPDATE ON ${table} FOR EACH ROW EXECUTE FUNCTION organization_id_sync();`
      );
    }
    if (statements.length === 0) return;
    context.say('renaming project_groups to organizations');
    await context.run({ sql: statements.join('\n') });
  },
});
