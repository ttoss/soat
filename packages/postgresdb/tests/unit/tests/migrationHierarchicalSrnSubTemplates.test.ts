import type { RunResult, Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_hierarchical_srn_sub_templates_${process.pid}`;
const NAME = '2026-12-09-hierarchical-srn-sub-templates';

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

const policy = (resource: unknown[]) => {
  return {
    type: 'policy',
    properties: {
      document: {
        statement: [{ effect: 'Allow', action: ['tools:CallTool'], resource }],
      },
    },
  };
};

const subscriber = (eventResources: unknown[]) => {
  return { type: 'trigger', properties: { event_resources: eventResources } };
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
  let run: RunResult;

  beforeAll(async () => {
    client = await createDatabase(DATABASE);
    await client.query(`
      CREATE TABLE projects (id serial PRIMARY KEY, public_id text NOT NULL);
      INSERT INTO projects (public_id) VALUES ('proj_A');
      CREATE TABLE formations (id serial PRIMARY KEY, project_id int, template json);
      CREATE TABLE formation_resources (
        id serial PRIMARY KEY, formation_id int, resource_type text, last_applied_properties json);
      INSERT INTO formations (project_id, template) VALUES
        (1, ${literal({
          resources: {
            T: { type: 'tool', properties: { name: 't' } },
            P: policy([
              { sub: 'srn:proj_A:tool:${T}' },
              'srn:proj_A:agent:agt_1',
              { srn: 'T' },
            ]),
            S: subscriber([{ sub: 'srn:proj_A:tool:${T}' }]),
          },
        })});
      INSERT INTO formation_resources (formation_id, resource_type, last_applied_properties) VALUES
        (1, 'trigger', ${literal({ event_resources: [{ sub: 'srn:proj_A:task:${T}' }] })});
    `);
    run = await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('reads a sub template in the colon form as not applied', () => {
    expect(run.applied).toEqual([NAME]);
  });

  test('rewrites sub-template resource names in a stored template', async () => {
    expect(
      await values({ client, table: 'formations', column: 'template' })
    ).toEqual([
      {
        resources: {
          T: { type: 'tool', properties: { name: 't' } },
          P: {
            type: 'policy',
            properties: {
              document: {
                statement: [
                  {
                    effect: 'Allow',
                    action: ['tools:CallTool'],
                    resource: [
                      { sub: 'srn:project/proj_A/tool/${T}' },
                      'srn:project/proj_A/agent/agt_1',
                    ],
                  },
                  {
                    effect: 'Allow',
                    action: ['tools:CallTool'],
                    resource: [{ srn: 'T' }],
                  },
                ],
              },
            },
          },
          S: subscriber([{ sub: 'srn:project/proj_A/tool/${T}' }]),
        },
      },
    ]);
  });

  test('rewrites sub-template resource names in applied properties', async () => {
    expect(
      await values({
        client,
        table: 'formation_resources',
        column: 'last_applied_properties',
      })
    ).toEqual([
      { event_resources: [{ sub: 'srn:project/proj_A/workflow/*/task/${T}' }] },
    ]);
  });
});
