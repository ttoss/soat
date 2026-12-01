import type { AuthUser, Context } from '../Context';
import type { DeniedPrincipal } from '../lib/authorizationDenial';
import {
  ownedBy,
  pinnedOwner,
  type PolicyDocument,
  type PolicyOwner,
  type PolicySets,
} from '../lib/iam';
import {
  createPolicySetsIsAllowed,
  type LabeledPolicySets,
  type LoadSrnLinks,
  policyGroupsAllow,
  unlabelPolicySets,
  wrapIsAllowed,
} from '../lib/permissions';
import {
  type CheckScope,
  loadProjectGroupCap,
  loadSrnLinks,
} from '../lib/projectGroupAuthority';
import { loadShareLinks } from '../lib/shareLinks';
import type { SrnLink } from '../lib/srnEvaluation';
import { buildRequestTagContext } from '../lib/tags';
import { resolveReachableProjectIds } from './authProjectResolvers';

/**
 * What one grant or cap allows, always stated: `policies` loads per check, so
 * a revoked policy takes effect on the next one, and a load that yields no set
 * allows nothing. `pinned` owns the documents the credential carries itself.
 */
export type Bound =
  | { allows: 'everything' }
  | { allows: 'nothing' }
  | {
      allows: 'policies';
      load: (pinned: PolicyOwner) => Promise<PolicySets>;
    };

export const EVERYTHING: Bound = { allows: 'everything' };
export const NOTHING: Bound = { allows: 'nothing' };

/**
 * A bound over documents the credential carries itself, owned by its pinned
 * scope: an empty list allows nothing.
 */
export const docsBound = (docs: PolicyDocument[]): Bound => {
  return docs.length === 0
    ? NOTHING
    : {
        allows: 'policies',
        load: async (pinned) => {
          return [ownedBy({ owner: pinned, documents: docs })];
        },
      };
};

/**
 * Who holds the request's grant: a `user` (the credential's owner), or a
 * `resource` acting under its own `policy_ids` (a trigger).
 */
export type Grant = {
  principal: DeniedPrincipal;
  holder: 'user' | 'resource';
  bound: Bound;
};

/**
 * What narrows the grant: the presenting key's own `policy_ids`
 * (`key_policies`), or anything else (`other`: an OAuth scope, an IAM
 * token, an On-Behalf-Of assertion, a token's acting key).
 */
export type Cap = {
  principal: DeniedPrincipal;
  kind: 'key_policies' | 'other';
  bound: Bound;
};

/**
 * A credential's authority, as each kind states it: grant ∩ caps, pinned.
 * `replayed` marks stored work running it again, which mints no durable
 * credential.
 */
export type AuthorityTerms = {
  pinned: string | null;
  grant: Grant;
  caps: Cap[];
  replayed: boolean;
};

export type Authority = Pick<
  AuthUser,
  | 'isAllowed'
  | 'getPolicies'
  | 'getLabeledPolicies'
  | 'resolveProjectIds'
  | 'unrestricted'
  | 'operator'
  | 'narrowing'
  | 'declareRequestTags'
  | 'isAllowedOnProjectGroup'
  | 'getProjectGroupPolicies'
  | 'getSrnLinks'
>;

const ADMIN_WILDCARD_POLICY = {
  owner: { kind: 'top' },
  document: { statement: [{ effect: 'Allow', action: ['*'] }] },
} as const satisfies PolicySets[number][number];

const NOTHING_SETS: PolicySets = [[]];

export const boundSets = async (args: {
  bound: Bound;
  pinned: PolicyOwner;
}): Promise<PolicySets> => {
  const { bound } = args;
  if (bound.allows === 'everything') return [[ADMIN_WILDCARD_POLICY]];
  if (bound.allows === 'nothing') return NOTHING_SETS;
  const sets = await bound.load(args.pinned);
  return sets.length === 0 ? NOTHING_SETS : sets;
};

/**
 * The sets every check and list filter reads: the grant's, then each cap that
 * narrows. Never empty: the grant always contributes a set.
 */
const termsSets = async (terms: AuthorityTerms): Promise<LabeledPolicySets> => {
  const caps = terms.caps.filter((cap) => {
    return cap.bound.allows !== 'everything';
  });
  const pinned = pinnedOwner(terms.pinned);
  return Promise.all(
    [terms.grant, ...caps].map(async ({ principal, bound }) => {
      return { principal, sets: await boundSets({ bound, pinned }) };
    })
  );
};

const uncapped = (terms: AuthorityTerms): boolean => {
  return terms.caps.every((cap) => {
    return cap.bound.allows === 'everything';
  });
};

/**
 * What narrows the grant: nothing, only the presenting key's own `policy_ids`,
 * or anything beyond them. Replayed work, a resource's grant in place of the
 * user's, and a cap of kind `other` whatever it allows, are beyond them.
 */
const narrowingOf = (terms: AuthorityTerms): AuthUser['narrowing'] => {
  if (
    terms.replayed ||
    terms.grant.holder !== 'user' ||
    terms.caps.some((cap) => {
      return cap.kind === 'other';
    })
  ) {
    return 'beyond_key';
  }
  return uncapped(terms) ? 'none' : 'key_policies';
};

/**
 * The attached policies of the project group a check lands in, as one more set every
 * check there must satisfy; none for the operator, whose grant no project group caps.
 * Read once per request and scope.
 */
const createProjectGroupCaps = (args: {
  operator: boolean;
}): ((scope: CheckScope) => Promise<LabeledPolicySets>) => {
  const loaded = new Map<string, Promise<LabeledPolicySets>>();
  return (scope) => {
    if (args.operator) return Promise.resolve([]);
    const key =
      'projectGroup' in scope
        ? `project-group:${scope.projectGroup}`
        : scope.project;
    let sets = loaded.get(key);
    if (!sets) {
      sets = loadProjectGroupCap({ scope }).then((cap) => {
        return cap
          ? [
              {
                principal: {
                  type: 'project_group' as const,
                  id: cap.projectGroup,
                },
                sets: [cap.policies],
              },
            ]
          : [];
      });
      loaded.set(key, sets);
    }
    return sets;
  };
};

const memoize = (
  load: (key: string) => Promise<SrnLink[]>
): ((key: string) => Promise<SrnLink[]>) => {
  const loaded = new Map<string, Promise<SrnLink[]>>();
  return (key) => {
    let links = loaded.get(key);
    if (!links) {
      links = load(key);
      loaded.set(key, links);
    }
    return links;
  };
};

/**
 * The live links of the names a request checks, read once per request: a
 * project moving between groups is an operator action, not one mid-request.
 * A check also reaches a resource through a share its acting project accepted.
 */
const createLinkLoaders = (): {
  groupLinks: (name: string) => Promise<SrnLink[]>;
  checkLinks: LoadSrnLinks;
} => {
  const groupLinks = memoize(loadSrnLinks);
  const shareLinks = new Map<string, Promise<SrnLink[]>>();
  return {
    groupLinks,
    checkLinks: async ({ name, actingProjectPublicId }) => {
      if (actingProjectPublicId === undefined) return groupLinks(name);
      const key = `${actingProjectPublicId}\n${name}`;
      let shared = shareLinks.get(key);
      if (!shared) {
        shared = loadShareLinks({
          name,
          actingProjectPublicId,
          loadLinks: groupLinks,
        });
        shareLinks.set(key, shared);
      }
      const [own, links] = await Promise.all([groupLinks(name), shared]);
      return [...own, ...links];
    },
  };
};

/**
 * What a caller holds on a project group's own resources: the sets every check
 * there reads, none for a credential pinned to a project.
 */
const buildProjectGroupChecks = (args: {
  pinned: string | null;
  getSets: (scope: CheckScope) => Promise<LabeledPolicySets>;
  requestTagContext: Record<string, string>;
}): Pick<Authority, 'getProjectGroupPolicies' | 'isAllowedOnProjectGroup'> => {
  const groupSets = async (projectGroup: string) => {
    return args.pinned === null ? args.getSets({ projectGroup }) : null;
  };
  return {
    getProjectGroupPolicies: async (projectGroupPublicId) => {
      const sets = await groupSets(projectGroupPublicId);
      return sets ? unlabelPolicySets(sets) : NOTHING_SETS;
    },
    isAllowedOnProjectGroup: async (check) => {
      const groups = await groupSets(check.projectGroupPublicId);
      if (!groups) return false;
      return policyGroupsAllow({
        groups,
        chain: { name: check.resource, links: [], tagBags: [] },
        action: check.action,
        context: { ...args.requestTagContext },
      });
    },
  };
};

/**
 * A request's effective authority: its grant ∩ every cap, inside the pinned
 * project, ∩ the attached policies of the project group the check lands in. Each credential kind and each narrowing states its terms here, and
 * checks, list filters, project resolution and key creation read one answer.
 */
export const buildAuthority = (args: {
  terms: AuthorityTerms;
  db: Context['db'];
}): Authority => {
  const { terms, db } = args;
  const operator = terms.grant.bound.allows === 'everything';
  const unrestricted = operator && terms.pinned === null && uncapped(terms);
  const projectGroupCaps = createProjectGroupCaps({ operator });
  const getSets = async (scope: CheckScope) => {
    const [own, group] = await Promise.all([
      termsSets(terms),
      projectGroupCaps(scope),
    ]);
    return [...own, ...group];
  };
  const { groupLinks: getSrnLinks, checkLinks } = createLinkLoaders();
  const checkPolicies = createPolicySetsIsAllowed({
    projectPublicId: terms.pinned ?? undefined,
    getSets: (project) => {
      return getSets({ project });
    },
    loadLinks: checkLinks,
  });
  // The tags this request writes, as `iam:RequestTag/<key>`: one request per
  // authority, so every check it makes reads them, the project probe of a
  // create included.
  const requestTagContext: Record<string, string> = {};
  const isAllowed = wrapIsAllowed({
    isAllowed: checkPolicies,
    around: (check: Parameters<typeof checkPolicies>[0]) => {
      return checkPolicies({
        ...check,
        context: { ...requestTagContext, ...check.context },
      });
    },
  });
  const getLabeledPolicies = async (
    projectPublicId: string
  ): Promise<LabeledPolicySets> => {
    if (terms.pinned !== null && projectPublicId !== terms.pinned) {
      return [{ principal: terms.grant.principal, sets: NOTHING_SETS }];
    }
    return getSets({ project: projectPublicId });
  };
  return {
    isAllowed,
    getLabeledPolicies,
    getPolicies: async (projectPublicId) => {
      return unlabelPolicySets(await getLabeledPolicies(projectPublicId));
    },
    resolveProjectIds: (req) => {
      return resolveReachableProjectIds({
        ...req,
        pinned: terms.pinned,
        unrestricted,
        grantSets: async () => {
          return boundSets({
            bound: terms.grant.bound,
            pinned: pinnedOwner(terms.pinned),
          });
        },
        isAllowed,
        db,
      });
    },
    ...buildProjectGroupChecks({
      pinned: terms.pinned,
      getSets,
      requestTagContext,
    }),
    getSrnLinks,
    unrestricted,
    operator,
    narrowing: narrowingOf(terms),
    declareRequestTags: (tags) => {
      Object.assign(requestTagContext, buildRequestTagContext(tags));
    },
  };
};
