import { Router } from '@ttoss/http-server';
import type { Context } from 'src/Context';
import { DomainError, notFound } from 'src/errors';
import { callerDenied } from 'src/lib/authorizationDenial';
import type { PolicyDocument } from 'src/lib/iam';
import { listOwnedOrganizationPublicIds } from 'src/lib/organizations';
import { readsShowing } from 'src/lib/permissionCatalog';
import {
  createPolicy,
  deletePolicy,
  findPolicyScope,
  getPolicy,
  listPolicies,
  updatePolicy,
} from 'src/lib/policies';
import { organizationSrn, topLevelSrn } from 'src/lib/srnNames';
import { admitAuthorized } from 'src/middleware/admission';
import { recordAuthorizationDecision } from 'src/middleware/audit';

import {
  type AuthenticatedContext,
  parseEnumQuery,
  parsePagination,
  requireAdmin,
  requireAuth,
  requireProjectAccess,
  resolveReadProjectIds,
  resolveWriteProjectId,
  resolveWriteProjectPublicId,
} from './helpers';
import { authorizeOrganization } from './organizationAccess';
import { authorizeResource } from './resourceAccess';
import { resourcePins } from './resourcePins';

const policiesRouter = new Router<Context>();

/**
 * Whether a request concerns one project's policies rather than the global
 * set: it names a project, or its credential is bound to one.
 */
const targetsProject = (args: {
  ctx: Context;
  projectPublicId?: string;
}): boolean => {
  const { authUser } = args.ctx;
  return (
    args.projectPublicId !== undefined ||
    authUser?.apiKeyProjectPublicId !== undefined ||
    authUser?.oauthProjectPublicId !== undefined
  );
};

/** The organization action each policy action is on an organization policy. */
const ORGANIZATION_POLICY_ACTIONS: Readonly<Record<string, string>> = {
  'policies:ListPolicies': 'organizations:ListPolicies',
  'policies:CreatePolicy': 'organizations:CreatePolicy',
  'policies:GetPolicy': 'organizations:GetPolicy',
  'policies:UpdatePolicy': 'organizations:UpdatePolicy',
  'policies:DeletePolicy': 'organizations:DeletePolicy',
};

/**
 * The organization a policy request names, once the caller may take the
 * organization action `action` maps to on its policies (`policyId` one of
 * them).
 */
const authorizeOrganizationPolicy = (args: {
  ctx: AuthenticatedContext;
  organizationPublicId: string;
  action: string;
  policyId?: string;
}) => {
  return authorizeOrganization({
    ctx: args.ctx,
    organizationPublicId: args.organizationPublicId,
    action: ORGANIZATION_POLICY_ACTIONS[args.action],
    organizationType: 'policy',
    resourceId: args.policyId,
  });
};

const refuseOrganizationWith = (field: string): DomainError => {
  return new DomainError(
    'VALIDATION_FAILED',
    `organization_id and ${field} are mutually exclusive.`
  );
};

/**
 * The policy actions a caller other than the unrestricted admin takes on a
 * global policy, each resolving the projects where the caller holds it.
 */
const GLOBAL_POLICY_READS: Readonly<
  Record<string, (ctx: AuthenticatedContext) => Promise<number[] | undefined>>
> = {
  'policies:ListPolicies': (ctx) => {
    return resolveReadProjectIds({
      ctx,
      action: 'policies:ListPolicies',
      resourceType: 'policy',
    });
  },
  'policies:GetPolicy': (ctx) => {
    return resolveReadProjectIds({
      ctx,
      action: 'policies:GetPolicy',
      resourceType: 'policy',
    });
  },
};

/**
 * The organizations whose policies the caller may reach: an organization
 * key's own, else those its user owns.
 */
const callerOrganizations = (ctx: AuthenticatedContext): Promise<string[]> => {
  const { authUser } = ctx;
  if (authUser.apiKeyOrganizationPublicId !== undefined) {
    return Promise.resolve([authUser.apiKeyOrganizationPublicId]);
  }
  return listOwnedOrganizationPublicIds({ ownerUserId: authUser.id ?? -1 });
};

/**
 * Whether the caller takes `action`, as its organization action, on the
 * policies of some organization it reaches.
 */
const holdsInOrganization = async (args: {
  ctx: AuthenticatedContext;
  action: string;
}): Promise<boolean> => {
  for (const organizationPublicId of await callerOrganizations(args.ctx)) {
    const allowed = await args.ctx.authUser.isAllowedOnOrganization({
      organizationPublicId,
      action: ORGANIZATION_POLICY_ACTIONS[args.action],
      resource: organizationSrn({
        organizationId: organizationPublicId,
        type: 'policy',
      }),
    });
    if (allowed) return true;
  }
  return false;
};

/** The global policy acted on, or their collection. */
const globalPolicySrn = (policy?: { id: string }): string | null => {
  return topLevelSrn({ type: 'policy', id: policy?.id });
};

const policyPins = resourcePins({ listOperation: 'listPolicies' });

const policyNotFound = (policyId: string): DomainError => {
  return notFound({ noun: 'Policy', id: policyId });
};

/**
 * Authorizes `action` on the global policies: every write for the
 * unrestricted admin only, a read for any caller holding it in a project or in
 * an organization, or in the one `organizationPublicId` names when given. An
 * unpublished one (`policy`, the one acted on) is private, `404` to all but
 * the unrestricted admin. Answers whether the caller sees only the published
 * ones.
 */
const authorizeGlobalPolicies = async (args: {
  ctx: AuthenticatedContext;
  action: string;
  policy?: { id: string; published: boolean };
  organizationPublicId?: string;
}): Promise<{ publishedOnly: boolean }> => {
  const { ctx, action, organizationPublicId } = args;
  const { unrestricted } = ctx.authUser;
  if (!unrestricted && args.policy?.published === false) {
    throw policyNotFound(args.policy.id);
  }
  if (organizationPublicId !== undefined) {
    await authorizeOrganizationPolicy({ ctx, organizationPublicId, action });
    return { publishedOnly: !unrestricted };
  }
  const projectsHolding = GLOBAL_POLICY_READS[action];
  if (unrestricted || projectsHolding === undefined) {
    await requireAdmin(ctx, action, globalPolicySrn(args.policy));
    return { publishedOnly: false };
  }
  const projectIds = await projectsHolding(ctx);
  const allowed =
    (projectIds !== undefined && projectIds.length > 0) ||
    (await holdsInOrganization({ ctx, action }));
  recordAuthorizationDecision(ctx, { action, allowed });
  if (!allowed) {
    throw callerDenied({ authUser: ctx.authUser, action, resource: null });
  }
  await admitAuthorized(ctx, action);
  return { publishedOnly: true };
};

/**
 * An organization policy authorizes as an organization action, a project
 * policy against its own SRN, a global one as the global policies do; every
 * policy for the unrestricted admin stays behind the admin gate.
 */
const authorizePolicyAccess = async (args: {
  ctx: Context;
  action: string;
  onDenied: 'hide' | 'refuse';
}): Promise<void> => {
  const { ctx } = args;
  requireAuth(ctx);
  const policyId = ctx.params.policy_id;
  if (ctx.authUser.unrestricted) {
    await requireAdmin(ctx, args.action, null);
    return;
  }
  const found = await findPolicyScope({ policyId });
  if (found === null) throw policyNotFound(policyId);
  if ('organizationPublicId' in found) {
    await authorizeOrganizationPolicy({
      ctx,
      organizationPublicId: found.organizationPublicId,
      action: args.action,
      policyId,
    });
    return;
  }
  if (found.scope === null) {
    await authorizeGlobalPolicies({
      ctx,
      action: args.action,
      policy: { id: policyId, published: found.published },
    });
    return;
  }
  await authorizeResource({
    ctx,
    scope: found.scope,
    resourceType: 'policy',
    shownBy: readsShowing({ module: 'policies', noun: 'Policy' }),
    resourceId: policyId,
    action: args.action,
    onDenied: args.onDenied,
    label: 'Policy',
  });
};

/** Authorizes the call, then holds the policy to its organization pin. */
const authorizePolicy = async (args: {
  ctx: Context;
  action: string;
  onDenied: 'hide' | 'refuse';
}): Promise<void> => {
  await authorizePolicyAccess(args);
  const policyId = args.ctx.params.policy_id;
  if (!policyPins.isPinned(args.ctx)) return;
  const found = await findPolicyScope({ policyId });
  policyPins.assertItem({
    ctx: args.ctx,
    item: found && {
      organization_id:
        'organizationPublicId' in found ? found.organizationPublicId : null,
    },
    notFound: () => {
      return policyNotFound(policyId);
    },
  });
};

const throwIfInvalid = <T extends object>(
  result: T | { invalid: true; errors: string[] }
): T => {
  if ('invalid' in result) {
    throw new DomainError('VALIDATION_FAILED', 'Invalid policy document', {
      details: result.errors,
    });
  }
  return result;
};

/**
 * `GET /policies?scope=global`, which no owner or user filter narrows; a
 * `organization_id` names the organization the read is authorized on.
 */
const listGlobalPolicies = async (args: {
  ctx: AuthenticatedContext;
  filters: Record<string, string | undefined>;
  organizationPublicId?: string;
}): Promise<void> => {
  const { ctx } = args;
  for (const [field, value] of Object.entries(args.filters)) {
    if (value !== undefined) {
      throw new DomainError(
        'VALIDATION_FAILED',
        `scope=global and ${field} are mutually exclusive.`
      );
    }
  }
  const { publishedOnly } = await authorizeGlobalPolicies({
    ctx,
    action: 'policies:ListPolicies',
    organizationPublicId: args.organizationPublicId,
  });
  ctx.body = await listPolicies({
    scope: { owner: 'global', publishedOnly },
    ...parsePagination(ctx),
  });
};

policiesRouter.get('/policies', async (ctx: Context) => {
  const action = 'policies:ListPolicies';
  const userId = ctx.query.user_id as string | undefined;
  const projectPublicId = ctx.query.project_id as string | undefined;
  const organizationPublicId = ctx.query.organization_id as string | undefined;
  const scope = parseEnumQuery({ ctx, name: 'scope', allowed: ['global'] });
  requireAuth(ctx);

  if (scope === 'global') {
    await listGlobalPolicies({
      ctx,
      filters: { project_id: projectPublicId, user_id: userId },
      organizationPublicId,
    });
    return;
  }

  if (organizationPublicId !== undefined) {
    if (projectPublicId !== undefined)
      throw refuseOrganizationWith('project_id');
    if (userId !== undefined) throw refuseOrganizationWith('user_id');
    const group = await authorizeOrganizationPolicy({
      ctx,
      organizationPublicId,
      action,
    });
    ctx.body = await listPolicies({
      scope: { owner: 'any' },
      organizationId: group.id as number,
      ...parsePagination(ctx),
    });
    return;
  }

  if (userId !== undefined || !targetsProject({ ctx, projectPublicId })) {
    await requireAdmin(ctx, action, null);
  }
  const projectIds =
    projectPublicId !== undefined || !ctx.authUser.unrestricted
      ? await requireProjectAccess({
          ctx,
          projectPublicId,
          action,
          resourceType: 'policy',
        })
      : undefined;
  if (projectIds === undefined) await requireAdmin(ctx, action, null);

  ctx.body = await listPolicies({
    scope: { owner: 'any' },
    userId,
    projectIds,
    ...parsePagination(ctx),
  });
});

policiesRouter.post('/policies', async (ctx: Context) => {
  const action = 'policies:CreatePolicy';
  const body = ctx.request.body as {
    project_id?: string;
    organization_id?: string;
    name?: string;
    description?: string;
    document?: object;
    published?: boolean;
  };
  requireAuth(ctx);

  let project: { id: number; publicId: string } | undefined;
  let organization: { id: number; publicId: string } | undefined;
  if (body.organization_id !== undefined) {
    if (body.project_id !== undefined)
      throw refuseOrganizationWith('project_id');
    const group = await authorizeOrganizationPolicy({
      ctx,
      organizationPublicId: body.organization_id,
      action,
    });
    organization = {
      id: group.id as number,
      publicId: group.publicId as string,
    };
  } else if (targetsProject({ ctx, projectPublicId: body.project_id })) {
    project = {
      id: await resolveWriteProjectId({
        ctx,
        projectPublicId: body.project_id,
        action,
        resourceType: 'policy',
      }),
      publicId: resolveWriteProjectPublicId({
        ctx,
        projectPublicId: body.project_id,
      }),
    };
  } else {
    await authorizeGlobalPolicies({ ctx, action });
  }

  ctx.status = 201;
  ctx.body = throwIfInvalid(
    await createPolicy({
      name: body.name,
      description: body.description,
      document: body.document as PolicyDocument,
      published: body.published,
      project,
      organization,
      writerUnrestricted: ctx.authUser.unrestricted,
    })
  );
});

policiesRouter.get('/policies/:policy_id', async (ctx: Context) => {
  await authorizePolicy({
    ctx,
    action: 'policies:GetPolicy',
    onDenied: 'hide',
  });
  const policy = await getPolicy({ policyId: ctx.params.policy_id });

  if (!policy) throw policyNotFound(ctx.params.policy_id);

  ctx.body = policy;
});

policiesRouter.put('/policies/:policy_id', async (ctx: Context) => {
  await authorizePolicy({
    ctx,
    action: 'policies:UpdatePolicy',
    onDenied: 'refuse',
  });
  requireAuth(ctx);
  const { name, description, document, published } = ctx.request.body as {
    name?: string;
    description?: string;
    document: object;
    published?: boolean;
  };

  ctx.body = throwIfInvalid(
    await updatePolicy({
      policyId: ctx.params.policy_id,
      name,
      description,
      document: document as PolicyDocument,
      published,
      writerPolicies: ctx.authUser.getPolicies,
      writerUnrestricted: ctx.authUser.unrestricted,
    })
  );
});

policiesRouter.delete('/policies/:policy_id', async (ctx: Context) => {
  await authorizePolicy({
    ctx,
    action: 'policies:DeletePolicy',
    onDenied: 'refuse',
  });
  await deletePolicy({ policyId: ctx.params.policy_id });

  ctx.status = 204;
});

export { policiesRouter };
