import type {
  OwnedPolicy,
  PolicyDocument,
  PolicyOwner,
  PolicySets,
} from './iam';
import {
  isSrnId,
  parseSrn,
  srnPatternCovers,
  srnPatternError,
  srnPatternsOverlap,
} from './srn';
import { policyOwnerRoot, type SrnLink, withinReach } from './srnEvaluation';
import { organizationSrn, projectSrn } from './srnNames';
import { listShareableSrnTypes } from './srnRegistry';

/** Every project, as a validation of a policy whose project is not known yet names it. */
export const ANY_PROJECT = '*';

const EVERY_PROJECT_PATTERN = 'srn:project/*';

const covers = (outer: string, inner: string): boolean => {
  return srnPatternError(inner) === null && srnPatternCovers({ outer, inner });
};

/**
 * The project a top-level pattern names, `undefined` when it may name any
 * project, `null` when it names none.
 */
const projectOfTopPattern = (pattern: string): string | undefined | null => {
  if (pattern === '*') return undefined;
  const [type, id] = pattern.replace(/^srn:/, '').split('/');
  if (type === 'project') {
    return id === undefined || /[*?%]/.test(id) ? undefined : id;
  }
  if (type === 'organization' || /[*?]/.test(type)) return undefined;
  return null;
};

/**
 * The root an owner's reach is judged from for `pattern`; `null` for the top
 * level. A project not known yet is the one the pattern names literally, and
 * `undefined` when it names none, so only a shareable resource stays in reach.
 */
const ownerRootFor = (args: {
  owner: PolicyOwner;
  pattern: string;
}): string | null | undefined => {
  if (
    args.owner === 'top' ||
    args.owner.type !== 'project' ||
    args.owner.id !== ANY_PROJECT
  ) {
    return policyOwnerRoot(args.owner);
  }
  const projectId = projectOfTopPattern(args.pattern);
  return typeof projectId === 'string' && isSrnId(projectId)
    ? projectSrn({ projectId })
    : undefined;
};

/**
 * Whether an `Allow` pattern stays within its owner's reach: a project's
 * subtree or another project's shareable resource, an organization's subtree
 * or any project (its members, read live), or anything for the top level.
 */
const patternWithinReach = (args: {
  pattern: string;
  owner: PolicyOwner;
}): boolean => {
  const { pattern, owner } = args;
  if (pattern === '*') return true;
  const root = ownerRootFor({ owner, pattern });
  if (root === null) return true;
  if (root !== undefined && covers(root, pattern)) return true;
  if (owner !== 'top' && owner.type === 'organization') {
    return covers(EVERY_PROJECT_PATTERN, pattern);
  }
  return listShareableSrnTypes().some((type) => {
    return covers(`${EVERY_PROJECT_PATTERN}/${type}`, pattern);
  });
};

/** Every `Allow` resource pattern of `document` beyond its owner's reach. */
export const findAllowResourcesOutsideReach = (args: {
  document: PolicyDocument;
  owner: PolicyOwner;
}): string[] => {
  return args.document.statement.flatMap((statement) => {
    if (statement.effect !== 'Allow') return [];
    return (statement.resource ?? []).filter((pattern) => {
      return !patternWithinReach({ pattern, owner: args.owner });
    });
  });
};

/** The projects one policy's `Allow`s act in; `undefined` for any. */
const projectsOfPolicy = (policy: OwnedPolicy): string[] | undefined => {
  const allows = policy.document.statement.filter((statement) => {
    return statement.effect === 'Allow';
  });
  if (allows.length === 0) return [];
  const { owner } = policy;
  if (owner !== 'top') {
    return owner.type === 'project' ? [owner.id] : undefined;
  }
  const ids: string[] = [];
  for (const statement of allows) {
    for (const pattern of statement.resource ?? ['*']) {
      const id = projectOfTopPattern(pattern);
      if (id === undefined) return undefined;
      if (id !== null) ids.push(id);
    }
  }
  return ids;
};

/**
 * The distinct projects the `Allow`s of `policies` act in, by owner reach;
 * `undefined` when one may act in any project, which only a check resolves.
 */
export const extractProjectIdsFromPolicies = (
  policies: OwnedPolicy[]
): string[] | undefined => {
  const projectIds = new Set<string>();
  for (const policy of policies) {
    const ids = projectsOfPolicy(policy);
    if (ids === undefined) return undefined;
    for (const id of ids) projectIds.add(id);
  }
  return [...projectIds];
};

/**
 * Whether every set has an `Allow` reaching one of `names` within its
 * owner's reach: a request must satisfy each set, so it concerns only what
 * they all reach. No set concerns nothing.
 */
const policySetsReach = (args: {
  sets: PolicySets;
  name: string;
  links: readonly SrnLink[];
}): boolean => {
  if (args.sets.length === 0) return false;
  const chain = { name: args.name, links: args.links, tagBags: [] };
  const names = [
    args.name,
    ...args.links.map((link) => {
      return link.ancestor;
    }),
  ];
  const reaches = (pattern: string): boolean => {
    return names.some((name) => {
      return (
        pattern === '*' ||
        (srnPatternError(pattern) === null &&
          srnPatternsOverlap({ a: pattern, b: name }))
      );
    });
  };
  return args.sets.every((policies) => {
    return policies.some(({ owner, document }) => {
      if (!withinReach({ owner, chain, action: '*' })) return false;
      return document.statement.some((statement) => {
        return (
          statement.effect === 'Allow' &&
          (statement.resource ?? ['*']).some(reaches)
        );
      });
    });
  });
};

/** Whether every set has an `Allow` reaching into the project. */
export const policySetsConcernProject = (args: {
  sets: PolicySets;
  projectPublicId: string;
  links: readonly SrnLink[];
}): boolean => {
  return policySetsReach({
    sets: args.sets,
    name: projectSrn({ projectId: args.projectPublicId }),
    links: args.links,
  });
};

/** Whether every set has an `Allow` reaching into the organization. */
export const policySetsConcernOrganization = (args: {
  sets: PolicySets;
  organizationPublicId: string;
}): boolean => {
  return policySetsReach({
    sets: args.sets,
    name: organizationSrn({ organizationId: args.organizationPublicId }),
    links: [],
  });
};

/** The project a name sits in, `undefined` for one outside every project. */
export const projectOfName = (name: string): string | undefined => {
  const parsed = parseSrn(name);
  if (!parsed.ok) return undefined;
  if (parsed.value.kind === 'alias') return parsed.value.rootId;
  const [root] = parsed.value.steps;
  return root.type === 'project' ? root.id : undefined;
};
