import createDebug from 'debug';

import { db } from '../db';
import { DomainError } from '../errors';
import type { IsAllowedFn } from '../middleware/authProjectResolvers';
import { actionNotHeld } from './authorizationDenial';
import { carriedResource, type CarriedTarget } from './carriedResource';
import {
  EVERY_PROJECT,
  POLICY_CARRIERS,
  type PolicyCarrier,
  type PolicyCarrierName,
} from './policyCarriers';
import {
  assertWriterMayAttach,
  type GetWriterPolicies,
} from './policyGrantCoverage';
import { assertSecretUseAllowed } from './secretUse';
import { type StartableType, startTarget } from './startActions';

const log = createDebug('naturali-engine:writerRule');

/** Whoever creates or edits a carrier: the request's or the deployer's credential. */
export type Writer = { isAllowed: IsAllowedFn; getPolicies: GetWriterPolicies };

/**
 * One action the carrier will perform, named as {@link carriedResource} reads
 * it, with the action keys it supplies.
 */
export type CarriedAction = CarriedTarget & {
  action: string;
  context?: Record<string, string>;
};

type WriterRuleCarrier = {
  /** Its `POLICY_CARRIERS` entry, when it carries `policy_ids`. */
  policies?: PolicyCarrierName;
  /** The refusal for an empty or absent list, when `policy_ids` is required. */
  policiesRequired?: string;
  /** `policiesRequired` holds only for a write that starts something. */
  policiesRequiredToStart?: true;
  /** Models whose rows hold what it acts on, for a carrier without policies. */
  models?: string[];
  /** As an organization carrier, it also names its projects' policies. */
  groupNamesItsProjects?: true;
};

/**
 * Every resource that acts after the write that made it. Each write to one,
 * create or edit, goes through {@link assertWriterHolds} naming its entry
 * (`tests/harness/writerRule.test.mjs`).
 */
export const WRITER_RULE_CARRIERS = {
  agents: { policies: 'agents' },
  projects: { policies: 'projects' },
  triggers: {
    policies: 'triggers',
    policiesRequired:
      'policy_ids must name at least one policy: the grant every firing acts under.',
  },
  webhooks: {
    policies: 'webhooks',
    policiesRequired:
      'policy_ids must name at least one policy: the grant that decides which events the webhook may read.',
  },
  actorTokens: {
    policies: 'actorTokens',
    policiesRequired:
      'policy_ids must name at least one policy: the grant every request of the actor token acts under.',
  },
  apiKeys: { policies: 'apiKeys' },
  users: { policies: 'users' },
  organizations: { policies: 'organizations', groupNamesItsProjects: true },
  orchestrations: { models: ['Orchestration'] },
  shares: { models: ['Share'] },
  deciders: {
    policies: 'deciders',
    policiesRequired:
      'policy_ids must name at least one policy: the grant an agent or tool answering its decisions acts under.',
    // A decider a person answers starts nothing, so it needs no grant.
    policiesRequiredToStart: true,
  },
  evals: {
    policies: 'evals',
    policiesRequired:
      'policy_ids must name at least one policy: the grant every run of the eval acts under.',
  },
  guardrails: { models: ['Guardrail'] },
  ingestionRules: {
    policies: 'ingestionRules',
    policiesRequired:
      'policy_ids must name at least one policy: the grant every conversion the rule starts acts under.',
  },
  memoryRules: {
    policies: 'memoryRules',
    policiesRequired:
      'policy_ids must name at least one policy: the grant every handler the rule starts acts under.',
  },
  playbookVersions: {
    policies: 'playbookVersions',
    policiesRequired:
      'policy_ids must name at least one policy: the grant every execution of the version acts under.',
  },
  tools: { models: ['Tool'] },
  // A registered formation type's resources live behind its handler, no model.
  registeredResources: { models: [] },
} satisfies Record<string, WriterRuleCarrier>;

export type WriterRuleCarrierName = keyof typeof WRITER_RULE_CARRIERS;

/** What starting the work of `type` named `id` performs. */
export const startOf = (args: {
  type: StartableType;
  id: string;
  firing?: boolean;
  context?: Record<string, string>;
}): CarriedAction => {
  const { action, type, parent, id } = startTarget(args);
  return {
    action,
    resourceType: type,
    parent,
    resourceId: id,
    context: args.context,
  };
};

/** What starting the agent and the tool a row names by database id performs. */
export const startsOfRow = async (args: {
  agentId?: number | null;
  toolId?: number | null;
}): Promise<CarriedAction[]> => {
  const [agent, tool] = await Promise.all([
    args.agentId
      ? db.Agent.findByPk(args.agentId, { attributes: ['publicId'] })
      : null,
    args.toolId
      ? db.Tool.findByPk(args.toolId, { attributes: ['publicId'] })
      : null,
  ]);
  return [
    ...(agent ? [startOf({ type: 'agent', id: agent.publicId })] : []),
    ...(tool ? [startOf({ type: 'tool', id: tool.publicId })] : []),
  ];
};

/**
 * Where a carrier acts: one project, an organization, or every project.
 * `withItsProjects` lets an organization carrier also name its projects'
 * policies.
 */
type PolicyScope =
  | { kind: 'project'; projectId: number }
  | { kind: 'organization'; organizationId: number; withItsProjects: boolean }
  | { kind: 'everyProject' };

type ScopedPolicyRow = {
  projectId: number | null;
  organizationId: number | null;
  project?: { organizationId: number | null } | null;
};

/** Why a project's policy lies outside `scope`, or `null` when inside. */
const projectPolicyOutside = (args: {
  row: ScopedPolicyRow;
  scope: PolicyScope;
}): string | null => {
  const { row, scope } = args;
  switch (scope.kind) {
    case 'everyProject':
      return null;
    case 'project':
      return row.projectId === scope.projectId
        ? null
        : 'belongs to another project';
    case 'organization':
      return scope.withItsProjects &&
        row.project?.organizationId === scope.organizationId
        ? null
        : 'belongs to a project, not to this organization';
  }
};

/** Why `row` lies outside `scope`, or `null` when the carrier may name it. */
const outsideScope = (args: {
  row: ScopedPolicyRow;
  scope: PolicyScope;
}): string | null => {
  const { row, scope } = args;
  if (row.organizationId !== null) {
    return scope.kind === 'organization' &&
      row.organizationId === scope.organizationId
      ? null
      : 'belongs to an organization this resource is not of';
  }
  if (row.projectId === null) return null;
  return projectPolicyOutside(args);
};

/**
 * The one reading of "these ids name policies": every id resolves, and each
 * is global or inside the carrier's scope ({@link outsideScope}).
 */
const resolvePolicies = async (args: {
  policyIds: string[];
  scope: PolicyScope;
}) => {
  const rows = await db.Policy.findAll({
    where: { publicId: args.policyIds },
    include: [
      { model: db.Project, as: 'project', attributes: ['organizationId'] },
    ],
  });
  const missing = args.policyIds.find((id) => {
    return !rows.some((row) => {
      return row.publicId === id;
    });
  });
  if (missing !== undefined) {
    throw new DomainError('POLICY_NOT_FOUND', `Policy '${missing}' not found.`);
  }
  for (const row of rows) {
    const reason = outsideScope({ row, scope: args.scope });
    if (reason === null) continue;
    throw new DomainError(
      'POLICY_OUTSIDE_PROJECT',
      `Policy '${row.publicId}' ${reason}.`,
      { policy_id: row.publicId }
    );
  }
  return rows;
};

/** The refusal an empty list meets, or undefined when the write needs none. */
const requiredRefusal = (args: {
  carrier: WriterRuleCarrier;
  starts: boolean;
}): string | undefined => {
  if (args.carrier.policiesRequiredToStart && !args.starts) return undefined;
  return args.carrier.policiesRequired;
};

/**
 * The carrier's list as written: absent or `null` is none; anything else is
 * a list of non-empty ids, refused naming the carrier's field.
 */
const readPolicyIds = (args: {
  carrier: WriterRuleCarrier;
  policyIds: unknown;
  starts: boolean;
}): string[] => {
  const ids = args.policyIds ?? [];
  const carrier: PolicyCarrier | undefined =
    args.carrier.policies && POLICY_CARRIERS[args.carrier.policies];
  const field = carrier?.dependents?.name ?? 'policy_ids';
  const valid =
    Array.isArray(ids) &&
    ids.every((id) => {
      return typeof id === 'string' && id.length > 0;
    });
  if (!valid) {
    throw new DomainError(
      'VALIDATION_FAILED',
      `${field} must be a list of policy ids, each naming a policy.`,
      { field }
    );
  }
  const required = requiredRefusal(args);
  if (required && ids.length === 0) {
    throw new DomainError('VALIDATION_FAILED', required, { field });
  }
  return ids;
};

const assertPoliciesHeld = async (args: {
  carrier: WriterRuleCarrier;
  writer: Writer;
  policyIds: string[] | null | undefined;
  starts: boolean;
  scope: PolicyScope;
  actsIn: string;
}): Promise<{ id: number; publicId: string }[]> => {
  const policyIds = readPolicyIds(args);
  if (!args.carrier.policies || policyIds.length === 0) return [];
  const rows = await resolvePolicies({ policyIds, scope: args.scope });
  await assertWriterMayAttach({
    carrier: args.carrier.policies,
    getPolicies: args.writer.getPolicies,
    actsIn: args.actsIn,
    policyIds: rows.map((row) => {
      return row.id as number;
    }),
  });
  return rows.map((row) => {
    return { id: row.id as number, publicId: row.publicId as string };
  });
};

const scopeOf = (args: {
  carrier: WriterRuleCarrier;
  projectId: number | null;
  organizationId: number | null;
}): PolicyScope => {
  if (args.projectId !== null && args.organizationId !== null) {
    throw new Error(
      'A carrier acts in a project or an organization, not both.'
    );
  }
  if (args.projectId !== null) {
    return { kind: 'project', projectId: args.projectId };
  }
  if (args.organizationId !== null) {
    return {
      kind: 'organization',
      organizationId: args.organizationId,
      withItsProjects: args.carrier.groupNamesItsProjects === true,
    };
  }
  return { kind: 'everyProject' };
};

/**
 * Throws {@link actionNotHeld} for the first of `actions` the writer may not
 * perform in its project.
 */
export const assertActionsHeld = async (args: {
  isAllowed: IsAllowedFn;
  projectPublicId: string;
  actions: CarriedAction[];
}): Promise<void> => {
  for (const carried of args.actions) {
    const resource = await carriedResource({
      projectPublicId: args.projectPublicId,
      target: carried,
    });
    const allowed = await args.isAllowed({
      projectPublicId: args.projectPublicId,
      action: carried.action,
      resource,
      context: carried.context,
    });
    if (allowed) continue;
    log('assertActionsHeld: refused %s on %s', carried.action, resource);
    throw actionNotHeld({
      refusedBy: args.isAllowed.refusedBy,
      action: carried.action,
      resource,
      message: `The resource would perform ${carried.action} on ${resource}, which the caller may not.`,
    });
  }
};

/**
 * The writer rule: whoever creates or edits a resource that acts later holds
 * the policies it carries, every action it will perform and every secret it
 * sends. `carried` is the resource as it stands after the write, so an edit
 * that changes none of them is still checked. Returns the resolved policies.
 */
export const assertWriterHolds = async (args: {
  carrier: WriterRuleCarrierName;
  writer: Writer;
  /** The carrier's project, or `null` for one acting in every project. */
  projectId: number | null;
  /** The organization whose policies the carrier may name; none when absent. */
  organizationId?: number | null;
  carried: {
    policyIds?: string[] | null;
    actions?: CarriedAction[];
    secretIds?: string[];
  };
}): Promise<{ id: number; publicId: string }[]> => {
  const carrier: WriterRuleCarrier = WRITER_RULE_CARRIERS[args.carrier];
  const project =
    args.projectId === null
      ? null
      : await db.Project.findByPk(args.projectId, {
          attributes: ['publicId'],
          rejectOnEmpty: true,
        });
  const rows = await assertPoliciesHeld({
    carrier,
    writer: args.writer,
    policyIds: args.carried.policyIds,
    starts: (args.carried.actions ?? []).length > 0,
    scope: scopeOf({
      carrier,
      projectId: args.projectId,
      organizationId: args.organizationId ?? null,
    }),
    actsIn: project?.publicId ?? EVERY_PROJECT,
  });
  if (project) {
    await assertActionsHeld({
      isAllowed: args.writer.isAllowed,
      projectPublicId: project.publicId,
      actions: args.carried.actions ?? [],
    });
    await assertSecretUseAllowed({
      secretIds: args.carried.secretIds ?? [],
      projectId: args.projectId as number,
      isAllowed: args.writer.isAllowed,
    });
  }
  return rows;
};
