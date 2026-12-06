import { globCovers, globOverlaps, matchGlob } from '@ttoss/iam';
import createDebug from 'debug';

import { db } from '../db';
import { DomainError } from '../errors';
import type {
  Condition,
  OwnedPolicy,
  PolicyDocument,
  PolicyOwner,
  PolicySets,
  Statement,
} from './iam';
import { type StoredPolicy, storedPolicyOwner } from './organizationPolicies';
import {
  EVERY_PROJECT,
  POLICY_CARRIERS,
  type PolicyCarrier,
  type PolicyCarrierName,
} from './policyCarriers';
import { srnPatternCovers, srnPatternError, srnPatternsOverlap } from './srn';
import { policyOwnerRoot } from './srnEvaluation';
import { projectSrn } from './srnNames';

const log = createDebug('naturali-engine:policyGrantCoverage');

/** Each organization's member projects, read when the policy is written. */
export type GroupMembers = ReadonlyMap<string, readonly string[]>;

const PROJECT_PREFIX = 'srn:project/';

/**
 * A pattern rooted at a project glob, re-rooted at each of `projects` it
 * matches; `null` when it is not rooted at a project.
 */
const rerootAtProjects = (args: {
  pattern: string;
  projects: readonly string[];
}): string[] | null => {
  if (!args.pattern.startsWith(PROJECT_PREFIX)) return null;
  const [segment, ...rest] = args.pattern
    .slice(PROJECT_PREFIX.length)
    .split('/');
  if (segment === '**') return null;
  return args.projects
    .filter((project) => {
      return matchGlob({ pattern: segment, value: project });
    })
    .map((project) => {
      return [projectSrn({ projectId: project }), ...rest].join('/');
    });
};

/**
 * The patterns an `Allow` resource reaches within its owner's reach, with
 * membership read at write time; `*` reads as the reach itself. A pattern
 * beyond the reach stays as written, so covering it asks the most.
 */
const reachPatterns = (args: {
  pattern: string;
  owner: PolicyOwner;
  members: GroupMembers;
}): string[] => {
  const { pattern, owner } = args;
  if (owner === 'top') return [pattern];
  const root = policyOwnerRoot(owner) ?? pattern;
  if (owner.type === 'project') return pattern === '*' ? [root] : [pattern];
  const projects = args.members.get(owner.id) ?? [];
  if (pattern === '*') {
    return [
      root,
      ...projects.map((projectId) => {
        return projectSrn({ projectId });
      }),
    ];
  }
  return rerootAtProjects({ pattern, projects }) ?? [pattern];
};

/**
 * A granted pattern as it reaches inside the project its carrier acts in: a
 * pattern naming another project reaches nothing there. In `EVERY_PROJECT` it
 * reaches as its owner allows.
 */
const withinCarrierProject = (args: {
  pattern: string;
  projectPublicId: string;
}): string[] => {
  const { pattern, projectPublicId } = args;
  if (projectPublicId === EVERY_PROJECT) return [pattern];
  if (pattern === '*') return [projectSrn({ projectId: projectPublicId })];
  return (
    rerootAtProjects({ pattern, projects: [projectPublicId] }) ?? [pattern]
  );
};

const canonicalCondition = (condition: Condition | undefined): string => {
  if (!condition) return '';
  const operators = Object.keys(condition).sort() as (keyof Condition)[];
  return JSON.stringify(
    operators.map((operator) => {
      const block = condition[operator] ?? {};
      return [
        operator,
        Object.keys(block)
          .sort()
          .map((key) => {
            return [key, block[key]];
          }),
      ];
    })
  );
};

const patternsOverlap = (a: string, b: string): boolean => {
  if (a === '*' || b === '*') return true;
  if (srnPatternError(a) || srnPatternError(b)) return false;
  return srnPatternsOverlap({ a, b });
};

const patternCovers = (outer: string, inner: string): boolean => {
  if (outer !== '*' && srnPatternError(outer)) return false;
  if (inner !== '*' && srnPatternError(inner)) return false;
  return srnPatternCovers({ outer, inner });
};

/**
 * A writer Allow covers a grant only unconditioned or under the very
 * condition the grant carries, and only within its own owner's reach; any
 * overlapping writer Deny, conditioned or not, leaves the grant uncovered.
 */
const setCovers = (args: {
  policies: OwnedPolicy[];
  grant: PolicyGrant;
  members: GroupMembers;
}): boolean => {
  const { action, resource, condition } = args.grant;
  const statements = args.policies.flatMap(({ owner, document }) => {
    return document.statement.map((statement) => {
      return { owner, statement };
    });
  });
  const denied = statements.some(({ statement }) => {
    return (
      statement.effect === 'Deny' &&
      statement.action.some((pattern) => {
        return globOverlaps({ a: pattern, b: action });
      }) &&
      (statement.resource ?? ['*']).some((pattern) => {
        return patternsOverlap(pattern, resource);
      })
    );
  });
  if (denied) return false;
  return statements.some(({ owner, statement }) => {
    const statementCondition = canonicalCondition(statement.condition);
    return (
      statement.effect === 'Allow' &&
      (statementCondition === '' || statementCondition === condition) &&
      statement.action.some((pattern) => {
        return globCovers({ outer: pattern, inner: action });
      }) &&
      (statement.resource ?? ['*']).some((pattern) => {
        return reachPatterns({ pattern, owner, members: args.members }).some(
          (reached) => {
            return patternCovers(reached, resource);
          }
        );
      })
    );
  });
};

export type UngrantedGrant = {
  policy_id: string;
  statement: number;
  action: string;
  resource: string;
};

type PolicyGrant = UngrantedGrant & { condition: string };

export type GrantedPolicy = {
  policyId: string;
  owner: PolicyOwner;
  document: PolicyDocument;
};

/** Each action-resource pair one Allow statement grants where its carrier acts. */
const statementGrants = (args: {
  policy: GrantedPolicy;
  index: number;
  statement: Statement;
  projectPublicId: string;
  members: GroupMembers;
}): PolicyGrant[] => {
  const { policy, index, statement, projectPublicId, members } = args;
  if (statement.effect !== 'Allow') return [];
  const condition = canonicalCondition(statement.condition);
  const resources = (statement.resource ?? ['*']).flatMap((pattern) => {
    return reachPatterns({ pattern, owner: policy.owner, members }).flatMap(
      (reached) => {
        return withinCarrierProject({ pattern: reached, projectPublicId });
      }
    );
  });
  return statement.action.flatMap((action) => {
    return [...new Set(resources)].map((resource) => {
      return {
        policy_id: policy.policyId,
        statement: index,
        action,
        resource,
        condition,
      };
    });
  });
};

/**
 * Every grant of `policies`, read inside `projectPublicId`, that some policy
 * set of the writer does not hold. A writer with no set holds nothing.
 */
export const findUncoveredGrants = (args: {
  writerSets: PolicySets;
  policies: GrantedPolicy[];
  projectPublicId: string;
  members: GroupMembers;
}): UngrantedGrant[] => {
  const grants = args.policies.flatMap((policy) => {
    return policy.document.statement.flatMap((statement, index) => {
      return statementGrants({ ...args, policy, index, statement });
    });
  });
  return grants
    .filter((grant) => {
      return (
        args.writerSets.length === 0 ||
        !args.writerSets.every((policies) => {
          return setCovers({ policies, grant, members: args.members });
        })
      );
    })
    .map(({ condition: _condition, ...ungranted }) => {
      return ungranted;
    });
};

/** The member projects of every organization owning one of `owners`. */
const loadGroupMembers = async (
  owners: readonly PolicyOwner[]
): Promise<GroupMembers> => {
  const groups = [
    ...new Set(
      owners.flatMap((owner) => {
        return owner !== 'top' && owner.type === 'organization'
          ? [owner.id]
          : [];
      })
    ),
  ];
  if (groups.length === 0) return new Map();
  const projects = await db.Project.findAll({
    attributes: ['publicId'],
    include: [
      {
        model: db.Organization,
        as: 'organization',
        attributes: ['publicId'],
        where: { publicId: groups },
      },
    ],
    order: [['id', 'ASC']],
  });
  const members = new Map<string, string[]>();
  for (const project of projects) {
    const group = project.organization?.publicId as string;
    members.set(group, [
      ...(members.get(group) ?? []),
      project.publicId as string,
    ]);
  }
  return members;
};

/**
 * Whether every set allows `action` on every name the `resource` pattern
 * reaches, read as a writer's hold on a grant is: no set allows nothing.
 */
export const policySetsCoverPattern = async (args: {
  sets: PolicySets;
  action: string;
  resource: string;
}): Promise<boolean> => {
  if (args.sets.length === 0) return false;
  const members = await loadGroupMembers(
    args.sets.flat().map(({ owner }) => {
      return owner;
    })
  );
  const grant: PolicyGrant = {
    policy_id: '',
    statement: 0,
    action: args.action,
    resource: args.resource,
    condition: '',
  };
  return args.sets.every((policies) => {
    return setCovers({ policies, grant, members });
  });
};

export type GetWriterPolicies = (
  projectPublicId: string
) => Promise<PolicySets>;

const assertCovered = async (args: {
  getPolicies: GetWriterPolicies;
  policies: GrantedPolicy[];
  projectPublicId: string;
}): Promise<void> => {
  const writerSets = await args.getPolicies(args.projectPublicId);
  const members = await loadGroupMembers([
    ...args.policies.map(({ owner }) => {
      return owner;
    }),
    ...writerSets.flat().map(({ owner }) => {
      return owner;
    }),
  ]);
  const ungranted = findUncoveredGrants({ ...args, writerSets, members });
  if (ungranted.length === 0) return;
  log(
    'assertCovered: refused project=%s ungranted=%o',
    args.projectPublicId,
    ungranted
  );
  throw new DomainError(
    'POLICY_GRANT_NOT_HELD',
    'The policy grants permissions the caller does not hold.',
    { ungranted }
  );
};

/** A project policy reaches only its own project, wherever it is attached. */
const scopeOf = (args: { actsIn: string; policy: GrantedPolicy }): string => {
  return args.actsIn === EVERY_PROJECT &&
    args.policy.owner !== 'top' &&
    args.policy.owner.type === 'project'
    ? args.policy.owner.id
    : args.actsIn;
};

/**
 * Each scope's policies against the writer's sets for that scope; a writer
 * confined to one project holds nothing in `EVERY_PROJECT`.
 */
const assertCoveredIn = async (args: {
  getPolicies: GetWriterPolicies;
  actsIn: string[];
  policies: GrantedPolicy[];
}): Promise<void> => {
  const byScope = new Map<string, GrantedPolicy[]>();
  for (const actsIn of args.actsIn) {
    for (const policy of args.policies) {
      const scope = scopeOf({ actsIn, policy });
      byScope.set(scope, [...(byScope.get(scope) ?? []), policy]);
    }
  }
  for (const [projectPublicId, policies] of byScope) {
    await assertCovered({
      getPolicies: args.getPolicies,
      projectPublicId,
      policies,
    });
  }
};

const loadGrantedPolicies = async (
  policyIds: number[]
): Promise<GrantedPolicy[]> => {
  const rows = await db.Policy.findAll({
    where: { id: policyIds },
    include: [
      { model: db.Project, as: 'project', attributes: ['publicId'] },
      { model: db.Organization, as: 'organization', attributes: ['publicId'] },
    ],
  });
  return rows.map((row) => {
    return {
      policyId: row.publicId as string,
      owner: storedPolicyOwner(row as StoredPolicy),
      document: row.document as PolicyDocument,
    };
  });
};

/**
 * The one check every attach of policies to a carrier goes through, answered
 * by the carrier's `POLICY_CARRIERS` entry. `actsIn` is the carrier's project
 * public id, or `EVERY_PROJECT`.
 */
export const assertWriterMayAttach = async (args: {
  carrier: PolicyCarrierName;
  getPolicies: GetWriterPolicies;
  actsIn: string;
  policyIds: number[];
}): Promise<void> => {
  log(
    'assertWriterMayAttach: carrier=%s actsIn=%s policyIds=%o',
    args.carrier,
    args.actsIn,
    args.policyIds
  );
  const carrier: PolicyCarrier = POLICY_CARRIERS[args.carrier];
  if (carrier.attach === 'bounded_by_owner' || args.policyIds.length === 0) {
    return;
  }
  await assertCoveredIn({
    getPolicies: args.getPolicies,
    actsIn: [args.actsIn],
    policies: await loadGrantedPolicies(args.policyIds),
  });
};

/**
 * The one check every policy edit goes through: editing a policy a carrier
 * names attaches the new document again, wherever each carrier acts.
 */
export const assertWriterHoldsAttachedEdit = async (args: {
  getPolicies: GetWriterPolicies;
  policy: {
    id: number;
    publicId: string;
    projectPublicId: string | null;
    organizationPublicId: string | null;
  };
  document: PolicyDocument;
}): Promise<void> => {
  log('assertWriterHoldsAttachedEdit: policy=%s', args.policy.publicId);
  const carriers: PolicyCarrier[] = Object.values(POLICY_CARRIERS);
  const actsIn = await Promise.all(
    carriers.map((carrier) => {
      return carrier.actsIn(args.policy);
    })
  );
  const { projectPublicId, organizationPublicId } = args.policy;
  await assertCoveredIn({
    getPolicies: args.getPolicies,
    actsIn: [...new Set(actsIn.flat())],
    policies: [
      {
        policyId: args.policy.publicId,
        owner: storedPolicyOwner({
          document: args.document,
          project: projectPublicId ? { publicId: projectPublicId } : null,
          organization: organizationPublicId
            ? { publicId: organizationPublicId }
            : null,
        }),
        document: args.document,
      },
    ],
  });
};
