import type { Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_platform_price_rows_${process.pid}`;
const NAME = '2026-12-06-platform-price-rows';

// The slug platform rows were filed under before the engine took its name.
const PREVIOUS_SLUG = 'soat';

const runnerFor = (args: { client: Sequelize }) => {
  return createMigrationRunner({
    migrations: MIGRATIONS,
    sequelize: args.client,
    log: () => {
      return undefined;
    },
  });
};

type Row = {
  public_id: string;
  provider: string;
  model: string;
  component: string;
  unit_price: string;
  project_id: number | null;
};

const rows = async (client: Sequelize) => {
  return selectRows<Row>({
    client,
    sql: `SELECT public_id, provider, model, component, unit_price::text AS unit_price, project_id
            FROM price_books ORDER BY provider, model, component`,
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
      CREATE TABLE price_books (
        id serial PRIMARY KEY,
        public_id varchar(255) NOT NULL UNIQUE,
        ai_provider_id integer,
        project_id integer,
        meter_type varchar(255) NOT NULL,
        provider varchar(255) NOT NULL,
        model varchar(255) NOT NULL,
        component varchar(255) NOT NULL,
        unit varchar(255) NOT NULL,
        unit_price decimal NOT NULL,
        resource varchar(128),
        quantity json,
        effective_from timestamptz NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await client.query(
      `INSERT INTO price_books (public_id, project_id, meter_type, provider, model,
          component, unit, unit_price, effective_from)
        VALUES
          ('price_A', NULL, 'compute_execution', $1, 'compute-second',
            'compute_second', 'second', 0.0001, '2026-01-01'),
          ('price_B', 7, 'storage', $1, 'gb-day', 'gb_day', 'gb_day', 0.02,
            '2026-01-01'),
          ('price_C', NULL, 'llm_tokens', 'openai', 'gpt-4o', 'output_tokens',
            'token', 0.00001, '2026-01-01')`,
      { bind: [PREVIOUS_SLUG] }
    );
    await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('files a copy of every platform row under the engine slug', async () => {
    const copies = (await rows(client)).filter((row) => {
      return row.provider === 'naturali-engine';
    });
    expect(
      copies.map(({ model, component, unit_price, project_id }) => {
        return { model, component, unit_price, project_id };
      })
    ).toEqual([
      {
        model: 'compute-second',
        component: 'compute_second',
        unit_price: '0.0001',
        project_id: null,
      },
      {
        model: 'gb-day',
        component: 'gb_day',
        unit_price: '0.02',
        project_id: 7,
      },
    ]);
    for (const copy of copies) {
      expect(copy.public_id).toMatch(/^price_[A-Za-z0-9]{16}$/);
    }
  });

  test('keeps the previous rows for the release still serving', async () => {
    expect(
      (await rows(client))
        .filter((row) => {
          return row.provider !== 'naturali-engine';
        })
        .map(({ public_id }) => {
          return public_id;
        })
    ).toEqual(['price_C', 'price_A', 'price_B']);
  });

  test('a second run is a no-op', async () => {
    await runnerFor({ client }).run({ names: [NAME] });
    expect(await rows(client)).toHaveLength(5);
  });
});
