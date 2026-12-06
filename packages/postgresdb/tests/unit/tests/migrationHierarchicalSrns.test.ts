import type { RunResult, Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_hierarchical_srns_${process.pid}`;
const NAME = '2026-12-02-hierarchical-srns';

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

const column = async (args: {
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

const DENY_SECRET = {
  effect: 'Deny',
  action: ['secrets:*'],
  resource: ['srn:proj_A:secret:sec_1'],
};

afterAll(async () => {
  await dropDatabase(DATABASE);
});

describe(NAME, () => {
  let client: Sequelize;
  let firstRun: RunResult;

  beforeAll(async () => {
    client = await createDatabase(DATABASE);

    // The tables as they stand before the change, reduced to the columns it
    // reads and writes.
    await client.query(`
      CREATE TABLE projects (id serial PRIMARY KEY, public_id text NOT NULL);
      INSERT INTO projects (public_id) VALUES ('proj_A'), ('proj_PUB');

      CREATE TABLE workflows (id serial PRIMARY KEY, public_id text, project_id int);
      INSERT INTO workflows (public_id, project_id) VALUES ('wf_1', 1);
      CREATE TABLE tools (id serial PRIMARY KEY, public_id text, project_id int);
      INSERT INTO tools (public_id, project_id) VALUES ('tool_pub', 2);

      CREATE TABLE tasks (id serial PRIMARY KEY, public_id text, project_id int, workflow_id int, authority json);
      INSERT INTO tasks (public_id, project_id, workflow_id, authority) VALUES
        ('task_1', 1, 1, ${literal({ project: 'proj_A', caps: [{ kind: 'bound', bound: { policy: { statement: [DENY_SECRET] } } }] })});

      CREATE TABLE policies (id serial PRIMARY KEY, project_id int, project_group_id int, document json NOT NULL);
      INSERT INTO policies (project_id, document) VALUES
        (1, ${literal({ statement: [{ effect: 'Allow', action: ['tasks:*', 'tools:CallTool'], resource: ['srn:proj_A:task:task_1', 'srn:proj_A:tool:tool_pub'], condition: { StringEquals: { 'iam:ResourceType': 'aiProvider' } } }] })}),
        (1, ${literal({ statement: [{ effect: 'Allow', action: ['*'], resource: ['srn:project-group:pg_1:balance/*'] }] })}),
        (NULL, ${literal({ statement: [{ effect: 'Allow', action: ['*'], resource: ['*'] }] })});

      CREATE TABLE triggers (id serial PRIMARY KEY, project_id int, event_resources json);
      INSERT INTO triggers (project_id, event_resources) VALUES (1, ${literal(['srn:proj_A:task:*'])}), (1, NULL);

      CREATE TABLE price_books (id serial PRIMARY KEY, project_id int, provider text, model text, resource text);
      INSERT INTO price_books (project_id, provider, model, resource) VALUES
        (1, 'naturali-engine', 'srn:proj_A:tool:tool_x', 'srn:proj_A:tool:tool_x'),
        (NULL, 'openai', 'gpt-x', NULL);

      CREATE TABLE shares (id serial PRIMARY KEY, project_id int, public_id text, resource_type text, resource_id text);
      INSERT INTO shares (project_id, public_id, resource_type, resource_id) VALUES (2, 'shr_1', 'aiProvider', 'aip_1');

      CREATE TABLE audit_entries (id serial PRIMARY KEY, resource_srn varchar(255), resource_public_id varchar(255));
      INSERT INTO audit_entries (resource_srn, resource_public_id) VALUES
        ('soat:proj_A:secret:*', 'sec_9'),
        ('srn:proj_A:*:x_1', 'x_1'),
        ('srn:proj_A:document:/a/b c.txt', 'doc_1'),
        (NULL, NULL),
        ('srn:project/proj_A/secret/sec_1', 'sec_1');

      CREATE TABLE exception_items (
        id serial PRIMARY KEY, public_id text, project_id int, status text, severity text, kind text,
        title text, detail json, dedup_key text, occurrence_count int, last_seen_at timestamptz,
        created_at timestamptz, updated_at timestamptz);
    `);

    firstRun = await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('a database holding the colon form runs it rather than detecting it', () => {
    expect(firstRun.applied).toEqual([NAME]);
  });

  test("a running generation's stored bound keeps denying the same secret", async () => {
    expect(
      await column({ client, table: 'tasks', column: 'authority' })
    ).toEqual([
      {
        project: 'proj_A',
        caps: [
          {
            kind: 'bound',
            bound: {
              policy: {
                statement: [
                  {
                    ...DENY_SECRET,
                    resource: ['srn:project/proj_A/secret/sec_1'],
                  },
                ],
              },
            },
          },
        ],
      },
    ]);
  });

  test('stored policies name children under their parent and shared resources under their publisher', async () => {
    expect(
      await column({ client, table: 'policies', column: 'document' })
    ).toEqual([
      {
        statement: [
          {
            effect: 'Allow',
            action: ['tasks:*', 'tools:CallTool'],
            resource: [
              'srn:project/proj_A/workflow/wf_1/task/task_1',
              'srn:project/proj_PUB/tool/tool_pub',
            ],
            condition: { StringEquals: { 'iam:ResourceType': 'ai_provider' } },
          },
        ],
      },
      { statement: [] },
      { statement: [{ effect: 'Allow', action: ['*'], resource: ['*'] }] },
    ]);
  });

  test('a dropped statement files a review on its project', async () => {
    const rows = await selectRows<{ project_id: number; dedup_key: string }>({
      client,
      sql: 'SELECT project_id, dedup_key FROM exception_items ORDER BY id',
    });
    expect(rows).toEqual([
      { project_id: 1, dedup_key: 'hierarchical-srns:policies:2' },
    ]);
  });

  test('event resources, price rows and share types are rewritten', async () => {
    expect(
      await column({ client, table: 'triggers', column: 'event_resources' })
    ).toEqual([['srn:project/proj_A/workflow/*/task'], null]);
    expect(
      await column({ client, table: 'price_books', column: 'resource' })
    ).toEqual(['srn:project/proj_A/tool/tool_x', null]);
    expect(
      await column({ client, table: 'price_books', column: 'model' })
    ).toEqual(['srn:project/proj_A/tool/tool_x', 'gpt-x']);
    expect(
      await column({ client, table: 'shares', column: 'resource_type' })
    ).toEqual(['ai_provider']);
  });

  test('audit rows hold the identity name and the checked path', async () => {
    const rows = await selectRows<{
      resource_srn: string | null;
      resource_path_srn: string | null;
    }>({
      client,
      sql: 'SELECT resource_srn, resource_path_srn FROM audit_entries ORDER BY id',
    });
    expect(rows).toEqual([
      {
        resource_srn: 'srn:project/proj_A/secret/sec_9',
        resource_path_srn: null,
      },
      { resource_srn: null, resource_path_srn: null },
      {
        resource_srn: 'srn:project/proj_A/document/doc_1',
        resource_path_srn: 'srn:project/proj_A/path/a/b%20c.txt',
      },
      { resource_srn: null, resource_path_srn: null },
      {
        resource_srn: 'srn:project/proj_A/secret/sec_1',
        resource_path_srn: null,
      },
    ]);
  });

  test('re-running it is a no-op', async () => {
    const result = await runnerFor({ client }).run({ names: [NAME] });
    expect(result.applied).toEqual([]);
  });
});

describe(`${NAME} with a pattern nothing maps`, () => {
  const FAILING = `${DATABASE}_failing`;
  let client: Sequelize;

  beforeAll(async () => {
    client = await createDatabase(FAILING);
    await client.query(`
      CREATE TABLE projects (id serial PRIMARY KEY, public_id text NOT NULL);
      CREATE TABLE policies (id serial PRIMARY KEY, project_id int, document json NOT NULL);
      INSERT INTO policies (document) VALUES
        (${literal({ statement: [{ effect: 'Allow', action: ['*'], resource: ['srn:proj_A:secret:sec_1'] }] })}),
        (${literal({ statement: [{ effect: 'Allow', action: ['*'], resource: ['arn:aws:s3:::b'] }] })});
    `);
  });

  afterAll(async () => {
    await client?.close();
    await dropDatabase(FAILING);
  });

  test('it fails naming the row and writes nothing', async () => {
    await expect(runnerFor({ client }).run({ names: [NAME] })).rejects.toThrow(
      'policies row 2'
    );
    expect(
      await column({ client, table: 'policies', column: 'document' })
    ).toEqual([
      {
        statement: [
          {
            effect: 'Allow',
            action: ['*'],
            resource: ['srn:proj_A:secret:sec_1'],
          },
        ],
      },
      {
        statement: [
          { effect: 'Allow', action: ['*'], resource: ['arn:aws:s3:::b'] },
        ],
      },
    ]);
  });
});

describe(`${NAME} on a database that predates the tables`, () => {
  const EMPTY = `${DATABASE}_empty`;
  let client: Sequelize;

  beforeAll(async () => {
    client = await createDatabase(EMPTY);
  });

  afterAll(async () => {
    await client?.close();
    await dropDatabase(EMPTY);
  });

  test('it records itself without running', async () => {
    const result = await runnerFor({ client }).run({ names: [NAME] });
    expect(result.detected).toEqual([NAME]);
  });
});
