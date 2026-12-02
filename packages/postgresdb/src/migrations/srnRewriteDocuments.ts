/**
 * Policy documents and event subscriptions rewritten to hierarchical SRNs,
 * pattern by pattern through `srnRewritePatterns.ts`. Every lossy rewrite is
 * returned as a report line; a pattern nothing can map throws, naming where.
 */
import { rewriteSrnPattern } from './srnRewritePatterns';
import {
  type Effect,
  oldGlobMatches,
  RENAMED_TYPES,
  type SrnLookups,
} from './srnRewriteVocabulary';

type Condition = Record<string, Record<string, unknown>>;

type Statement = {
  effect?: unknown;
  action?: unknown;
  resource?: unknown;
  condition?: unknown;
  [key: string]: unknown;
};

const RESOURCE_TYPE_KEY = 'iam:ResourceType';

/** Collection actions that act on its items, which an `Allow` on the collection reaches by ancestry. */
const COLLECTION_ITEM_ACTIONS = [
  'collections:ListCollectionItems',
  'collections:GetCollectionItem',
  'collections:PutCollectionItem',
  'collections:UpdateCollectionItem',
  'collections:DeleteCollectionItem',
];

const COLLECTION_OWN_ACTIONS = [
  'collections:ListCollections',
  'collections:CreateCollection',
  'collections:GetCollection',
  'collections:UpdateCollection',
  'collections:DeleteCollection',
];

/** Actions checked on a child, whose `iam:ResourceType` is the child's own type. */
const CHILD_CHECKED_ACTIONS: Readonly<Record<string, readonly string[]>> = {
  orchestration: [
    'orchestrations:GetRun',
    'orchestrations:ListRuns',
    'orchestrations:CancelRun',
    'orchestrations:PauseRun',
    'orchestrations:ResumeRun',
    'orchestrations:SubmitHumanInput',
  ],
  eval: [
    'evaluations:GetEval',
    'evaluations:ListEvals',
    'evaluations:CancelEvalRun',
    'evaluations:LabelEvalResult',
  ],
  dataset: ['evaluations:CreateDataset', 'evaluations:ListDatasets'],
  trigger: ['triggers:ListTriggerFirings'],
  playbook: ['playbooks:CreatePlaybookCase'],
};

export type RewriteResult<T> = {
  value: T;
  reports: string[];
  changed: boolean;
};

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};

const isStringArray = (value: unknown): value is string[] => {
  return (
    Array.isArray(value) &&
    value.every((item) => {
      return typeof item === 'string';
    })
  );
};

const renameTypeValue = (value: unknown): unknown => {
  if (typeof value === 'string') return RENAMED_TYPES[value] ?? value;
  if (isStringArray(value)) {
    return value.map((item) => {
      return RENAMED_TYPES[item] ?? item;
    });
  }
  return value;
};

/** `iam:ResourceType` values renamed to snake_case. */
const renameConditionTypes = (condition: unknown): unknown => {
  if (!isRecord(condition)) return condition;
  return Object.fromEntries(
    Object.entries(condition).map(([operator, block]) => {
      if (!isRecord(block) || !(RESOURCE_TYPE_KEY in block))
        return [operator, block];
      return [
        operator,
        {
          ...block,
          [RESOURCE_TYPE_KEY]: renameTypeValue(block[RESOURCE_TYPE_KEY]),
        },
      ];
    })
  );
};

const conditionTypes = (condition: unknown): string[] => {
  if (!isRecord(condition)) return [];
  return Object.values(condition).flatMap((block) => {
    if (!isRecord(block)) return [];
    const value = block[RESOURCE_TYPE_KEY];
    if (typeof value === 'string') return [value];
    return isStringArray(value) ? value : [];
  });
};

/** The condition narrowed to one leaf type, or `null` when it already names another. */
const withLeafType = (condition: unknown, type: string): Condition | null => {
  const base: Condition = isRecord(condition) ? (condition as Condition) : {};
  const equals = isRecord(base.StringEquals) ? base.StringEquals : {};
  const present = equals[RESOURCE_TYPE_KEY];
  if (present !== undefined && present !== type) return null;
  return { ...base, StringEquals: { ...equals, [RESOURCE_TYPE_KEY]: type } };
};

const actionsMatching = (
  actions: string[],
  candidates: readonly string[]
): boolean => {
  return actions.some((pattern) => {
    return candidates.some((action) => {
      return oldGlobMatches(pattern, action);
    });
  });
};

/** The actions with every collection-item action taken off; wildcards spelled out. */
const withoutItemActions = (actions: string[]): string[] => {
  const kept = actions.flatMap((pattern) => {
    if (!actionsMatching([pattern], COLLECTION_ITEM_ACTIONS)) return [pattern];
    return COLLECTION_OWN_ACTIONS.filter((action) => {
      return oldGlobMatches(pattern, action);
    });
  });
  return [...new Set(kept)];
};

const namesCollection = (pattern: string): boolean => {
  return /^srn:project\/[^/]+\/collection(?:\/[^/]+)?$/.test(pattern);
};

const reportChildConditions = (
  statement: Statement,
  actions: string[],
  reports: string[]
) => {
  for (const type of conditionTypes(statement.condition)) {
    const childActions = CHILD_CHECKED_ACTIONS[type];
    if (childActions && actionsMatching(actions, childActions)) {
      reports.push(
        `statement's ${RESOURCE_TYPE_KEY} '${type}' no longer matches its child-checked actions`
      );
    }
  }
};

type Split = { resources: string[]; byLeafType: Map<string, string[]> };

/** One statement's resources rewritten; `null` when the statement goes. */
const rewriteResources = (args: {
  resources: string[];
  effect: Effect;
  lookups: SrnLookups;
  where: string;
  reports: string[];
}): Split | null => {
  const split: Split = { resources: [], byLeafType: new Map() };
  for (const pattern of args.resources) {
    const result = rewriteSrnPattern({
      pattern,
      effect: args.effect,
      lookups: args.lookups,
    });
    if (result.kind === 'invalid')
      throw new Error(`${args.where}: ${result.reason}`);
    if (result.kind === 'unknown_type') {
      args.reports.push(`statement dropped: ${result.reason}`);
      return null;
    }
    if (result.lossy) args.reports.push(`'${pattern}': ${result.lossy}`);
    if (result.leafType && args.effect === 'Allow') {
      const list = split.byLeafType.get(result.leafType) ?? [];
      list.push(...result.patterns);
      split.byLeafType.set(result.leafType, list);
      continue;
    }
    if (result.leafType) {
      args.reports.push(
        `'${pattern}': widened from '${result.leafType}' to every type at the path`
      );
    }
    split.resources.push(...result.patterns);
  }
  return split;
};

/** An `Allow` on collections, without the item actions ancestry would add. */
const splitCollections = (
  statement: Statement,
  actions: string[],
  reports: string[]
): Statement[] => {
  const resources = isStringArray(statement.resource) ? statement.resource : [];
  const collections = resources.filter(namesCollection);
  if (
    collections.length === 0 ||
    !actionsMatching(actions, COLLECTION_ITEM_ACTIONS)
  )
    return [statement];
  const others = resources.filter((pattern) => {
    return !namesCollection(pattern);
  });
  const narrowed = withoutItemActions(actions);
  reports.push(`item actions taken off the Allow on ${collections.join(', ')}`);
  return [
    ...(others.length > 0 ? [{ ...statement, resource: others }] : []),
    ...(narrowed.length > 0
      ? [{ ...statement, action: narrowed, resource: collections }]
      : []),
  ];
};

/** The rewritten statement, and one per path type an `Allow` keeps to its type. */
const assemble = (args: {
  statement: Statement;
  split: Split;
  reports: string[];
}): Statement[] => {
  const { statement, split, reports } = args;
  const out: Statement[] = [];
  if (split.resources.length > 0)
    out.push({ ...statement, resource: [...new Set(split.resources)] });
  for (const [type, resources] of split.byLeafType) {
    const condition = withLeafType(statement.condition, type);
    if (condition === null) {
      reports.push(
        `path patterns of type '${type}' dropped: the statement names another type`
      );
      continue;
    }
    out.push({ ...statement, resource: [...new Set(resources)], condition });
  }
  if (out.length === 0)
    reports.push('statement dropped: no resource it named is placed');
  return out;
};

const rewriteStatement = (args: {
  statement: Statement;
  lookups: SrnLookups;
  where: string;
  reports: string[];
}): Statement[] => {
  const { statement, reports } = args;
  const effect: Effect = statement.effect === 'Deny' ? 'Deny' : 'Allow';
  const actions = isStringArray(statement.action) ? statement.action : [];
  const renamed: Statement =
    statement.condition === undefined
      ? { ...statement }
      : { ...statement, condition: renameConditionTypes(statement.condition) };
  reportChildConditions(renamed, actions, reports);
  if (statement.resource === undefined) return [renamed];
  // A template's intrinsic (`{ "Ref": … }`) resolves at deploy, through the current grammar.
  if (!isStringArray(statement.resource)) return [renamed];
  const split = rewriteResources({
    resources: statement.resource,
    effect,
    lookups: args.lookups,
    where: args.where,
    reports,
  });
  if (split === null) return [];
  const out = assemble({ statement: renamed, split, reports });
  if (effect === 'Deny') return out;
  return out.flatMap((one) => {
    return splitCollections(one, actions, reports);
  });
};

/** A stored policy document, every statement rewritten. */
export const rewritePolicyDocument = (args: {
  document: unknown;
  lookups: SrnLookups;
  where: string;
}): RewriteResult<unknown> => {
  const { document } = args;
  if (!isRecord(document) || !Array.isArray(document.statement)) {
    return { value: document, reports: [], changed: false };
  }
  const reports: string[] = [];
  const statement = document.statement.flatMap((one: unknown) => {
    if (!isRecord(one))
      throw new Error(`${args.where}: a statement is not an object`);
    return rewriteStatement({
      statement: one,
      lookups: args.lookups,
      where: args.where,
      reports,
    });
  });
  const value = { ...document, statement };
  return {
    value,
    reports: reports.map((line) => {
      return `${args.where}: ${line}`;
    }),
    changed: JSON.stringify(value) !== JSON.stringify(document),
  };
};

/** A subscriber's `event_resources`: widened where inexact, so no event it took is lost. */
export const rewriteEventResources = (args: {
  resources: unknown;
  lookups: SrnLookups;
  where: string;
}): RewriteResult<unknown> => {
  if (!isStringArray(args.resources))
    return { value: args.resources, reports: [], changed: false };
  const reports: string[] = [];
  const out: string[] = [];
  for (const pattern of args.resources) {
    const result = rewriteSrnPattern({
      pattern,
      effect: 'Deny',
      lookups: args.lookups,
    });
    if (result.kind === 'invalid')
      throw new Error(`${args.where}: ${result.reason}`);
    if (result.kind === 'unknown_type') {
      reports.push(`${args.where}: '${pattern}' dropped: ${result.reason}`);
      continue;
    }
    if (result.lossy)
      reports.push(`${args.where}: '${pattern}': ${result.lossy}`);
    out.push(...result.patterns);
  }
  const value = [...new Set(out)];
  return {
    value,
    reports,
    changed: JSON.stringify(value) !== JSON.stringify(args.resources),
  };
};
