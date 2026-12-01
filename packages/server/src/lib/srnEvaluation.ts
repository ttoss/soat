/**
 * Decides an action on a resource from its ancestry: a pattern matching the
 * name, any ancestor or a live link reaches it; an `Allow` acts only within
 * its owner's reach; a `Deny` applies wherever it matches; every tagged node
 * is evaluated with its own bag and each must allow.
 */
import {
  evaluateCondition,
  type PolicyDecision,
  type PolicyDocument,
  type Statement,
} from './iam';
import { RESOURCE_TYPE_KEY, resourceTagKey } from './iamConditionKeys';
import { matchGlob, matchSrnPattern, parseSrn, srnLeafType } from './srn';

/**
 * A live ancestor outside the name: the project's current group, or the
 * grantee project of an accepted share, carrying only its link's actions.
 */
export type SrnLink = { ancestor: string; actions?: readonly string[] };

export type SrnChain = {
  /** The identity name (or the checked path alias). */
  name: string;
  links: readonly SrnLink[];
  /** One bag per tagged node of the chain, an empty bag included. */
  tagBags: readonly Record<string, string>[];
};

export type PolicyOwner =
  | { kind: 'top' }
  | { kind: 'project'; id: string }
  | { kind: 'project_group'; id: string };

export type OwnedPolicy = { owner: PolicyOwner; document: PolicyDocument };

const linkCarries = (link: SrnLink, action: string): boolean => {
  return (
    link.actions === undefined ||
    link.actions.some((pattern) => {
      return matchGlob({ pattern, value: action });
    })
  );
};

/** The names a check on `action` reaches through: the name and its usable links. */
const reachedNames = (chain: SrnChain, action: string): string[] => {
  return [
    chain.name,
    ...chain.links
      .filter((link) => {
        return linkCarries(link, action);
      })
      .map((link) => {
        return link.ancestor;
      }),
  ];
};

const ownerRoot = (owner: PolicyOwner): string | null => {
  if (owner.kind === 'top') return null;
  return `srn:${owner.kind}/${owner.id}`;
};

/** True when the resource sits within the owner's reach for `action`. */
export const withinReach = (args: {
  owner: PolicyOwner;
  chain: SrnChain;
  action: string;
}): boolean => {
  const root = ownerRoot(args.owner);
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
      return chainMatches({ pattern, chain, action });
    })
  ) {
    return false;
  }
  return (
    !statement.condition ||
    evaluateCondition({ condition: statement.condition, context: args.context })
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

/** Every tagged node's evaluation must allow; the first refusal decides. */
export const decideOnChain = (args: {
  policies: readonly OwnedPolicy[];
  chain: SrnChain;
  action: string;
  context?: Record<string, string>;
}): PolicyDecision => {
  const parsed = parseSrn(args.chain.name);
  if (!parsed.ok) return { allowed: false, denial: null };
  const leafType = srnLeafType(parsed.value);
  const bags = args.chain.tagBags.length > 0 ? args.chain.tagBags : [{}];
  for (const bag of bags) {
    const context = tagContext({ leafType, bag, base: args.context ?? {} });
    const decision = decideOnce({ ...args, context });
    if (!decision.allowed) return decision;
  }
  return { allowed: true, denial: null };
};
