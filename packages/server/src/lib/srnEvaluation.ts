/**
 * Decides an action on a resource from its ancestry: a pattern matching the
 * name, any ancestor or a live link reaches it; an `Allow` acts only within
 * its owner's reach; a `Deny` applies wherever it matches; every tagged node
 * is evaluated with its own bag and each must allow.
 */
import { matchGlob } from './globUnits';
import {
  evaluateCondition,
  type OwnedPolicy,
  type PolicyDecision,
  type PolicyOwner,
  type Statement,
} from './iam';
import { RESOURCE_TYPE_KEY, resourceTagKey } from './iamConditionKeys';
import {
  buildSrn,
  matchSrnPattern,
  parseSrn,
  srnLeafType,
  srnPatternError,
} from './srn';

/**
 * A live ancestor outside the name: the project's current group, or the
 * grantee project of an accepted share, carrying only its link's actions.
 */
export type SrnLink = { ancestor: string; actions?: readonly string[] };

export type SrnChain = {
  /** The identity name. */
  name: string;
  /** Other names of the same resource, such as its path alias. */
  aliases?: readonly string[];
  /** The resource's type, `iam:ResourceType`, required when `name` is a path alias. */
  resourceType?: string;
  links: readonly SrnLink[];
  /** One bag per tagged node of the chain, an empty bag included. */
  tagBags: readonly Record<string, string>[];
};

const linkCarries = (link: SrnLink, action: string): boolean => {
  return (
    link.actions === undefined ||
    link.actions.some((pattern) => {
      return matchGlob({ pattern, value: action });
    })
  );
};

/** The names a check on `action` reaches through: the names and its usable links. */
const reachedNames = (chain: SrnChain, action: string): string[] => {
  return [
    chain.name,
    ...(chain.aliases ?? []),
    ...chain.links
      .filter((link) => {
        return linkCarries(link, action);
      })
      .map((link) => {
        return link.ancestor;
      }),
  ];
};

/** The name an owner's reach is rooted at; `null` for the top level, which reaches everything. */
export const policyOwnerRoot = (owner: PolicyOwner): string | null => {
  if (owner.kind === 'top') return null;
  return buildSrn({ steps: [{ type: owner.kind, id: owner.id }] });
};

/** True when the resource sits within the owner's reach for `action`. */
export const withinReach = (args: {
  owner: PolicyOwner;
  chain: SrnChain;
  action: string;
}): boolean => {
  const root = policyOwnerRoot(args.owner);
  if (root === null) return true;
  return reachedNames(args.chain, args.action).some((name) => {
    return matchSrnPattern({ pattern: root, name });
  });
};

/** True when `pattern` reaches the resource for `action`. */
export const chainMatches = (args: {
  pattern: string;
  chain: SrnChain;
  action: string;
}): boolean => {
  return reachedNames(args.chain, args.action).some((name) => {
    return matchSrnPattern({ pattern: args.pattern, name });
  });
};

const statementApplies = (args: {
  statement: Statement;
  chain: SrnChain;
  action: string;
  context: Record<string, string>;
}): boolean => {
  const { statement, chain, action } = args;
  const actionMatches = statement.action.some((pattern) => {
    return matchGlob({ pattern, value: action });
  });
  if (!actionMatches) return false;
  const resources = statement.resource ?? ['*'];
  if (
    !resources.some((pattern) => {
      // A Deny fails closed on a pattern nothing can read.
      if (statement.effect === 'Deny' && srnPatternError(pattern)) return true;
      return chainMatches({ pattern, chain, action });
    })
  ) {
    return false;
  }
  return (
    !statement.condition ||
    evaluateCondition({
      condition: statement.condition,
      context: args.context,
      effect: statement.effect,
    })
  );
};

const decideOnce = (args: {
  policies: readonly OwnedPolicy[];
  chain: SrnChain;
  action: string;
  context: Record<string, string>;
}): PolicyDecision => {
  let allowed = false;
  for (const { owner, document } of args.policies) {
    for (const statement of document.statement) {
      if (!statementApplies({ statement, ...args })) continue;
      if (statement.effect === 'Deny') {
        return { allowed: false, denial: statement.denial ?? null };
      }
      allowed = allowed || withinReach({ owner, ...args });
    }
  }
  return { allowed, denial: null };
};

const tagContext = (args: {
  leafType: string;
  bag: Record<string, string>;
  base: Record<string, string>;
}): Record<string, string> => {
  const context: Record<string, string> = {
    ...args.base,
    [RESOURCE_TYPE_KEY]: args.leafType,
  };
  for (const [key, value] of Object.entries(args.bag)) {
    context[resourceTagKey(key)] = value;
  }
  return context;
};

/**
 * Every tagged node's evaluation must allow; the first refusal decides. A path
 * alias names a place, not a type, so a chain named by one alone states its
 * type or is refused.
 */
export const decideOnChain = (args: {
  policies: readonly OwnedPolicy[];
  chain: SrnChain;
  action: string;
  context?: Record<string, string>;
}): PolicyDecision => {
  const parsed = parseSrn(args.chain.name);
  if (!parsed.ok) return { allowed: false, denial: null };
  const leafType =
    parsed.value.kind === 'alias'
      ? args.chain.resourceType
      : srnLeafType(parsed.value);
  if (leafType === undefined) return { allowed: false, denial: null };
  const bags = args.chain.tagBags.length > 0 ? args.chain.tagBags : [{}];
  for (const bag of bags) {
    const context = tagContext({ leafType, bag, base: args.context ?? {} });
    const decision = decideOnce({ ...args, context });
    if (!decision.allowed) return decision;
  }
  return { allowed: true, denial: null };
};
