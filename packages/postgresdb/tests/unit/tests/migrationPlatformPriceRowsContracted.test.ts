import type { Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_platform_price_rows_contracted_${process.pid}`;
const NAME = '2026-12-06-platform-price-rows-contracted';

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

type PriceRow = {
  public_id: string;
  provider: string;
  model: string;
  unit_price: string;
};

const priceRows = async (client: Sequelize) => {
  return selectRows<PriceRow>({
    client,
    sql: `SELECT public_id, provider, model, unit_price::text AS unit_price
            FROM price_books ORDER BY provider, model`,
  });
};

const eventProviders = async (client: Sequelize) => {
  return (
    await selectRows<{ id: number; provider: string }>({
      client,
      sql: 'SELECT id, provider FROM usage_events ORDER BY id',
    })
  ).map((row) => {
    return row.provider;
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
      );
      CREATE TABLE usage_events (
        id serial PRIMARY KEY,
        provider varchar(255) NOT NULL,
        model varchar(255) NOT NULL
      );
    `);
    // price_A has its copy from the expand; price_B was written under the
    // previous slug after the expand ran, so it has none yet.
    await client.query(
      `INSERT INTO price_books (public_id, project_id, meter_type, provider, model,
          component, unit, unit_price, effective_from)
        VALUES
          ('price_A', NULL, 'compute_execution', $1, 'compute-second',
            'compute_second', 'second', 0.0001, '2026-01-01'),
          ('price_A_copy', NULL, 'compute_execution', 'naturali-engine',
            'compute-second', 'compute_second', 'second', 0.0001, '2026-01-01'),
          ('price_B', 7, 'storage', $1, 'gb-day', 'gb_day', 'gb_day', 0.02,
            '2026-01-01'),
          ('price_C', NULL, 'llm_tokens', 'openai', 'gpt-4o', 'output_tokens',
            'token', 0.00001, '2026-01-01')`,
      { bind: [PREVIOUS_SLUG] }
    );
    await client.query(
      `INSERT INTO usage_events (provider, model)
        VALUES ($1, 'compute-second'), ('naturali-engine', 'gb-day'),
          ('openai', 'gpt-4o')`,
      { bind: [PREVIOUS_SLUG] }
    );
    await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('leaves no price row under the previous slug', async () => {
    expect(
      (await priceRows(client)).filter((row) => {
        return row.provider === PREVIOUS_SLUG;
      })
    ).toEqual([]);
  });

  test('keeps every platform price under the engine slug, including one written after the expand', async () => {
    const platform = (await priceRows(client)).filter((row) => {
      return row.provider === 'naturali-engine';
    });
    expect(
      platform.map(({ model, unit_price }) => {
        return { model, unit_price };
      })
    ).toEqual([
      { model: 'compute-second', unit_price: '0.0001' },
      { model: 'gb-day', unit_price: '0.02' },
    ]);
    expect(platform[0].public_id).toBe('price_A_copy');
    expect(platform[1].public_id).toMatch(/^price_[A-Za-z0-9]{16}$/);
  });

  test('leaves other vendors untouched', async () => {
    expect(
      (await priceRows(client)).find((row) => {
        return row.provider === 'openai';
      })?.public_id
    ).toBe('price_C');
  });

  test('files every usage event under the engine slug', async () => {
    expect(await eventProviders(client)).toEqual([
      'naturali-engine',
      'naturali-engine',
      'openai',
    ]);
  });

  test('a second run is a no-op', async () => {
    await runnerFor({ client }).run({ names: [NAME] });
    expect(await priceRows(client)).toHaveLength(3);
  });
});
