import { matchGlob } from './globUnits';
import { isActionConditionKey } from './iamConditionKeys';
import {
  findOrganizationActionResourceTypes,
  isRegisteredIamAction,
  isRegisteredIamModule,
} from './iamRegistrations';
import { listAllActions, listModuleNames } from './permissionCatalog';
import { collectUndeclaredDenialCodeErrors } from './policyDenial';
import { hasUnboundPolicyVariable } from './policyVariables';

export type Effect = 'Allow' | 'Deny';

export type ConditionOperator =
  'StringEquals' | 'StringNotEquals' | 'StringLike';

export type Condition = {
  [operator in ConditionOperator]?: Record<string, string>;
};

/**
 * What a `Deny` statement answers when it decides a request: a deployment's
 * declared `code`, its `message`, and `meta` beside the denial's own.
 */
export type PolicyDenial = {
  code: string;
  message: string;
  meta?: Record<string, unknown>;
};

export type Statement = {
  effect: Effect;
  action: string[];
  resource?: string[];
  condition?: Condition;
  denial?: PolicyDenial;
};

/** A check's answer: the `denial` of the `Deny` statement that decided it. */
export type PolicyDecision = { allowed: boolean; denial: PolicyDenial | null };

export type PolicyDocument = {
  statement: Statement[];
};

/**
 * Who a policy belongs to, which bounds where its `Allow`s act: a stored
 * policy's project, group or the top level; a credential's own document its
 * pinned scope.
 */
export type PolicyOwner =
  | { kind: 'top' }
  | { kind: 'project'; id: string }
  | { kind: 'organization'; id: string };

export type OwnedPolicy = { owner: PolicyOwner; document: PolicyDocument };

/**
 * A caller's effective policies as sets that must each allow: a credential's
 * boundary (its key policies, an OAuth consent) is a set beside its owner's.
 */
export type PolicySets = OwnedPolicy[][];

/** Policy sets as a token or a stored authority carries them: owned by its pinned scope. */
export type PolicyDocumentSets = PolicyDocument[][];

/** The owner a credential's own documents take: its pinned project, else the top level. */
export const pinnedOwner = (pinned: string | null): PolicyOwner => {
  return pinned === null ? { kind: 'top' } : { kind: 'project', id: pinned };
};

/** Each document of `documents`, owned by `owner`. */
export const ownedBy = (args: {
  owner: PolicyOwner;
  documents: readonly PolicyDocument[];
}): OwnedPolicy[] => {
  return args.documents.map((document) => {
    return { owner: args.owner, document };
  });
};

/**
 * True when `action` names a real, enforceable permission: the `*` super
 * wildcard, a `module:*` wildcard for a module that exists, or an exact
 * `module:Operation` present in the permission catalog (`src/permissions/*`),
 * or an organization action, built-in or one the deployment registered
 * (`iamRegistrations.ts`).
 *
 * Degrades safely: if the catalog could not be loaded (empty — e.g. a bundle
 * where the permission files are not shipped), every action is treated as known
 * so we never reject a legitimate policy. This only relaxes the authoring-time
 * typo check; runtime enforcement is unaffected.
 */
const isKnownAction = (action: string): boolean => {
  if (action === '*' || findOrganizationActionResourceTypes(action)) {
    return true;
  }
  const knownActions = listAllActions();
  if (knownActions.size === 0) return true;
  const wildcard = /^([a-zA-Z0-9_-]+):\*$/.exec(action);
  if (wildcard) {
    return (
      listModuleNames().has(wildcard[1]) || isRegisteredIamModule(wildcard[1])
    );
  }
  return knownActions.has(action) || isRegisteredIamAction(action);
};

/**
 * Semantic validation layered on top of `validatePolicyDocument`'s structural
 * checks: every `action` must name a real, enforceable permission. This is what
 * stops a mis-named `Deny` (a typo or a guessed action) from being silently
 * accepted and then never matching anything at evaluation time (fail-open at
 * authoring). Applied only at authoring boundaries (policy create/update,
 * formation validation) — never in the runtime evaluation path, so an
 * already-stored policy keeps evaluating unchanged.
 */
const collectUnknownActionErrors = (args: {
  stmt: unknown;
  index: number;
  errors: string[];
}): void => {
  const { stmt, index, errors } = args;
  if (!stmt || typeof stmt !== 'object' || Array.isArray(stmt)) return;
  const actions = (stmt as Record<string, unknown>).action;
  if (!Array.isArray(actions)) return;
  for (const act of actions) {
    if (typeof act === 'string' && !isKnownAction(act)) {
      errors.push(
        `statement[${index}].action: "${act}" is not a known action — ` +
          'see the Permissions Reference (/docs/permissions)'
      );
    }
  }
};

export const validatePolicyActions = (
  doc: unknown
): { valid: boolean; errors: string[] } => {
  const errors: string[] = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return { valid: true, errors };
  }
  const d = doc as Record<string, unknown>;
  if (!Array.isArray(d.statement)) return { valid: true, errors };

  for (const [index, stmt] of d.statement.entries()) {
    collectUnknownActionErrors({ stmt, index, errors });
  }
  collectUndeclaredDenialCodeErrors({ doc, errors });

  return { valid: errors.length === 0, errors };
};

const evaluateConditionForKey = (
  op: ConditionOperator,
  actual: string | undefined,
  expected: string
): boolean => {
  if (op === 'StringEquals') {
    return actual === expected;
  }
  if (op === 'StringNotEquals') {
    return actual !== expected;
  }
  if (op === 'StringLike') {
    return matchGlob({ pattern: expected, value: actual ?? '' });
  }
  return true;
};

/**
 * What a condition naming an action key the check does not carry answers: a
 * `Deny` applies and an `Allow` grants nothing, so a check site that never
 * supplies the key fails closed under either effect.
 */
export const absentActionKeyHolds = (effect: Effect): boolean => {
  return effect === 'Deny';
};

const namesAbsentActionKey = (args: {
  condition: Condition;
  context: Record<string, string>;
}): boolean => {
  return Object.values(args.condition).some((block) => {
    return Object.keys(block ?? {}).some((key) => {
      return isActionConditionKey(key) && !Object.hasOwn(args.context, key);
    });
  });
};

export const evaluateCondition = (args: {
  condition: Condition;
  context: Record<string, string>;
  /** The statement's effect, which decides a condition on an absent action key. */
  effect: Effect;
}): boolean => {
  const { condition, context } = args;
  if (namesAbsentActionKey({ condition, context })) {
    return absentActionKeyHolds(args.effect);
  }

  for (const op of Object.keys(condition) as ConditionOperator[]) {
    const block = condition[op];
    if (!block) continue;

    for (const [key, expected] of Object.entries(block)) {
      // A variable nothing bound has no value to compare, so the condition
      // fails under every operator, `StringNotEquals` included.
      if (hasUnboundPolicyVariable(expected)) return false;
      const actual = context[key];
      if (!evaluateConditionForKey(op, actual, expected)) {
        return false;
      }
    }
  }

  return true;
};

export { validatePolicyDocument } from './policyDocumentValidation';
export {
  policySetsConcernOrganization,
  policySetsConcernProject,
} from './policyProjectIds';
