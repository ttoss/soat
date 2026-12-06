import type { Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_organization_rename_${process.pid}`;
const NAME = '2026-12-02-organization-rename';

const runnerFor = (args: { client: Sequelize }) => {
  return createMigrationRunner({
    migrations: MIGRATIONS,
    sequelize: args.client,
    log: () => {
      return undefined;
    },
  });
};

const OLD_POLICY = {
  statement: [
    {
      effect: 'Allow',
      action: ['project-groups:GetUsage', 'projects:GetProject'],
      resource: ['srn:project_group/pgrp_a/usage', 'srn:project/proj_a'],
      condition: { StringEquals: { 'iam:ResourceType': 'project_group' } },
    },
  ],
};

afterAll(async () => {
  await dropDatabase(DATABASE);
});

describe(NAME, () => {
  let client: Sequelize;

  beforeAll(async () => {
    client = await createDatabase(DATABASE);
    await client.query(`
      CREATE TABLE policies (id serial PRIMARY KEY, document jsonb NOT NULL);
      CREATE TABLE triggers (id serial PRIMARY KEY, event_resources json);
      CREATE TABLE audit_entries (id serial PRIMARY KEY, action varchar(255) NOT NULL,
        resource_srn text, resource_path_srn text);
      INSERT INTO policies (document) VALUES ('${JSON.stringify(OLD_POLICY)}');
      INSERT INTO triggers (event_resources) VALUES ('["srn:project_group/pgrp_a/*","srn:project/proj_a"]');
      INSERT INTO audit_entries (action, resource_srn, resource_path_srn) VALUES
        ('project-groups:GetUsage', 'srn:project_group/pgrp_a/usage', NULL),
        ('projects:GetProject', 'srn:project/proj_a', NULL);
    `);
    await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('rewrites policy documents and keeps other names', async () => {
    const [row] = await selectRows<{ document: unknown }>({
      client,
      sql: 'SELECT document FROM policies WHERE id = 1',
    });
    expect(row.document).toEqual({
      statement: [
        {
          effect: 'Allow',
          action: ['organizations:GetUsage', 'projects:GetProject'],
          resource: ['srn:organization/pgrp_a/usage', 'srn:project/proj_a'],
          condition: { StringEquals: { 'iam:ResourceType': 'organization' } },
        },
      ],
    });
  });

  test('rewrites a json column in its own type', async () => {
    expect(
      await selectRows<{ event_resources: unknown }>({
        client,
        sql: 'SELECT event_resources FROM triggers WHERE id = 1',
      })
    ).toEqual([
      {
        event_resources: ['srn:organization/pgrp_a/*', 'srn:project/proj_a'],
      },
    ]);
  });

  test('rewrites audit actions and names', async () => {
    expect(
      await selectRows<{ action: string; resource_srn: string }>({
        client,
        sql: 'SELECT action, resource_srn FROM audit_entries ORDER BY id',
      })
    ).toEqual([
      {
        action: 'organizations:GetUsage',
        resource_srn: 'srn:organization/pgrp_a/usage',
      },
      { action: 'projects:GetProject', resource_srn: 'srn:project/proj_a' },
    ]);
  });

  test('a second run is a no-op', async () => {
    await expect(
      runnerFor({ client }).run({ names: [NAME] })
    ).resolves.not.toThrow();
  });
});
