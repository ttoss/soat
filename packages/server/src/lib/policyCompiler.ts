import { Op } from '@ttoss/postgresdb';

import { matchGlob } from './globUnits';
import type { PolicyDocument, PolicyOwner, PolicySets, Statement } from './iam';
import { evaluateCondition } from './iam';
import {
  isActionConditionKey,
  REQUEST_TAG_KEY_PREFIX,
  RESOURCE_TYPE_KEY,
} from './iamConditionKeys';
import {
  buildRowFragment,
  type ColumnSpec,
  type ResourceFieldMap,
} from './policyColumns';
import { passTagFragments, type TagPass } from './policyTagFragments';
import { hasUnboundPolicyVariable } from './policyVariables';
import { srnPatternError } from './srn';
import { type SrnLink, withinReach } from './srnEvaluation';
import { projectSrn } from './srnNames';
import { findSrnType } from './srnRegistry';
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
    parentIdColumn:
      map.parentIdColumn && prefixColumn(map.parentIdColumn, root),
    pathColumn: map.pathColumn && prefixColumn(map.pathColumn, root),
    tagsColumn: map.tagsColumn && prefixColumn(map.tagsColumn, root),
    parentTagsColumn:
      map.parentTagsColumn && prefixColumn(map.parentTagsColumn, root),
  };
};

/** Where a compiled list lands: its rows' scope and the project's live links. */
type ListScope = { rows: RowScope; links: readonly SrnLink[] };

/** The rows a statement's patterns reach, as evaluation decides each row. */
const processStatementResources = (args: {
  effect: Statement['effect'];
  resources: string[] | undefined;
  fieldMap: ResourceFieldMap;
  scope: ListScope;
}): {
  frags: Array<Record<string, unknown>>;
  unrestricted: boolean;
  applies: boolean;
} => {
  const frags: Array<Record<string, unknown>> = [];
  for (const pattern of args.resources ?? ['*']) {
    // A Deny fails closed on a pattern nothing can read, as evaluation does.
    if (args.effect === 'Deny' && srnPatternError(pattern)) {
      return { frags, unrestricted: true, applies: true };
    }
    const match = matchRows({ pattern, scope: args.scope.rows });
    if (match === 'all') return { frags, unrestricted: true, applies: true };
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
 * A compiled read writes no tag and supplies no action key, so each
 * `iam:RequestTag/<key>` and action key the condition names is absent, and
 * `iam:ResourceType` is the listed type: decided here once per statement, as
 * `evaluateCondition` would decide it, since no row can change the answer.
 */
const staticConditionsHold = (args: {
  condition: PolicyDocument['statement'][0]['condition'];
  effect: Statement['effect'];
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
              key === RESOURCE_TYPE_KEY ||
              isActionConditionKey(key)
            );
          })
        ),
      ];
    })
  );
  return evaluateCondition({
    condition: rowIndependent,
    context: { [RESOURCE_TYPE_KEY]: args.resourceType },
    effect: args.effect,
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
      effect: args.statement.effect,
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

type StatementArgs = {
  statement: PolicyDocument['statement'][0];
  owner: PolicyOwner;
  action: string;
  fieldMap: ResourceFieldMap;
  scope: ListScope;
  pass: TagPass;
};

/**
 * The fragments a statement narrows the rows to in one pass, and whether it
 * reaches every row unconditionally; `null` when it reaches no row.
 */
const statementFragments = (
  args: StatementArgs
): { frags: Array<Record<string, unknown>>; everyRow: boolean } | null => {
  const { effect } = args.statement;
  if (!statementReachesList({ ...args, effect })) return null;
  const {
    frags: resourceFrags,
    unrestricted,
    applies,
  } = processStatementResources({
    effect: args.statement.effect,
    resources: args.statement.resource,
    fieldMap: args.fieldMap,
    scope: args.scope,
  });
  if (!applies) return null;
  const tagFrags = passTagFragments({
    condition: args.statement.condition,
    effect,
    fieldMap: args.fieldMap,
    pass: args.pass,
  });
  if (tagFrags === null) return null;
  return {
    frags: buildStatementFragments({ resourceFrags, tagFrags, unrestricted }),
    everyRow: unrestricted && tagFrags.length === 0,
  };
};

/**
 * Process a single statement and update allow/deny fragments.
 */
const processStatement = (
  args: StatementArgs & {
    allowFragments: Array<Record<string, unknown>>;
    denyFragments: Array<Record<string, unknown>>;
    context: { hasAnyAllow: boolean; unconditionalAllow: boolean };
  }
): boolean => {
  const reached = statementFragments(args);
  if (!reached) return false;
  const where = reached.frags.length === 0 ? {} : { [Op.and]: reached.frags };
  if (args.statement.effect === 'Deny') {
    if (reached.everyRow) return true; // deny-all
    args.denyFragments.push(where);
  } else {
    args.context.hasAnyAllow = true;
    if (reached.everyRow) args.context.unconditionalAllow = true;
    args.allowFragments.push(where);
  }
  return false;
};

// ── Core compiler ─────────────────────────────────────────────────────────

const compilePolicySet = (args: {
  policies: PolicySets[number];
  action: string;
  fieldMap: ResourceFieldMap;
  scope: ListScope;
  pass: TagPass;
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
        pass: args.pass,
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

/** The parent every listed row sits under, and its tags. */
export type ListParent = { id: string; tags: Record<string, string> | null };

const listScopeOf = (args: {
  registered: ResourceFieldMap;
  projectPublicId: string;
  links: readonly SrnLink[];
  parent?: ListParent;
}): ListScope => {
  const { parentType, resourceType, pathColumn, parentIdColumn } =
    args.registered;
  if (parentType && !args.parent && !parentIdColumn) {
    throw new Error(
      `ResourceFieldMap '${resourceType}' lists across '${parentType}' parents with no parentIdColumn`
    );
  }
  return {
    rows: {
      projectPublicId: args.projectPublicId,
      parent: parentType
        ? { type: parentType, id: args.parent?.id }
        : undefined,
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
 * Evaluation decides each tagged node of a row's chain with its own bag: one
 * listed parent's bag is decided once, before each row's own; across parents,
 * each row's parent bag is read from the parent's tags column. An untagged
 * row under a tagged parent has no bag of its own to decide.
 */
const tagPassesOf = (args: {
  registered: ResourceFieldMap;
  parent?: ListParent;
}): TagPass[] => {
  const { parentType, resourceType, parentTagsColumn } = args.registered;
  if (!parentType || !findSrnType(parentType)?.tagged) return ['row'];
  const own: TagPass[] = findSrnType(resourceType)?.tagged ? ['row'] : [];
  if (args.parent) return [args.parent.tags ?? {}, ...own];
  if (!parentTagsColumn) {
    throw new Error(
      `ResourceFieldMap '${resourceType}' lists across tagged '${parentType}' parents with no parentTagsColumn`
    );
  }
  return ['parent', ...own];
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
  parent?: ListParent;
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

  const passes = tagPassesOf({ registered, parent: args.parent });
  const compiled = args.policies.flatMap((policies) => {
    return passes.map((pass) => {
      return compilePolicySet({
        policies,
        action: args.action,
        fieldMap,
        scope,
        pass,
      });
    });
  });
  const denied = compiled.find((c) => {
    return !c.hasAccess;
  });
  if (denied) return denied;
  return { where: andWheres(compiled), hasAccess: true };
};
