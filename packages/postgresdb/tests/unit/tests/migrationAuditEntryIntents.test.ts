import type { Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_audit_entry_intents_${process.pid}`;
const NAME = '2026-12-07-audit-entry-intents';

const runnerFor = (args: { client: Sequelize }) => {
  return createMigrationRunner({
    migrations: MIGRATIONS,
    sequelize: args.client,
    log: () => {
      return undefined;
    },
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
      CREATE TABLE audit_entries (id serial PRIMARY KEY,
        public_id varchar(32), action varchar(255) NOT NULL,
        status integer NOT NULL);
      INSERT INTO audit_entries (action, status) VALUES
        ('secrets:CreateSecret', 201), ('secrets:DeleteSecret', 403),
        ('secrets:GetSecret', 401), ('tools:CallTool', 500),
        ('tools:UpdateTool', 404);
    `);
    await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('backfills outcome from status', async () => {
    expect(
      await selectRows<{ status: number; outcome: string }>({
        client,
        sql: 'SELECT status, outcome FROM audit_entries ORDER BY id',
      })
    ).toEqual([
      { status: 201, outcome: 'success' },
      { status: 403, outcome: 'denied' },
      { status: 401, outcome: 'denied' },
      { status: 500, outcome: 'failure' },
      { status: 404, outcome: 'failure' },
    ]);
  });

  test('an insert naming no outcome, as the previous release writes, gets one', async () => {
    await client.query(
      "INSERT INTO audit_entries (action, status) VALUES ('secrets:UpdateSecret', 403)"
    );
    const [row] = await selectRows<{ outcome: string }>({
      client,
      sql: "SELECT outcome FROM audit_entries WHERE action = 'secrets:UpdateSecret'",
    });
    expect(row.outcome).toBe('denied');
  });

  test('an intent is stored with no status and its outcome kept', async () => {
    await client.query(
      "INSERT INTO audit_entries (action, outcome, intent_id, resource_type) VALUES ('POST /api/v1/secrets', 'pending', NULL, NULL)"
    );
    const [row] = await selectRows<{ status: number | null; outcome: string }>({
      client,
      sql: "SELECT status, outcome FROM audit_entries WHERE action = 'POST /api/v1/secrets'",
    });
    expect(row).toEqual({ status: null, outcome: 'pending' });
  });

  test('public_id holds a 36-character id', async () => {
    await client.query(
      "INSERT INTO audit_entries (public_id, action, status) VALUES ('0f8fad5b-d9cb-469f-a165-70867728950e', 'tools:CallTool', 200)"
    );
    const [row] = await selectRows<{ outcome: string }>({
      client,
      sql: "SELECT outcome FROM audit_entries WHERE public_id = '0f8fad5b-d9cb-469f-a165-70867728950e'",
    });
    expect(row.outcome).toBe('success');
  });

  test('it is reported applied', async () => {
    const report = await runnerFor({ client }).status();
    const entry = report.migrations.find((migration) => {
      return migration.name === NAME;
    });
    expect(entry?.applied).not.toBeNull();
  });
});
