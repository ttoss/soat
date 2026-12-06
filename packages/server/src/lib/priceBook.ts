import { Op } from '@ttoss/postgresdb';
import createDebug from 'debug';

import { db } from '../db';
import { DomainError, notFound } from '../errors';
import type { ResourceIncludes } from './modelIncludes';
import { createEffectiveFromResolver } from './priceBookEffectiveFrom';
import { type PriceRowKey, resolvePriceRowKey } from './priceBookResource';
import { DEFAULT_METER_TYPE, validatePriceInput } from './priceCompute';
import { priceSrn } from './srnNames';

export { DEFAULT_METER_TYPE } from './priceCompute';

const log = createDebug('naturali-engine:priceBook');

export type PersistedPrice = {
  id: string;
  srn: string;
  ai_provider_id: string | null;
  project_id: string | null;
  meter_type: string;
  provider: string;
  model: string;
  component: string;
  unit: string;
  unit_price: number;
  resource: string | null;
  quantity: unknown;
  effective_from: Date;
  created_at: Date;
};

/** What `mapPrice` reads a price's name from: its provider and that provider's project, else its project. */
export const priceIncludes = (): ResourceIncludes => {
  return [
    {
      model: db.AiProvider,
      as: 'aiProvider',
      include: [{ model: db.Project, as: 'project' }],
    },
    { model: db.Project, as: 'project' },
  ];
};

type PriceRow = InstanceType<(typeof db)['PriceBook']> & {
  aiProvider?:
    | (InstanceType<(typeof db)['AiProvider']> & {
        project?: InstanceType<(typeof db)['Project']>;
      })
    | null;
  project?: InstanceType<(typeof db)['Project']> | null;
};

export const mapPrice = (price: PriceRow): PersistedPrice => {
  return {
    id: price.publicId,
    srn: priceSrn({
      id: price.publicId,
      projectId: price.project?.publicId,
      aiProvider: price.aiProvider && {
        id: price.aiProvider.publicId,
        projectId: price.aiProvider.project?.publicId,
      },
    }),
    ai_provider_id: price.aiProvider?.publicId ?? null,
    project_id: price.project?.publicId ?? null,
    meter_type: price.meterType,
    provider: price.provider,
    model: price.model,
    component: price.component,
    unit: price.unit,
    unit_price: Number(price.unitPrice),
    resource: price.resource ?? null,
    quantity: price.quantity ?? null,
    effective_from: price.effectiveFrom,
    created_at: price.createdAt,
  };
};

/**
 * Returns the price row for one `(provider, model, component)`, resolving
 * most-specific first: a per-provider override (`aiProviderId` set) → a project
 * + provider-slug price (`projectId` set, `aiProviderId` null; the provider's
 * project when there is one, else `projectId`) → the global
 * default (both null). Within each scope the latest row with
 * `effectiveFrom <= at` applies. Null when no row covers it (the caller records
 * the component with `cost_usd = null`).
 */
export const getEffectivePrice = async (args: {
  provider: string;
  model: string;
  component: string;
  aiProviderId: number | null;
  projectId: number;
  at: Date;
}): Promise<InstanceType<(typeof db)['PriceBook']> | null> => {
  const base = {
    provider: args.provider,
    model: args.model,
    component: args.component,
    effectiveFrom: { [Op.lte]: args.at },
  };

  // Tier 1 — a specific AI provider instance.
  if (args.aiProviderId !== null) {
    const override = await db.PriceBook.findOne({
      where: { ...base, aiProviderId: args.aiProviderId },
      order: [['effectiveFrom', 'DESC']],
    });
    if (override) return override;
  }

  // Tier 2 — the rate for this provider slug in the book of the provider's own
  // project, which for a provider another project shares is the publisher's.
  const bookProjectId =
    args.aiProviderId === null
      ? args.projectId
      : ((
          await db.AiProvider.findByPk(args.aiProviderId, {
            attributes: ['projectId'],
          })
        )?.projectId ?? args.projectId);
  const projectPrice = await db.PriceBook.findOne({
    where: { ...base, aiProviderId: null, projectId: bookProjectId },
    order: [['effectiveFrom', 'DESC']],
  });
  if (projectPrice) return projectPrice;

  // Tier 3 — the global default.
  return db.PriceBook.findOne({
    where: { ...base, aiProviderId: null, projectId: null },
    order: [['effectiveFrom', 'DESC']],
  });
};

// Lists the global default prices only. Per-provider overrides and project +
// provider-slug prices are read through their own project-scoped endpoints, so
// one project never sees another's rates.
export const listPrices = async (): Promise<{ prices: PersistedPrice[] }> => {
  const rows = await db.PriceBook.findAll({
    where: { aiProviderId: null, projectId: null },
    order: [
      ['provider', 'ASC'],
      ['model', 'ASC'],
      ['component', 'ASC'],
      ['effectiveFrom', 'DESC'],
    ],
  });
  return { prices: rows.map(mapPrice) };
};

type PriceInput = {
  aiProviderId?: string | null;
  meterType?: string;
  provider?: string;
  model?: string;
  resource?: string;
  quantity?: unknown;
  component: string;
  unit: string;
  unitPrice: number;
  effectiveFrom: string;
};

// Resolves an optional AI provider public ID to its internal id and the project
// it belongs to. Null (a global default row) passes through; an unknown
// provider is a bad request.
const resolveAiProvider = async (
  publicId: string | null | undefined
): Promise<{ id: number | null; projectId: number | null }> => {
  if (!publicId) return { id: null, projectId: null };
  const provider = await db.AiProvider.findOne({ where: { publicId } });
  if (!provider) {
    throw new DomainError(
      'AI_PROVIDER_NOT_FOUND',
      `AI provider '${publicId}' not found.`
    );
  }
  return { id: provider.id as number, projectId: provider.projectId };
};

// Throws VALIDATION_FAILED when required price fields are missing/invalid.
const assertPriceInput = (args: {
  component: string;
  unit: string;
  unitPrice: number;
}): void => {
  const error = validatePriceInput(args);
  if (error) throw new DomainError('VALIDATION_FAILED', error);
};

// Shared by every write path. Takes an already-resolved `effectiveFrom` so each
// caller enforces its own timestamp policy.
export const persistPriceRow = async (args: {
  aiProviderId: number | null;
  projectId: number | null;
  meterType?: string;
  provider: string;
  model: string;
  component: string;
  unit: string;
  unitPrice: number;
  effectiveFrom: Date;
  resource?: string | null;
  quantity?: unknown;
}): Promise<number> => {
  assertPriceInput(args);

  const values = {
    aiProviderId: args.aiProviderId,
    projectId: args.projectId,
    meterType: args.meterType ?? DEFAULT_METER_TYPE,
    provider: args.provider,
    model: args.model,
    component: args.component,
    unit: args.unit,
    unitPrice: String(args.unitPrice),
    effectiveFrom: args.effectiveFrom,
    resource: args.resource ?? null,
    quantity: args.quantity ?? null,
  };

  const [row, created] = await db.PriceBook.findOrCreate({
    where: {
      aiProviderId: args.aiProviderId,
      projectId: args.projectId,
      provider: values.provider,
      model: values.model,
      component: values.component,
      effectiveFrom: values.effectiveFrom,
    },
    defaults: values,
  });

  if (!created) {
    await row.update({
      meterType: values.meterType,
      unit: values.unit,
      unitPrice: values.unitPrice,
      quantity: values.quantity,
    });
  }

  return row.id as number;
};

const loadPrices = async (ids: number[]): Promise<PersistedPrice[]> => {
  const rows = await db.PriceBook.findAll({
    where: { id: ids },
    include: priceIncludes(),
  });
  return rows.map(mapPrice);
};

export const upsertPrices = async (args: {
  prices: PriceInput[];
}): Promise<{ prices: PersistedPrice[] }> => {
  const resolveEffectiveFrom = createEffectiveFromResolver({
    aiProviderId: null,
    projectId: null,
    now: new Date(),
  });
  const ids: number[] = [];
  for (const price of args.prices) {
    const provider = await resolveAiProvider(price.aiProviderId);
    const key = await resolvePriceRowKey({
      ...price,
      ownerProjectPublicId: null,
      skuMeterTypes: null,
    });
    ids.push(
      await persistPriceRow({
        ...price,
        ...key,
        aiProviderId: provider.id,
        projectId: null,
        effectiveFrom: await resolveEffectiveFrom({
          ...price,
          ...key,
          aiProviderId: provider.id,
          providerProjectId: provider.projectId,
        }),
      })
    );
  }
  return { prices: await loadPrices(ids) };
};

export type ProviderPriceInput = {
  meterType?: string;
  model: string;
  component: string;
  unit: string;
  unitPrice: number;
  effectiveFrom: string;
};

// Resolves an AI provider public ID to its internal id and provider slug, or
// throws when it does not exist.
const getProviderForPricing = async (
  aiProviderId: string
): Promise<{ id: number; provider: string; projectId: number }> => {
  const provider = await db.AiProvider.findOne({
    where: { publicId: aiProviderId },
  });
  if (!provider) {
    throw new DomainError(
      'AI_PROVIDER_NOT_FOUND',
      `AI provider '${aiProviderId}' not found.`
    );
  }
  return {
    id: provider.id as number,
    provider: provider.provider,
    projectId: provider.projectId,
  };
};

/**
 * Lists the per-provider price overrides for one AI provider instance. Unlike
 * the global price book (`listPrices`), overrides ARE returned here — the caller
 * is scoped to the provider's own project, so there is no cross-tenant leak.
 */
export const listProviderPrices = async (args: {
  aiProviderId: string;
}): Promise<{ prices: PersistedPrice[] }> => {
  log('listProviderPrices: aiProviderId=%s', args.aiProviderId);
  const { id } = await getProviderForPricing(args.aiProviderId);
  const rows = await db.PriceBook.findAll({
    where: { aiProviderId: id },
    include: priceIncludes(),
    order: [
      ['model', 'ASC'],
      ['component', 'ASC'],
      ['effectiveFrom', 'DESC'],
    ],
  });
  return { prices: rows.map(mapPrice) };
};

/**
 * Upserts per-provider price overrides for one AI provider instance. The
 * override's `provider` slug is taken from the AI provider itself — an override
 * only wins at cost time when its slug equals the provider's — so callers supply
 * just the model, component, unit, price, and `effectiveFrom`, which must be in
 * the future unless the `(model, component)` has no price row yet.
 */
export const upsertProviderPrices = async (args: {
  aiProviderId: string;
  prices: ProviderPriceInput[];
}): Promise<{ prices: PersistedPrice[] }> => {
  log(
    'upsertProviderPrices: aiProviderId=%s count=%d',
    args.aiProviderId,
    args.prices.length
  );
  const { id, provider, projectId } = await getProviderForPricing(
    args.aiProviderId
  );
  const resolveEffectiveFrom = createEffectiveFromResolver({
    aiProviderId: id,
    projectId: null,
    providerProjectId: projectId,
    now: new Date(),
  });
  const ids: number[] = [];
  for (const price of args.prices) {
    ids.push(
      await persistPriceRow({
        aiProviderId: id,
        projectId: null,
        meterType: price.meterType,
        provider,
        model: price.model,
        component: price.component,
        unit: price.unit,
        unitPrice: price.unitPrice,
        effectiveFrom: await resolveEffectiveFrom({ ...price, provider }),
      })
    );
  }
  return { prices: await loadPrices(ids) };
};

// Resolves a project public ID to its internal id, or throws when missing.
const getProjectForPricing = async (projectId: string): Promise<number> => {
  const project = await db.Project.findOne({ where: { publicId: projectId } });
  if (!project) {
    throw notFound({ noun: 'Project', id: projectId });
  }
  return project.id as number;
};

export type ProjectPriceInput = {
  meterType?: string;
  provider?: string;
  model?: string;
  resource?: string;
  quantity?: unknown;
  component: string;
  unit: string;
  unitPrice: number;
  effectiveFrom: string;
};

/**
 * Lists the project + provider-slug price rows for one project — the middle
 * pricing tier that covers every one of the project's instances of a given
 * provider slug. Scoped to the project, so no cross-tenant leak.
 */
export const listProjectPrices = async (args: {
  projectId: string;
}): Promise<{ prices: PersistedPrice[] }> => {
  log('listProjectPrices: projectId=%s', args.projectId);
  const id = await getProjectForPricing(args.projectId);
  const rows = await db.PriceBook.findAll({
    where: { projectId: id, aiProviderId: null },
    include: priceIncludes(),
    order: [
      ['provider', 'ASC'],
      ['model', 'ASC'],
      ['component', 'ASC'],
      ['effectiveFrom', 'DESC'],
    ],
  });
  return { prices: rows.map(mapPrice) };
};

/**
 * Upserts project + provider-slug price rows, keyed on
 * `(project, provider, model, component, effectiveFrom)`. Unlike the
 * per-provider path the caller supplies `provider` explicitly — the price
 * covers all of the project's instances of that slug. `effectiveFrom` must be in
 * the future unless the `(provider, model, component)` has no price row yet.
 */
export const upsertProjectPrices = async (args: {
  projectId: string;
  prices: ProjectPriceInput[];
}): Promise<{ prices: PersistedPrice[] }> => {
  log(
    'upsertProjectPrices: projectId=%s count=%d',
    args.projectId,
    args.prices.length
  );
  const id = await getProjectForPricing(args.projectId);
  const resolveEffectiveFrom = createEffectiveFromResolver({
    aiProviderId: null,
    projectId: id,
    now: new Date(),
  });
  const ids: number[] = [];
  for (const price of args.prices) {
    const key: PriceRowKey = await resolvePriceRowKey({
      ...price,
      ownerProjectPublicId: args.projectId,
      skuMeterTypes: [DEFAULT_METER_TYPE],
    });
    ids.push(
      await persistPriceRow({
        ...price,
        ...key,
        aiProviderId: null,
        projectId: id,
        effectiveFrom: await resolveEffectiveFrom({ ...price, ...key }),
      })
    );
  }
  return { prices: await loadPrices(ids) };
};
