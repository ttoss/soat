import { Op, Sequelize } from '@ttoss/postgresdb';

import type { PolicyDocument, PolicyOwner, PolicySets } from './iam';
import { evaluateCondition } from './iam';
import {
  REQUEST_TAG_KEY_PREFIX,
  RESOURCE_TAG_KEY_PREFIX,
  RESOURCE_TYPE_KEY,
} from './iamConditionKeys';
import { jsonbFn } from './jsonbQuery';
import {
  buildRowFragment,
  colRef,
  type ColumnSpec,
  globToLike,
  type ResourceFieldMap,
} from './policyColumns';
import { hasUnboundPolicyVariable } from './policyVariables';
import { matchGlob } from './srn';
import { type SrnLink, withinReach } from './srnEvaluation';
import { projectSrn } from './srnNames';
import { matchRows, type RowScope } from './srnRowPattern';

// ── Types ────────────────────────────────────────────────────────────────

export type CompiledPolicy = {
  /**
   * Sequelize WhereOptions to apply to the query. When `hasAccess` is false
   * this is `{}` and the caller must return an empty result set.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  where: Record<string, any>;
  /**
   * True when at least one Allow statement matched the action and no
   * unconditional Deny blocks all access.
   */
  hasAccess: boolean;
};

// ── Registry ─────────────────────────────────────────────────────────────

const registeredMaps = new Map<string, ResourceFieldMap>();

export const registerResourceFieldMap = (map: ResourceFieldMap): void => {
  registeredMaps.set(map.resourceType, map);
};

const prefixColumn = (spec: ColumnSpec, root: string): ColumnSpec => {
  return {
    column: spec.column,
    alias: spec.alias ? `${root}.${spec.alias}` : root,
  };
};

/**
 * Re-express a field map relative to `root`, for a query whose root model is
 * not the resource itself — a knowledge search ranks `DocumentChunk` rows, so
 * every `document` column it filters on is reached through the `document`
 * association (`$document.tags$`, `$document.file.path$`).
 *
 * The alternative, rewriting the finished clause, cannot reach the column
 * inside a `Sequelize.where(...)` fragment, so a `StringLike` tag condition
 * would keep naming a column the query root does not have.
 */
const rootedFieldMap = (
  map: ResourceFieldMap,
  root: string | undefined
): ResourceFieldMap => {
  if (!root) return map;
  return {
    resourceType: map.resourceType,
    parentType: map.parentType,
    publicIdColumn: prefixColumn(map.publicIdColumn, root),
    pathColumn: map.pathColumn && prefixColumn(map.pathColumn, root),
    tagsColumn: map.tagsColumn && prefixColumn(map.tagsColumn, root),
  };
};

/**
 * The right-hand side of a JSONB containment test.
 *
 * Sequelize types the operand from the model attribute, which it cannot resolve
 * through an association reference (`$document.tags$`) — it rejects the object
 * with "Invalid value". JSON text gives Postgres an unknown-typed literal it
 * coerces to `jsonb` against the column, so the same `@>` runs either way.
 */
const containmentOperand = (
  spec: ColumnSpec,
  tagKey: string,
  expected: string
): Record<string, string> | string => {
  const pair = { [tagKey]: expected };
  return spec.alias ? JSON.stringify(pair) : pair;
};

/**
 * Build a WHERE fragment for a single tag key-value pair with StringEquals.
 */
const buildTagEqualsFragment = (
  spec: ColumnSpec,
  tagKey: string,
  expected: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Record<string, any> => {
  return {
    [colRef(spec)]: {
      [Op.contains]: containmentOperand(spec, tagKey, expected),
    },
  };
};

/**
 * Build a WHERE fragment for a single tag key-value pair with StringNotEquals.
 *
 * Negating containment, rather than comparing the extracted value, is what
 * makes a resource whose bag holds a *different* value for the key match — the
 * same answer `evaluateCondition` gives when the context key is absent.
 *
 * A resource with no tag bag at all needs the explicit `IS NULL` arm: `NULL @>
 * x` is NULL, not false, so `NOT (tags @> x)` is NULL too and SQL drops the
 * row. Without it an untagged resource silently disappears from every listing
 * a `StringNotEquals` condition touches, which is the common case for memory
 * entries.
 */
const buildTagNotEqualsFragment = (
  spec: ColumnSpec,
  tagKey: string,
  expected: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Record<string, any> => {
  return {
    [Op.or]: [
      { [Op.not]: buildTagEqualsFragment(spec, tagKey, expected) },
      { [colRef(spec)]: null },
    ],
  };
};

/**
 * Build a WHERE fragment for a single tag key-value pair with StringLike.
 */
const buildTagLikeFragment = (
  fieldMap: ResourceFieldMap,
  tagKey: string,
  expected: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Record<string, any> | null => {
  if (!/^[\w.-]+$/.test(tagKey)) return null; // skip unsafe keys
  const tagsColumn = fieldMap.tagsColumn!;
  const colPath = tagsColumn.alias
    ? `${tagsColumn.alias}.${tagsColumn.column}`
    : tagsColumn.column;
  return Sequelize.where(
    jsonbFn({
      fn: 'extract_path_text',
      source: { column: colPath },
      params: [tagKey],
    }),
    { [Op.like]: globToLike(expected) }
  ) as unknown as Record<string, unknown>;
};

/**
 * Build WHERE fragments for condition keys that match `iam:ResourceTag/<key>`.
 * Uses `Op.contains` for parameterized JSONB equality, and Sequelize.fn for
 * LIKE/NOT-LIKE comparisons.
 */
const buildTagFragmentForKey = (args: {
  op: string;
  tagsColumn: ColumnSpec;
  tagKey: string;
  expected: string;
  fieldMap: ResourceFieldMap;
}): Array<Record<string, unknown>> => {
  if (args.op === 'StringEquals') {
    return [
      buildTagEqualsFragment(args.tagsColumn, args.tagKey, args.expected),
    ];
  }
  if (args.op === 'StringNotEquals') {
    return [
      buildTagNotEqualsFragment(args.tagsColumn, args.tagKey, args.expected),
    ];
  }
  if (args.op === 'StringLike') {
    const frag = buildTagLikeFragment(
      args.fieldMap,
      args.tagKey,
      args.expected
    );
    return frag ? [frag] : [];
  }
  return [];
};

const buildTagFragments = (
  condition: PolicyDocument['statement'][0]['condition'],
  fieldMap: ResourceFieldMap
): Array<Record<string, unknown>> => {
  if (!condition || !fieldMap.tagsColumn) return [];

  const tagsColumn = fieldMap.tagsColumn;

  const frags: Array<Record<string, unknown>> = [];

  for (const [op, block] of Object.entries(condition)) {
    if (!block) continue;
    for (const [key, expected] of Object.entries(
      block as Record<string, string>
    )) {
      if (!key.startsWith(RESOURCE_TAG_KEY_PREFIX)) continue;
      const tagKey = key.slice(RESOURCE_TAG_KEY_PREFIX.length);

      const tagFrags = buildTagFragmentForKey({
        op,
        tagsColumn,
        tagKey,
        expected,
        fieldMap,
      });
      frags.push(...tagFrags);
    }
  }

  return frags;
};

/** Where a compiled list lands: its rows' scope and the project's live links. */
type ListScope = { rows: RowScope; links: readonly SrnLink[] };

/**
 * The rows a statement's patterns reach. A pattern no fragment states exactly
 * reaches every row for a `Deny` and none for an `Allow`, so the list never
 * shows a row evaluation refuses.
 */
const processStatementResources = (args: {
  resources: string[] | undefined;
  effect: 'Allow' | 'Deny';
  fieldMap: ResourceFieldMap;
  scope: ListScope;
}): {
  frags: Array<Record<string, unknown>>;
  unrestricted: boolean;
  applies: boolean;
} => {
  const frags: Array<Record<string, unknown>> = [];
  for (const pattern of args.resources ?? ['*']) {
    const match = matchRows({ pattern, scope: args.scope.rows });
    if (match === 'all' || (match === 'uncertain' && args.effect === 'Deny')) {
      return { frags, unrestricted: true, applies: true };
    }
    if (match === 'uncertain') continue;
    for (const fragment of match) {
      frags.push(buildRowFragment(fragment, args.fieldMap));
    }
  }
  return { frags, unrestricted: false, applies: frags.length > 0 };
};

/**
 * Build combined fragments from resources and tags.
 */

const buildStatementFragments = (args: {
  resourceFrags: Array<Record<string, unknown>>;
  tagFrags: Array<Record<string, unknown>>;
  unrestricted: boolean;
}): Array<Record<string, unknown>> => {
  return [
    ...(args.unrestricted
      ? []
      : args.resourceFrags.length === 1
        ? args.resourceFrags
        : args.resourceFrags.length > 1
          ? [{ [Op.or]: args.resourceFrags }]
          : []),
    ...args.tagFrags,
  ];
};

/**
 * A compiled read writes no tag, so every `iam:RequestTag/<key>` the condition
 * names is absent, and `iam:ResourceType` is the listed type: decided here
 * once per statement, as `evaluateCondition` would decide it, since no row can
 * change the answer.
 */
const staticConditionsHold = (args: {
  condition: PolicyDocument['statement'][0]['condition'];
  resourceType: string;
}): boolean => {
  if (!args.condition) return true;
  const rowIndependent = Object.fromEntries(
    Object.entries(args.condition).map(([op, block]) => {
      return [
        op,
        Object.fromEntries(
          Object.entries(block ?? {}).filter(([key]) => {
            return (
              key.startsWith(REQUEST_TAG_KEY_PREFIX) ||
              key === RESOURCE_TYPE_KEY
            );
          })
        ),
      ];
    })
  );
  return evaluateCondition({
    condition: rowIndependent,
    context: { [RESOURCE_TYPE_KEY]: args.resourceType },
  });
};

/**
 * The statement names the action and binds every variable; one with an unbound
 * variable matches nothing, as `evaluateCondition` answers.
 */
const statementCanMatch = (args: {
  statement: PolicyDocument['statement'][0];
  action: string;
  resourceType: string;
}): boolean => {
  const actionMatch = args.statement.action.some((a) => {
    return matchGlob({ pattern: a, value: args.action });
  });
  return (
    actionMatch &&
    !Object.values(args.statement.condition ?? {}).some((block) => {
      return Object.values(block ?? {}).some(hasUnboundPolicyVariable);
    }) &&
    staticConditionsHold({
      condition: args.statement.condition,
      resourceType: args.resourceType,
    })
  );
};

/**
 * The statement can match a listed row: its action and row-independent
 * conditions hold, and an `Allow` acts within its owner's reach; a `Deny`
 * applies wherever it matches.
 */
const statementReachesList = (args: {
  statement: PolicyDocument['statement'][0];
  owner: PolicyOwner;
  effect: 'Allow' | 'Deny';
  action: string;
  fieldMap: ResourceFieldMap;
  scope: ListScope;
}): boolean => {
  if (
    !statementCanMatch({ ...args, resourceType: args.fieldMap.resourceType })
  ) {
    return false;
  }
  if (args.effect === 'Deny') return true;
  return withinReach({
    owner: args.owner,
    chain: {
      name: projectSrn({ projectId: args.scope.rows.projectPublicId }),
      links: args.scope.links,
      tagBags: [],
    },
    action: args.action,
  });
};

/**
 * Process a single statement and update allow/deny fragments.
 */
const processStatement = (args: {
  statement: PolicyDocument['statement'][0];
  owner: PolicyOwner;
  action: string;
  fieldMap: ResourceFieldMap;
  scope: ListScope;
  allowFragments: Array<Record<string, unknown>>;
  denyFragments: Array<Record<string, unknown>>;
  context: { hasAnyAllow: boolean; unconditionalAllow: boolean };
}): boolean => {
  const { effect } = args.statement;
  if (!statementReachesList({ ...args, effect })) return false;

  const {
    frags: resourceFrags,
    unrestricted,
    applies,
  } = processStatementResources({
    resources: args.statement.resource,
    effect,
    fieldMap: args.fieldMap,
    scope: args.scope,
  });
  if (!applies) return false;

  const tagFrags = buildTagFragments(args.statement.condition, args.fieldMap);
  const allFrags = buildStatementFragments({
    resourceFrags,
    tagFrags,
    unrestricted,
  });

  if (args.statement.effect === 'Deny') {
    if (unrestricted && tagFrags.length === 0) return true; // deny-all
    const denyWhere = allFrags.length === 0 ? {} : { [Op.and]: allFrags };
    args.denyFragments.push(denyWhere);
  } else {
    args.context.hasAnyAllow = true;
    if (unrestricted && tagFrags.length === 0) {
      args.context.unconditionalAllow = true;
    }
    const allowWhere = allFrags.length === 0 ? {} : { [Op.and]: allFrags };
    args.allowFragments.push(allowWhere);
  }

  return false;
};

// ── Core compiler ─────────────────────────────────────────────────────────

const compilePolicySet = (args: {
  policies: PolicySets[number];
  action: string;
  fieldMap: ResourceFieldMap;
  scope: ListScope;
}): CompiledPolicy => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const allowFragments: Array<Record<string, any>> = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const denyFragments: Array<Record<string, any>> = [];
  const context = { hasAnyAllow: false, unconditionalAllow: false };

  for (const { owner, document } of args.policies) {
    for (const statement of document.statement) {
      const isDenyAll = processStatement({
        statement,
        owner,
        action: args.action,
        fieldMap: args.fieldMap,
        scope: args.scope,
        allowFragments,
        denyFragments,
        context,
      });
      if (isDenyAll) return { where: {}, hasAccess: false };
    }
  }

  if (!context.hasAnyAllow) return { where: {}, hasAccess: false };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const whereParts: Array<Record<string, any>> = [];

  if (!context.unconditionalAllow && allowFragments.length > 0) {
    whereParts.push({ [Op.or]: allowFragments });
  }

  if (denyFragments.length > 0) {
    whereParts.push({ [Op.not]: { [Op.or]: denyFragments } });
  }

  const where = whereParts.length > 0 ? { [Op.and]: whereParts } : {};

  return { where, hasAccess: true };
};

const listScopeOf = (args: {
  registered: ResourceFieldMap;
  projectPublicId: string;
  links: readonly SrnLink[];
  parentId?: string;
}): ListScope => {
  const { parentType, resourceType, pathColumn } = args.registered;
  return {
    rows: {
      projectPublicId: args.projectPublicId,
      parent: parentType ? { type: parentType, id: args.parentId } : undefined,
      resourceType,
      hasPath: pathColumn !== undefined,
    },
    links: args.links,
  };
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const andWheres = (compiled: CompiledPolicy[]): Record<string, any> => {
  const wheres = compiled
    .map((c) => {
      return c.where;
    })
    .filter((where) => {
      return Reflect.ownKeys(where).length > 0;
    });
  if (wheres.length === 0) return {};
  if (wheres.length === 1) return wheres[0];
  return { [Op.and]: wheres };
};

/**
 * Compile a caller's policy sets into a Sequelize WHERE clause that enforces
 * resource-level access control for list-style queries.
 *
 * Within a set:
 * - Each Allow statement contributes an OR-branch that users must satisfy.
 * - Deny statements contribute AND-NOT conditions that always apply.
 * - An unconditional Deny-all (resource='*', no conditions) grants nothing.
 * - If no Allow statement matches the action the set grants nothing.
 *
 * Every set must grant a row (`PolicySets`), so the set clauses are ANDed and
 * no set at all grants nothing.
 *
 * The returned `where` must be merged into the top-level Sequelize query.
 * When the fieldMap contains columns with an `alias` (e.g. `$file.path$`),
 * set `subQuery: false` on the query to enable association column references.
 */
export const compilePolicy = (args: {
  policies: PolicySets;
  action: string;
  resourceType: string;
  projectPublicId: string;
  /** The live links of the project: its current group. */
  links: readonly SrnLink[];
  /** The parent every listed row sits under, for a nested type; every one when absent. */
  parentId?: string;
  /**
   * Association alias the resource is reached through, when the query this
   * clause is merged into is rooted at another model. Omit when the query is
   * rooted at the resource itself.
   */
  columnRoot?: string;
}): CompiledPolicy => {
  const registered = registeredMaps.get(args.resourceType);
  if (!registered) {
    throw new Error(
      `No ResourceFieldMap registered for resourceType '${args.resourceType}'`
    );
  }
  const fieldMap = rootedFieldMap(registered, args.columnRoot);
  const scope = listScopeOf({ ...args, registered });

  if (args.policies.length === 0) return { where: {}, hasAccess: false };

  const compiled = args.policies.map((policies) => {
    return compilePolicySet({
      policies,
      action: args.action,
      fieldMap,
      scope,
    });
  });
  const denied = compiled.find((c) => {
    return !c.hasAccess;
  });
  if (denied) return denied;
  return { where: andWheres(compiled), hasAccess: true };
};
