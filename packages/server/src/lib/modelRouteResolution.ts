import type { LanguageModel } from 'ai';
import createDebug from 'debug';

import { db } from '../db';
import { DomainError } from '../errors';
import { resolveAiProviderSecret } from './aiProviders';
import { buildPricedModels } from './modelPricingGate';
import { createRoutedModel, type RoutedTarget } from './modelRouteExecutor';
import {
  mapModelRouteConfig,
  type ModelRouteConfig,
  type ModelRouteInstance,
} from './modelRouteMapper';
import {
  DEFAULT_TARGET_MAX_RETRIES,
  type ModelRouteTarget,
} from './modelRouteValidation';

const log = createDebug('naturali-engine:model-routes');

// ── Resolution ───────────────────────────────────────────────────────────

/**
 * Resolves a route's public id to the internal id, scoped to the project that
 * will reference it — a consumer can only route through its own project's
 * routes.
 */
export const resolveModelRouteDbId = async (args: {
  modelRouteId: string;
  projectId: number;
}): Promise<number> => {
  const route = await db.ModelRoute.findOne({
    where: { publicId: args.modelRouteId, projectId: args.projectId },
    attributes: ['id'],
  });
  if (!route) {
    throw new DomainError(
      'MODEL_ROUTE_NOT_FOUND',
      `Model route '${args.modelRouteId}' not found in this project.`
    );
  }
  return (route as unknown as { id: number }).id;
};

/**
 * Loads the runtime config for a route a consumer already holds a reference to.
 * No project filter: the reference itself was project-scoped when it was
 * written (`resolveModelRouteDbId`), so re-checking here would only add a way
 * for the two to disagree.
 */
export const loadModelRouteConfig = async (args: {
  modelRouteId: string;
}): Promise<ModelRouteConfig> => {
  const route = await db.ModelRoute.findOne({
    where: { publicId: args.modelRouteId },
  });
  // A consumer's FK is enforced by the database, so this only fires if the row
  // vanished between the agent load and here.
  /* istanbul ignore next */
  if (!route) {
    throw new DomainError(
      'MODEL_ROUTE_NOT_FOUND',
      `Model route '${args.modelRouteId}' not found.`
    );
  }
  return mapModelRouteConfig(route as ModelRouteInstance);
};

const asInnerModel = (
  model: LanguageModel,
  label: string
): RoutedTarget['model'] => {
  if (
    typeof model === 'object' &&
    model !== null &&
    model.specificationVersion === 'v4'
  ) {
    return model;
  }
  /* istanbul ignore next -- every provider builder returns a v4 model object;
     this guard only exists so the narrowing is real rather than asserted. */
  throw new DomainError(
    'AI_PROVIDER_ERROR',
    `Model route target ${label} produced an unsupported model interface.`
  );
};

const resolveRoutedTarget = async (args: {
  target: ModelRouteTarget;
  routeId: string;
  projectId: number;
}) => {
  const resolved = await resolveAiProviderSecret({
    aiProviderId: args.target.ai_provider_id,
    projectId: args.projectId,
    reach: 'shares',
  });
  if (!resolved) {
    throw new DomainError(
      'AI_PROVIDER_NOT_FOUND',
      `AI provider '${args.target.ai_provider_id}' referenced by model route '${args.routeId}' could not be resolved.`
    );
  }
  return resolved;
};

/**
 * Builds the composite `LanguageModel` for a route. Callers keep receiving a
 * plain `LanguageModel` and are otherwise untouched — the fallback happens
 * inside the model, per LLM call.
 */
export const buildRoutedModel = async (args: {
  route: ModelRouteConfig;
  /** The project consuming the route, which owns every target it may name. */
  projectId: number;
  /** The project the call's spend is metered against (`buildPricedModels`). */
  spendProjectId: number;
}): Promise<LanguageModel> => {
  const resolvedTargets = await Promise.all(
    args.route.targets.map((target) => {
      return resolveRoutedTarget({
        target,
        routeId: args.route.id,
        projectId: args.projectId,
      });
    })
  );
  const models = await buildPricedModels({
    spendProjectId: args.spendProjectId,
    bindings: args.route.targets.map((target, index) => {
      return { aiProvider: resolvedTargets[index], model: target.model };
    }),
  });
  const targets: RoutedTarget[] = args.route.targets.map((target, index) => {
    return {
      index,
      aiProviderId: target.ai_provider_id,
      aiProviderDbId: resolvedTargets[index].id,
      modelName: target.model,
      timeoutMs:
        target.timeout_seconds != null ? target.timeout_seconds * 1000 : null,
      maxRetries: target.max_retries ?? DEFAULT_TARGET_MAX_RETRIES,
      model: asInnerModel(models[index], `${index}`),
    };
  });

  log(
    'buildRoutedModel: route=%s targets=%d retryOn=%o',
    args.route.id,
    targets.length,
    args.route.retry_on
  );

  return createRoutedModel({
    routeId: args.route.id,
    projectId: args.projectId,
    retryOn: args.route.retry_on,
    failureThreshold: args.route.failure_threshold,
    cooldownSeconds: args.route.cooldown_seconds,
    targets,
  });
};
