/**
 * Policy documents and event subscriptions rewritten to hierarchical SRNs,
 * pattern by pattern through `srnRewritePatterns.ts`. Every lossy rewrite is
 * returned as a report line; a pattern nothing can map throws, naming where.
 */
import {
  followChildTypes,
  isRecord,
  renameConditionTypes,
  RESOURCE_TYPE_KEY,
} from './srnRewriteConditions';
import { nameList } from './srnRewriteNames';
import {
  isStringArray,
  splitParents,
  type Statement,
} from './srnRewriteParents';
import { rewriteSrnPattern } from './srnRewritePatterns';
import { type Effect, type SrnLookups } from './srnRewriteVocabulary';

type Condition = Record<string, Record<string, unknown>>;

export type RewriteResult<T> = {
  value: T;
  reports: string[];
  changed: boolean;
};

/** The condition narrowed to one leaf type, or `null` when it already names another. */
const withLeafType = (condition: unknown, type: string): Condition | null => {
  const base: Condition = isRecord(condition) ? (condition as Condition) : {};
  const equals = isRecord(base.StringEquals) ? base.StringEquals : {};
  const present = equals[RESOURCE_TYPE_KEY];
  if (present !== undefined && present !== type) return null;
  return { ...base, StringEquals: { ...equals, [RESOURCE_TYPE_KEY]: type } };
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

const rewriteResourcesOf = (args: {
  statement: Statement;
  lookups: SrnLookups;
  where: string;
  reports: string[];
}): Statement[] => {
  const { statement, reports } = args;
  const effect: Effect = statement.effect === 'Deny' ? 'Deny' : 'Allow';
  const actions = isStringArray(statement.action) ? statement.action : [];
  const names = nameList(statement.resource);
  if (names === null) return [statement];
  // A template's other intrinsics (`{ "srn": … }`) resolve at deploy, through the current grammar.
  const kept: Statement[] =
    names.opaque.length > 0 ? [{ ...statement, resource: names.opaque }] : [];
  if (names.patterns.length === 0) return kept;
  const split = rewriteResources({
    resources: names.patterns,
    effect,
    lookups: args.lookups,
    where: args.where,
    reports,
  });
  if (split === null) return kept;
  const out = assemble({
    statement: { ...statement, resource: names.patterns },
    split,
    reports,
  });
  const rewritten =
    effect === 'Deny'
      ? out
      : out.flatMap((one) => {
          return splitParents(one, actions, reports);
        });
  return [
    ...rewritten.map((one) => {
      return {
        ...one,
        resource: names.restore(
          isStringArray(one.resource) ? one.resource : []
        ),
      };
    }),
    ...kept,
  ];
};

const rewriteStatement = (args: {
  statement: Statement;
  lookups: SrnLookups;
  where: string;
  reports: string[];
}): Statement[] => {
  const { statement, reports } = args;
  const renamed: Statement =
    statement.condition === undefined
      ? { ...statement }
      : { ...statement, condition: renameConditionTypes(statement.condition) };
  return followChildTypes({ statement: renamed, reports }).flatMap((one) => {
    return rewriteResourcesOf({ ...args, statement: one });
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
  const names = nameList(args.resources);
  if (names === null)
    return { value: args.resources, reports: [], changed: false };
  const reports: string[] = [];
  const out: string[] = [];
  for (const pattern of names.patterns) {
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
  const value = [...names.restore([...new Set(out)]), ...names.opaque];
  return {
    value,
    reports,
    changed: JSON.stringify(value) !== JSON.stringify(args.resources),
  };
};
