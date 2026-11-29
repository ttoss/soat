import {
  MODEL_ROUTE_ERROR_CLASSES,
  type ModelRouteErrorClass,
} from './modelRouteErrors';
import { isPlainObject } from './plainObject';

/**
 * A route target, stored and exposed in the wire (snake_case) shape.
 * `timeout_seconds` omitted means no per-target deadline; `max_retries`
 * omitted means the target is tried once and then failover moves on.
 */
export type ModelRouteTarget = {
  ai_provider_id: string;
  model: string;
  timeout_seconds?: number;
  max_retries?: number;
};

/**
 * A refused target list, `path` relative to the route's fields: `targets` for
 * the list as a whole, `targets.<index>` or `targets.<index>.<field>` for one
 * target.
 */
export type ModelRouteTargetsError = {
  path: string;
  message: string;
};

export const DEFAULT_TARGET_MAX_RETRIES = 0;
export const DEFAULT_FAILURE_THRESHOLD = 3;
export const DEFAULT_COOLDOWN_SECONDS = 60;

/**
 * Total attempts a single route may issue across all its targets. Enforced at
 * create/update time rather than clamped at runtime: a runtime clamp silently
 * truncates configured behavior, while a rejection is deterministic and the
 * operator sees it immediately.
 */
export const MAX_MODEL_ROUTE_ATTEMPTS = 10;

const isPositiveInteger = (value: unknown): value is number => {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
};

const isNonNegativeInteger = (value: unknown): value is number => {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
};

/** Attempts a target may issue: the first call plus its retries. */
export const targetAttempts = (target: ModelRouteTarget): number => {
  return 1 + (target.max_retries ?? DEFAULT_TARGET_MAX_RETRIES);
};

export const modelRouteTotalAttempts = (
  targets: readonly ModelRouteTarget[]
): number => {
  return targets.reduce((total, target) => {
    return total + targetAttempts(target);
  }, 0);
};

const targetFieldProblem = (
  entry: Record<string, unknown>
): { field: string; problem: string } | null => {
  if (typeof entry.ai_provider_id !== 'string' || entry.ai_provider_id === '') {
    return {
      field: 'ai_provider_id',
      problem: 'is required and must be a string',
    };
  }
  if (typeof entry.model !== 'string' || entry.model === '') {
    return { field: 'model', problem: 'is required and must be a string' };
  }
  if (
    entry.timeout_seconds !== undefined &&
    !isPositiveInteger(entry.timeout_seconds)
  ) {
    return { field: 'timeout_seconds', problem: 'must be a positive integer' };
  }
  if (
    entry.max_retries !== undefined &&
    !isNonNegativeInteger(entry.max_retries)
  ) {
    return {
      field: 'max_retries',
      problem: 'must be an integer greater than or equal to 0',
    };
  }

  return null;
};

const validateTargetEntry = (args: {
  entry: unknown;
  index: number;
}): ModelRouteTargetsError | null => {
  const { entry, index } = args;
  const at = `targets[${index}]`;

  if (!isPlainObject(entry)) {
    return { path: `targets.${index}`, message: `${at} must be an object.` };
  }

  const found = targetFieldProblem(entry);
  if (!found) return null;
  return {
    path: `targets.${index}.${found.field}`,
    message: `${at}.${found.field} ${found.problem}.`,
  };
};

/**
 * Validates the ordered target list: at least one entry, valid field values
 * and a bounded total attempt count. Returns the first problem or `null`.
 * Which fields a target may carry is the `ModelRouteTarget` schema's to say,
 * for the route and the template alike. Pure — shared by the REST handlers and
 * the formation module.
 */
export const validateModelRouteTargets = (
  targets: unknown
): ModelRouteTargetsError | null => {
  if (!Array.isArray(targets) || targets.length === 0) {
    return { path: 'targets', message: 'targets must be a non-empty array.' };
  }

  for (const [index, entry] of targets.entries()) {
    const error = validateTargetEntry({ entry, index });
    if (error) return error;
  }

  const total = modelRouteTotalAttempts(targets as ModelRouteTarget[]);
  if (total > MAX_MODEL_ROUTE_ATTEMPTS) {
    return {
      path: 'targets',
      message: `targets would allow ${total} total attempts (sum of 1 + max_retries per target); the maximum is ${MAX_MODEL_ROUTE_ATTEMPTS}.`,
    };
  }

  return null;
};

export const validateModelRouteRetryOn = (retryOn: unknown): string | null => {
  if (!Array.isArray(retryOn) || retryOn.length === 0) {
    return `retry_on must be a non-empty array containing any of ${MODEL_ROUTE_ERROR_CLASSES.join(' / ')}.`;
  }
  for (const entry of retryOn) {
    if (!MODEL_ROUTE_ERROR_CLASSES.includes(entry as ModelRouteErrorClass)) {
      return `retry_on contains unknown class '${String(entry)}'; allowed: ${MODEL_ROUTE_ERROR_CLASSES.join(' / ')}.`;
    }
  }
  return null;
};

export const validateModelRouteBreakerConfig = (args: {
  failureThreshold: unknown;
  cooldownSeconds: unknown;
}): string | null => {
  if (!isPositiveInteger(args.failureThreshold)) {
    return 'failure_threshold must be a positive integer.';
  }
  if (!isPositiveInteger(args.cooldownSeconds)) {
    return 'cooldown_seconds must be a positive integer.';
  }
  return null;
};

/** Whether a binding field names something — `null`/`''` both mean "unset". */
export const hasModelBinding = (value: unknown): boolean => {
  return value != null && value !== '';
};

/**
 * A consumer resolves its completion model through **at most one** of a pinned
 * provider (`ai_provider_id`, optionally with `model`) or a `model_route_id`;
 * naming neither inherits the project's `default_model_route_id`, whose
 * existence is a database fact checked by `assertModelBindingResolvable` so
 * this stays pure.
 *
 * Enforcing exclusivity rather than letting a route override a pin keeps
 * `ai_provider_id` from lingering as dead config with the precedence rule in
 * prose. `model` may not accompany a route, since each target names its own.
 * Callers pass the effective post-write state; returns a message or `null`.
 */
export const validateModelRouteExclusivity = (args: {
  modelRouteId: unknown;
  aiProviderId: unknown;
  model: unknown;
}): string | null => {
  const hasRoute = hasModelBinding(args.modelRouteId);
  const hasProvider = hasModelBinding(args.aiProviderId);

  if (hasRoute && hasProvider) {
    return 'model_route_id and ai_provider_id are mutually exclusive; set ai_provider_id to null in the same request to switch to a model route.';
  }
  if (hasRoute && hasModelBinding(args.model)) {
    return 'model cannot be combined with model_route_id; each route target names its own model.';
  }
  if (!hasProvider && hasModelBinding(args.model)) {
    return 'model requires an ai_provider_id; without one the model comes from the inherited project default route, whose targets name their own models.';
  }

  return null;
};
