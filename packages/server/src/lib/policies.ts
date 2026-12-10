import {
  generatePublicId,
  PUBLIC_ID_PREFIXES,
} from '@naturali/engine-postgresdb';
import createDebug from 'debug';

import { db } from '../db';
import { DomainError, notFound } from '../errors';
import type { Transaction } from './dbTransaction';
import type { PolicyDocument } from './iam';
import { validatePolicyDocument } from './iam';
import { validateOrganizationPolicyDocument } from './organizationPolicies';
import { emptyPage, paginatedList } from './pagination';
import { findPolicyDependents, revokePolicyDependents } from './policyCarriers';
import { assertMayWriteDenial } from './policyDenial';
import {
  assertWriterHoldsAttachedEdit,
  type GetWriterPolicies,
} from './policyGrantCoverage';
import { validateProjectPolicyDocument } from './projectPolicyValidation';
import { projectScopeWhere } from './projectScope';
import type { ResourceScope } from './resourceAccessor';
import { bindingRoot, resourceSrn } from './srnNames';

const log = createDebug('naturali-engine:policies');

const MAX_DEPENDENT_SAMPLE = 5;

type PolicyRow = InstanceType<(typeof db)['Policy']>;

/** The project a policy belongs to, or `null` for a global one. */
type PolicyProject = { id: number; publicId: string } | null;

/** An organization's database and public ids. */
type PolicyGroupRef = { id: number; publicId: string };

const projectInclude = () => {
  return [
    { model: db.Project, as: 'project', attributes: ['publicId'] },
    { model: db.Organization, as: 'organization', attributes: ['publicId'] },
  ];
};

/**
 * A project policy grants only on its own project's resources, and a project
 * organization policy only on its organization's and its projects', so attaching
 * either anywhere reaches no further.
 */
const validatePolicy = async (args: {
  document: PolicyDocument;
  project: PolicyProject;
  organization: PolicyGroupRef | null;
}): Promise<{ valid: boolean; errors: string[] }> => {
  if (args.organization) {
    const errors = validateOrganizationPolicyDocument({
      document: args.document,
      organizationPublicId: args.organization.publicId,
    });
    return { valid: errors.length === 0, errors };
  }
  if (args.project) {
    const errors = validateProjectPolicyDocument({
      document: args.document,
      projectPublicId: args.project.publicId,
    });
    return { valid: errors.length === 0, errors };
  }
  return validatePolicyDocument(args.document);
};

/** The project or organization a stored policy belongs to. */
const ownerOf = (
  policy: PolicyRow
): { project: PolicyProject; organization: PolicyGroupRef | null } => {
  return {
    project:
      policy.projectId !== null && policy.project
        ? { id: policy.projectId, publicId: policy.project.publicId }
        : null,
    organization:
      policy.organizationId !== null && policy.organization
        ? { id: policy.organizationId, publicId: policy.organization.publicId }
        : null,
  };
};

export const mapPolicy = (policy: PolicyRow) => {
  return {
    id: policy.publicId,
    srn: resourceSrn({
      type: 'policy',
      id: policy.publicId,
      root: bindingRoot({
        projectId: policy.project?.publicId,
        organizationId: policy.organization?.publicId,
      }),
    }),
    project_id: policy.project?.publicId ?? null,
    organization_id: policy.organization?.publicId ?? null,
    name: policy.name,
    description: policy.description,
    document: policy.document as PolicyDocument | undefined,
    published: policy.published,
    created_at: policy.createdAt,
    updated_at: policy.updatedAt,
  };
};

/**
 * The policies a listing spans: every one, or the global ones, only the
 * published when `publishedOnly`.
 */
type PolicyListScope =
  { owner: 'any' } | { owner: 'global'; publishedOnly: boolean };

/** A listing's owner filter: the global policies, an organization's, or projects'. */
const ownerWhere = (args: {
  scope: PolicyListScope;
  projectIds?: number[];
  organizationId?: number;
}): Record<string, unknown> => {
  if (args.scope.owner === 'global') {
    return {
      projectId: null,
      organizationId: null,
      ...(args.scope.publishedOnly ? { published: true } : {}),
    };
  }
  return args.organizationId === undefined
    ? projectScopeWhere({ projectIds: args.projectIds })
    : { organizationId: args.organizationId };
};

/**
 * The listing's `where`, or `null` when a filter matches nothing. An unknown
 * user, or one with no policies, matches nothing. `projectIds` narrows it to
 * those projects' policies, `organizationId` to that organization's and
 * scope `global` to the global ones; none lists every policy.
 */
const listWhere = async (args: {
  scope: PolicyListScope;
  userId?: string;
  projectIds?: number[];
  organizationId?: number;
}): Promise<Record<string, unknown> | null> => {
  if (args.projectIds?.length === 0) return null;
  const where = ownerWhere(args);
  if (args.userId !== undefined) {
    const user = await db.User.findOne({ where: { publicId: args.userId } });
    const policyIds = user?.policyIds ?? [];
    if (policyIds.length === 0) return null;
    where.publicId = policyIds;
  }
  return where;
};

export const listPolicies = async (args: {
  scope: PolicyListScope;
  userId?: string;
  projectIds?: number[];
  organizationId?: number;
  limit?: number;
  cursor?: string;
}) => {
  log('listPolicies: projectIds=%o', args.projectIds);
  const where = await listWhere(args);
  if (where === null) return emptyPage(args);

  return paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: {
      ...args.scope,
      userId: args.userId,
      projectIds: args.projectIds,
      organizationId: args.organizationId,
    },
    where: Object.keys(where).length > 0 ? where : undefined,
    order: [['createdAt', 'ASC']],
    query: ({ where: pageWhere, limit, order }) => {
      return db.Policy.findAll({
        where: pageWhere,
        order,
        limit,
        include: projectInclude(),
      });
    },
    map: (p: PolicyRow) => {
      return mapPolicy(p);
    },
  });
};

/**
 * Where a policy lives, for the route to authorize against before acting on
 * it: an organization's, a project's (`scope`), or global (`scope` `null`,
 * with whether it is published); `null` overall names nothing.
 */
export const findPolicyScope = async (args: {
  policyId: string;
}): Promise<
  | { scope: ResourceScope }
  | { scope: null; published: boolean }
  | { organizationPublicId: string }
  | null
> => {
  const policy = await db.Policy.findOne({
    where: { publicId: args.policyId },
    include: projectInclude(),
  });
  if (!policy) return null;
  if (policy.organization) {
    return { organizationPublicId: policy.organization.publicId };
  }
  if (policy.projectId === null || !policy.project) {
    return { scope: null, published: policy.published };
  }
  return {
    scope: {
      projectId: policy.projectId,
      projectPublicId: policy.project.publicId,
      tags: null,
    },
  };
};

/**
 * The `published` a write leaves: the one it names, on a global policy only,
 * else `current`.
 */
const publishedOf = (args: {
  published: boolean | undefined;
  current: boolean;
  owner: { project: PolicyProject; organization: PolicyGroupRef | null };
}): boolean => {
  if (args.published === undefined) return args.current;
  if (args.owner.project !== null || args.owner.organization !== null) {
    throw new DomainError(
      'VALIDATION_FAILED',
      'published is set only on a global policy.',
      { field: 'published' }
    );
  }
  return args.published;
};

export const createPolicy = async (args: {
  name?: string;
  description?: string;
  document: PolicyDocument;
  /** Omit with `organization` for a global policy. */
  project?: { id: number; publicId: string };
  /** The organization an organization policy belongs to; never with `project`. */
  organization?: PolicyGroupRef;
  /** Whether a global policy is published; refused on any other. */
  published?: boolean;
  /** Whether the writer may write a statement `denial`. */
  writerUnrestricted: boolean;
}): Promise<
  ReturnType<typeof mapPolicy> | { invalid: true; errors: string[] }
> => {
  const owner = {
    project: args.project ?? null,
    organization: args.organization ?? null,
  };
  log('createPolicy: owner=%o', owner);
  assertMayWriteDenial(args);
  const published = publishedOf({
    published: args.published,
    current: false,
    owner,
  });
  const validation = await validatePolicy({
    document: args.document,
    ...owner,
  });
  if (!validation.valid) {
    return { invalid: true, errors: validation.errors };
  }

  const policy = await db.Policy.create({
    publicId: generatePublicId(PUBLIC_ID_PREFIXES.policy),
    projectId: owner.project?.id ?? null,
    organizationId: owner.organization?.id ?? null,
    name: args.name ?? null,
    description: args.description ?? null,
    document: args.document as object,
    published,
  });
  await policy.reload({ include: projectInclude() });

  return mapPolicy(policy);
};

export const updatePolicy = async (args: {
  policyId: string;
  name?: string;
  description?: string;
  document: PolicyDocument;
  /** Whether a global policy is published; refused on any other. */
  published?: boolean;
  /** The writer's policy sets, which must hold the edit where it is attached. */
  writerPolicies: GetWriterPolicies;
  /** Whether the writer may write a statement `denial`. */
  writerUnrestricted: boolean;
}): Promise<
  ReturnType<typeof mapPolicy> | { invalid: true; errors: string[] }
> => {
  assertMayWriteDenial(args);
  const structural = await validatePolicy({
    document: args.document,
    project: null,
    organization: null,
  });
  if (!structural.valid) {
    return { invalid: true, errors: structural.errors };
  }

  const policy = await db.Policy.findOne({
    where: { publicId: args.policyId },
    include: projectInclude(),
  });
  if (!policy) {
    throw notFound({ noun: 'Policy', id: args.policyId });
  }
  const owner = ownerOf(policy);
  const published = publishedOf({
    published: args.published,
    current: policy.published,
    owner,
  });
  const validation = await validatePolicy({
    document: args.document,
    ...owner,
  });
  if (!validation.valid) {
    return { invalid: true, errors: validation.errors };
  }
  await assertWriterHoldsAttachedEdit({
    getPolicies: args.writerPolicies,
    policy: {
      id: policy.id as number,
      publicId: args.policyId,
      projectPublicId: owner.project?.publicId ?? null,
      organizationPublicId: owner.organization?.publicId ?? null,
    },
    document: args.document,
  });

  await policy.update({
    name: args.name ?? policy.name,
    description: args.description ?? policy.description,
    document: args.document as object,
    published,
  });

  return mapPolicy(policy);
};

export const deletePolicy = async (args: {
  policyId: string;
}): Promise<void> => {
  const policy = await db.Policy.findOne({
    where: { publicId: args.policyId },
  });
  if (!policy) {
    throw notFound({ noun: 'Policy', id: args.policyId });
  }

  const dependents = await findPolicyDependents({
    policyPublicId: args.policyId,
    limit: MAX_DEPENDENT_SAMPLE,
  });
  if (
    dependents.some((dependent) => {
      return dependent.count > 0;
    })
  ) {
    const counts = dependents.map((dependent) => {
      return `${dependent.count} ${dependent.noun}(s)`;
    });
    throw new DomainError(
      'POLICY_HAS_DEPENDENTS',
      `Policy '${args.policyId}' is attached to ${counts.join(', ')}; it cannot be deleted.`,
      Object.fromEntries(
        dependents.flatMap((dependent) => {
          return [
            [dependent.meta.count, dependent.count],
            [dependent.meta.sample, dependent.sample],
          ];
        })
      )
    );
  }

  await db.sequelize.transaction(async (transaction: Transaction) => {
    await revokePolicyDependents({
      policyPublicId: args.policyId,
      transaction,
    });
    await policy.destroy({ transaction });
  });
};

export const getPolicy = async (args: { policyId: string }) => {
  const policy = await db.Policy.findOne({
    where: { publicId: args.policyId },
    include: projectInclude(),
  });
  if (!policy) {
    return null;
  }

  return mapPolicy(policy);
};
