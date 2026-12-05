import { matchGlob, pathSegmentError } from '@ttoss/iam';

import type { ConditionOperator, Effect } from './iam';
import {
  ACTOR_ID_VARIABLE,
  isActionConditionKey,
  REQUEST_TAG_KEY_PREFIX,
  RESOURCE_TAG_KEY_PREFIX,
  RESOURCE_TYPE_KEY,
} from './iamConditionKeys';
import {
  conditionKeysOf,
  listAllActions,
  listModuleNames,
} from './permissionCatalog';
import { validateDenialField } from './policyDenial';
import { unknownPolicyVariables } from './policyVariables';
import { SRN_NAMES, srnPatternError, srnPatternTypes } from './srn';
import { findSrnType } from './srnRegistry';

const VALID_EFFECTS: Effect[] = ['Allow', 'Deny'];
const VALID_OPERATORS: ConditionOperator[] = [
  'StringEquals',
  'StringNotEquals',
  'StringLike',
];

/**
 * The context keys the platform supplies to `evaluateCondition`; with the
 * action keys the catalog declares, the only keys a condition may name.
 *
 * `iam:ResourceTag/<tag>` and `iam:RequestTag/<tag>` carry an arbitrary tag
 * name after the slash — tag keys are opaque
 * (`.claude/rules/case-convention.md`), so only the prefix is checked and the
 * name must be non-empty.
 */
const CONDITION_KEYS = new Set([RESOURCE_TYPE_KEY]);

const TAG_KEY_PREFIXES = [RESOURCE_TAG_KEY_PREFIX, REQUEST_TAG_KEY_PREFIX];

/** Every action key an action in the catalog declares; none without a catalog. */
const declaredActionKeys = (): string[] => {
  const keys = new Set<string>();
  for (const action of listAllActions()) {
    for (const key of conditionKeysOf(action)) keys.add(key);
  }
  return [...keys].sort();
};

const isValidConditionKey = (key: string): boolean => {
  if (CONDITION_KEYS.has(key)) return true;
  if (isActionConditionKey(key)) return declaredActionKeys().includes(key);
  return TAG_KEY_PREFIXES.some((prefix) => {
    return key.startsWith(prefix) && key.length > prefix.length;
  });
};

const isValidAction = (action: string): boolean => {
  if (action === '*') return true;
  if (/^[a-zA-Z0-9_-]+:\*$/.test(action)) return true;
  if (/^[a-zA-Z0-9_-]+:[a-zA-Z0-9_-]+$/.test(action)) return true;
  return false;
};

const validateEffectField = (
  effect: unknown,
  prefix: string,
  errors: string[]
): void => {
  if (!VALID_EFFECTS.includes(effect as Effect)) {
    errors.push(`${prefix}.effect: must be one of ${VALID_EFFECTS.join(', ')}`);
  }
};

const validateActionField = (
  action: unknown,
  prefix: string,
  errors: string[]
): void => {
  if (!Array.isArray(action) || action.length === 0) {
    errors.push(`${prefix}.action: must be a non-empty array`);
  } else {
    for (const act of action) {
      if (typeof act !== 'string' || !isValidAction(act)) {
        errors.push(
          `${prefix}.action: "${act}" is invalid — must be *, module:*, or module:Operation`
        );
      }
    }
  }
};

const resourcePatternErrors = (args: {
  res: unknown;
  prefix: string;
  form: string;
}): string[] => {
  const { res, prefix } = args;
  if (typeof res !== 'string' || srnPatternError(res) !== null) {
    return [`${prefix}.resource: "${res}" is invalid — must be ${args.form}`];
  }
  const pathError = pathSegmentError({ names: SRN_NAMES, pattern: res });
  if (pathError !== null) return [`${prefix}.resource: "${res}": ${pathError}`];
  // An unknown type matches nothing, so a typo would silently void a Deny.
  return srnPatternTypes(res)
    .filter((type) => {
      return !findSrnType(type);
    })
    .map((type) => {
      return `${prefix}.resource: "${res}" names type '${type}', which no registration declares`;
    });
};

const validateResourceField = (args: {
  resource: unknown;
  effect: unknown;
  allowResourceForm: string | undefined;
  prefix: string;
  errors: string[];
}): void => {
  const { resource, prefix, errors } = args;
  const form =
    args.effect === 'Allow' && args.allowResourceForm !== undefined
      ? args.allowResourceForm
      : '* or srn:<type>/<id>[/<type>/<id>...]';
  if (resource === undefined) {
    return;
  }

  if (!Array.isArray(resource) || resource.length === 0) {
    errors.push(`${prefix}.resource: must be a non-empty array when present`);
  } else {
    for (const res of resource) {
      errors.push(...resourcePatternErrors({ res, prefix, form }));
    }
  }
};

const validateConditionBlock = (args: {
  block: Record<string, unknown>;
  op: string;
  prefix: string;
  errors: string[];
}): void => {
  if (
    !args.block ||
    typeof args.block !== 'object' ||
    Array.isArray(args.block)
  ) {
    args.errors.push(`${args.prefix}.condition.${args.op}: must be an object`);
    return;
  }

  // A key the platform never supplies is absent from the evaluation context,
  // so the statement carrying it can never match: an `Allow` silently stops
  // granting and a `Deny` silently stops denying. The second is a fail-open
  // from a typo, so the key set is checked here rather than the `iam:` prefix
  // alone — the rule `isValidAction` already applies to action strings.
  for (const key of Object.keys(args.block)) {
    if (!isValidConditionKey(key)) {
      args.errors.push(
        `${args.prefix}.condition.${args.op}: key "${key}" is not a condition key — must be ${[
          ...CONDITION_KEYS,
          ...declaredActionKeys(),
          ...TAG_KEY_PREFIXES.map((prefix) => {
            return `${prefix}<tag>`;
          }),
        ].join(', ')}`
      );
    }
    const value = args.block[key];
    if (typeof value !== 'string') continue;
    for (const variable of unknownPolicyVariables(value)) {
      args.errors.push(
        `${args.prefix}.condition.${args.op}: "${variable}" is not a policy variable — must be \${${ACTOR_ID_VARIABLE}}`
      );
    }
  }
};

const validateConditionField = (
  condition: unknown,
  prefix: string,
  errors: string[]
): void => {
  if (condition === undefined) {
    return;
  }

  if (!condition || typeof condition !== 'object' || Array.isArray(condition)) {
    errors.push(`${prefix}.condition: must be an object`);
    return;
  }

  const cond = condition as Record<string, unknown>;
  for (const op of Object.keys(cond)) {
    if (!VALID_OPERATORS.includes(op as ConditionOperator)) {
      errors.push(
        `${prefix}.condition: "${op}" is not a valid operator — must be one of ${VALID_OPERATORS.join(', ')}`
      );
    } else {
      const block = cond[op] as Record<string, unknown>;
      validateConditionBlock({ block, op, prefix, errors });
    }
  }
};

/**
 * The catalog actions `pattern` reaches; `null` when its module is not a
 * catalog one, so what it reaches is not known here.
 */
const reachedCatalogActions = (pattern: string): string[] | null => {
  const module = /^([a-zA-Z0-9_-]+):/.exec(pattern)?.[1];
  if (module === undefined || !listModuleNames().has(module)) return null;
  return [...listAllActions()].filter((action) => {
    return matchGlob({ pattern, value: action });
  });
};

/**
 * An action key names a value only the actions declaring it supply, so a
 * statement naming one must reach no other action: there it would never
 * grant, or deny everything.
 */
const validateActionKeyCoverage = (args: {
  stmt: Record<string, unknown>;
  prefix: string;
  errors: string[];
}): void => {
  const { condition, action } = args.stmt;
  if (!condition || typeof condition !== 'object' || !Array.isArray(action)) {
    return;
  }
  const keys = new Set(
    Object.values(condition as Record<string, unknown>).flatMap((block) => {
      return block && typeof block === 'object' ? Object.keys(block) : [];
    })
  );
  for (const key of [...keys].filter(isActionConditionKey)) {
    for (const pattern of action) {
      if (typeof pattern !== 'string') continue;
      const reached = reachedCatalogActions(pattern);
      const supplies =
        reached !== null &&
        reached.length > 0 &&
        reached.every((reachedAction) => {
          return conditionKeysOf(reachedAction).has(key);
        });
      if (supplies) continue;
      args.errors.push(
        `${args.prefix}.condition: key "${key}" is supplied only by the actions declaring it, and action "${pattern}" reaches one that does not — name each action that declares it`
      );
    }
  }
};

const validateStatement = (args: {
  stmt: unknown;
  index: number;
  allowResourceForm: string | undefined;
  errors: string[];
}): void => {
  const { stmt, index, errors } = args;
  const prefix = `statement[${index}]`;

  if (!stmt || typeof stmt !== 'object' || Array.isArray(stmt)) {
    errors.push(`${prefix}: must be an object`);
    return;
  }

  const stmtObj = stmt as Record<string, unknown>;

  validateEffectField(stmtObj.effect, prefix, errors);
  validateActionField(stmtObj.action, prefix, errors);
  validateResourceField({
    resource: stmtObj.resource,
    effect: stmtObj.effect,
    allowResourceForm: args.allowResourceForm,
    prefix,
    errors,
  });
  validateConditionField(stmtObj.condition, prefix, errors);
  validateActionKeyCoverage({ stmt: stmtObj, prefix, errors });
  validateDenialField({
    denial: stmtObj.denial,
    effect: stmtObj.effect,
    prefix,
    errors,
  });
};

/**
 * `allowResourceForm` is what a refused `Allow` resource is told to be, for a
 * policy whose `Allow` accepts less than `*` (a project policy).
 */
export const validatePolicyDocument = (
  doc: unknown,
  options: { allowResourceForm?: string } = {}
): { valid: boolean; errors: string[] } => {
  const errors: string[] = [];

  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    errors.push('Policy document must be an object');
    return { valid: false, errors };
  }

  const d = doc as Record<string, unknown>;

  if (!Array.isArray(d.statement)) {
    errors.push('Policy document must have a "statement" array');
    return { valid: false, errors };
  }

  for (let i = 0; i < d.statement.length; i++) {
    validateStatement({
      stmt: d.statement[i],
      index: i,
      allowResourceForm: options.allowResourceForm,
      errors,
    });
  }

  return { valid: errors.length === 0, errors };
};
