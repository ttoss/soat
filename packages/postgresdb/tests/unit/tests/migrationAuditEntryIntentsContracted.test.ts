import type { Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_audit_entry_intents_contracted_${process.pid}`;
const EXPAND = '2026-12-07-audit-entry-intents';
const NAME = '2026-12-07-audit-entry-intents-contracted';
const TRIGGER = 'audit_entries_outcome_from_status';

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
      INSERT INTO audit_entries (action, status)
        VALUES ('secrets:CreateSecret', 201);
    `);
    await runnerFor({ client }).run({ names: [EXPAND] });
    // Rows that reached the table with no outcome, past the trigger.
    await client.query(`
      ALTER TABLE audit_entries DISABLE TRIGGER ${TRIGGER};
      INSERT INTO audit_entries (action, status) VALUES
        ('secrets:DeleteSecret', 403), ('tools:CallTool', 500);
      INSERT INTO audit_entries (action) VALUES ('POST /api/v1/secrets');
      ALTER TABLE audit_entries ENABLE TRIGGER ${TRIGGER};
    `);
    await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('fills every outcome left null from status', async () => {
    expect(
      await selectRows<{ action: string; outcome: string }>({
        client,
        sql: 'SELECT action, outcome FROM audit_entries ORDER BY id',
      })
    ).toEqual([
      { action: 'secrets:CreateSecret', outcome: 'success' },
      { action: 'secrets:DeleteSecret', outcome: 'denied' },
      { action: 'tools:CallTool', outcome: 'failure' },
      { action: 'POST /api/v1/secrets', outcome: 'pending' },
    ]);
  });

  test('drops the trigger and its function', async () => {
    expect(
      await selectRows({
        client,
        sql: `SELECT 1 FROM pg_trigger WHERE tgname = '${TRIGGER}'
              UNION ALL SELECT 1 FROM pg_proc WHERE proname = '${TRIGGER}'`,
      })
    ).toEqual([]);
  });

  test('refuses an insert naming no outcome', async () => {
    await expect(
      client.query(
        "INSERT INTO audit_entries (action, status) VALUES ('secrets:UpdateSecret', 200)"
      )
    ).rejects.toThrow(/outcome/);
  });

  test('both migrations are reported applied', async () => {
    const report = await runnerFor({ client }).status();
    for (const name of [EXPAND, NAME]) {
      const entry = report.migrations.find((migration) => {
        return migration.name === name;
      });
      expect(entry?.applied).not.toBeNull();
    }
  });
});
