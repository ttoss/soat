import type { Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_hierarchical_srns_contracted_${process.pid}`;
const EXPANDS = [
  '2026-12-02-hierarchical-srns',
  '2026-12-02-organization-rename',
];
const NAME = '2026-12-09-hierarchical-srns-contracted';

const runnerFor = (args: { client: Sequelize }) => {
  return createMigrationRunner({
    migrations: MIGRATIONS,
    sequelize: args.client,
    log: () => {
      return undefined;
    },
  });
};

const literal = (value: unknown) => {
  return `'${JSON.stringify(value).replaceAll("'", "''")}'`;
};

const allow = (resource: string[], action = ['*']) => {
  return { statement: [{ effect: 'Allow', action, resource }] };
};

const values = async (args: {
  client: Sequelize;
  table: string;
  column: string;
}): Promise<unknown[]> => {
  const rows = await selectRows<{ value: unknown }>({
    client: args.client,
    sql: `SELECT ${args.column} AS value FROM ${args.table} ORDER BY id`,
  });
  return rows.map((row) => {
    return row.value;
  });
};

afterAll(async () => {
  await dropDatabase(DATABASE);
});

describe(NAME, () => {
  let client: Sequelize;

  beforeAll(async () => {
    client = await createDatabase(DATABASE);
    await client.query(`
      CREATE TABLE projects (id serial PRIMARY KEY, public_id text NOT NULL);
      INSERT INTO projects (public_id) VALUES ('proj_A');
      CREATE TABLE policies (id serial PRIMARY KEY, project_id int, document json NOT NULL);
      CREATE TABLE tasks (id serial PRIMARY KEY, project_id int, authority json);
      CREATE TABLE triggers (id serial PRIMARY KEY, project_id int, event_resources json);
      CREATE TABLE formations (id serial PRIMARY KEY, project_id int, template json);
      CREATE TABLE shares (id serial PRIMARY KEY, project_id int, resource_type text);
      CREATE TABLE audit_entries (id serial PRIMARY KEY, action varchar(255), resource_srn varchar(255), resource_public_id varchar(255));
      CREATE TABLE exception_items (
        id serial PRIMARY KEY, public_id text, project_id int, status text, severity text, kind text,
        title text, detail json, dedup_key text, occurrence_count int, last_seen_at timestamptz,
        created_at timestamptz, updated_at timestamptz);
    `);
    await runnerFor({ client }).run({ names: EXPANDS });

    // Rows the previous release wrote while the expand's release deployed.
    await client.query(`
      INSERT INTO audit_entries (action, resource_srn, resource_public_id) VALUES
        ('secrets:GetSecret', 'srn:project/proj_A/secret/sec_1', 'sec_1'),
        ('secrets:GetSecret', 'srn:proj_A:secret:*', 'sec_9'),
        ('iam:CreateToken', 'srn:proj_A:iam_token:*', NULL),
        ('project-groups:GetUsage', NULL, NULL);
      INSERT INTO policies (project_id, document) VALUES
        (1, ${literal(allow(['srn:project/proj_A/secret']))}),
        (1, ${literal(allow(['srn:proj_A:secret:sec_1']))}),
        (1, ${literal(allow(['*'], ['project-groups:GetUsage']))}),
        (1, ${literal(allow(['srn:organization/org_1/usage']))});
      INSERT INTO tasks (project_id, authority) VALUES
        (1, ${literal({ project: 'proj_A', caps: [{ kind: 'bound', bound: { policy: allow(['srn:proj_A:secret:sec_1']) } }] })});
      INSERT INTO triggers (project_id, event_resources) VALUES (1, ${literal(['srn:proj_A:secret:*'])});
      INSERT INTO formations (project_id, template) VALUES
        (1, ${literal({ resources: { P: { type: 'policy', properties: { document: allow(['srn:proj_A:secret:*']) } } } })});
      INSERT INTO shares (project_id, resource_type) VALUES (1, 'aiProvider');
    `);
    await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('rewrites the audit rows left in the colon form', async () => {
    expect(
      await values({ client, table: 'audit_entries', column: 'resource_srn' })
    ).toEqual([
      'srn:project/proj_A/secret/sec_1',
      'srn:project/proj_A/secret/sec_9',
      'srn:project/proj_A/iam_token',
      null,
    ]);
    expect(
      await values({ client, table: 'audit_entries', column: 'action' })
    ).toEqual([
      'secrets:GetSecret',
      'secrets:GetSecret',
      'iam:CreateToken',
      'organizations:GetUsage',
    ]);
  });

  test('rewrites policies, and names a project group action for its organization', async () => {
    expect(
      await values({ client, table: 'policies', column: 'document' })
    ).toEqual([
      allow(['srn:project/proj_A/secret']),
      allow(['srn:project/proj_A/secret/sec_1']),
      allow(['*'], ['organizations:GetUsage']),
      allow(['srn:organization/org_1/usage']),
    ]);
  });

  test('rewrites work authority, event_resources, formations and shares', async () => {
    expect(
      await values({ client, table: 'tasks', column: 'authority' })
    ).toEqual([
      {
        project: 'proj_A',
        caps: [
          {
            kind: 'bound',
            bound: { policy: allow(['srn:project/proj_A/secret/sec_1']) },
          },
        ],
      },
    ]);
    expect(
      await values({ client, table: 'triggers', column: 'event_resources' })
    ).toEqual([['srn:project/proj_A/secret']]);
    expect(
      await values({ client, table: 'formations', column: 'template' })
    ).toEqual([
      {
        resources: {
          P: {
            type: 'policy',
            properties: { document: allow(['srn:project/proj_A/secret']) },
          },
        },
      },
    ]);
    expect(
      await values({ client, table: 'shares', column: 'resource_type' })
    ).toEqual(['ai_provider']);
  });
});
