import { Router } from '@ttoss/http-server';
import type { AuthUser, Context } from 'src/Context';
import { db } from 'src/db';
import { DomainError, notFound } from 'src/errors';
import { isNativeProposal } from 'src/lib/agentToolApproval';
import {
  nativeProposalEditChecks,
  nativeProposalEditError,
} from 'src/lib/agentToolApprovalContinuation';
import { APPROVAL_STATUSES } from 'src/lib/approvalFilters';
import {
  approveApproval,
  getApproval,
  listApprovalRecurrences,
  listApprovals,
  rejectApproval,
  type WireProposedAction,
} from 'src/lib/approvals';
import { callerDenied } from 'src/lib/authorizationDenial';
import { findBuiltinAction } from 'src/lib/builtinActionCatalog';
import { isPlainObject } from 'src/lib/plainObject';
import { toolReferences } from 'src/lib/resourceReferences';
import { projectSrn } from 'src/lib/srnNames';

import type { ProjectOwned } from './helpers';
import {
  parseDateQuery,
  parseEnumListQuery,
  parsePagination,
  parseToolContextBody,
  requestPrincipalFromCtx,
  requireAuth,
} from './helpers';
import { resolveListScope } from './listScope';
import { requireAllowed } from './resourceAccess';
import { assertMayFireTransition } from './taskAccess';

const approvalsRouter = new Router<Context>();

/**
 * Item-level SRN for a single approval. The get/resolve handlers authorize
 * against this concrete resource rather than the implicit `*` default so a
 * project-scoped principal — whose policy grants an SRN pattern such as
 * `srn:project/<project>`, never the bare `*` — is granted access. Passing no
 * resource defaults to `*`, which such a policy cannot match, wrongly denying
 * get/approve/reject while `list` (already SRN-checked) succeeds.
 */
const approvalSrn = (approval: { id: string } & ProjectOwned): string => {
  return projectSrn({
    projectId: approval.project_id!,
    type: 'approval',
    id: approval.id,
  });
};

/**
 * The IAM actions a `builtin` proposal would perform: its native action's, or
 * what the deployment declares for an action it adds. None when the proposal
 * is not one — an `http`/`mcp`/`client`/`pipeline` tool, a tool that no
 * longer exists, or a builtin naming an action the catalog does not offer.
 */
const proposedBuiltinIamActions = async (args: {
  projectId: number;
  proposed: NonNullable<WireProposedAction>;
}): Promise<string[]> => {
  if (!args.proposed.action) return [];

  const tool = await toolReferences.find({
    id: args.proposed.tool_id,
    projectId: args.projectId,
    reach: 'project',
  });
  if (tool?.type !== 'builtin') return [];

  const found = findBuiltinAction(args.proposed.action);
  if (!found) return [];
  if (found.kind === 'added') {
    return found.declared.map(({ action }) => {
      return action;
    });
  }
  return found.def.iamAction ? [found.def.iamAction] : [];
};

/**
 * What the proposed call performs in-process, beyond calling the tool: a
 * `builtin` action, or a native tool's work (`nativeProposalEditChecks`).
 */
const underlyingEditChecks = async (args: {
  projectPublicId: string;
  agentId: string | null;
  proposed: NonNullable<WireProposedAction>;
}): Promise<
  Array<{ action: string; resource: string; context?: Record<string, string> }>
> => {
  const project = await db.Project.findOne({
    where: { publicId: args.projectPublicId },
    attributes: ['id'],
  });
  if (!project) return [];

  if (isNativeProposal(args.proposed.tool_id)) {
    return nativeProposalEditChecks({
      toolId: args.proposed.tool_id,
      agentId: args.agentId,
      projectId: project.id as number,
      projectPublicId: args.projectPublicId,
    });
  }

  const iamActions = await proposedBuiltinIamActions({
    projectId: project.id as number,
    proposed: args.proposed,
  });
  return iamActions.map((iamAction) => {
    return {
      action: iamAction,
      // The edit names its own target inside the arguments, so what is asked
      // is whether the approver may perform this action anywhere in the
      // project. A narrower grant cannot be shown to cover the edited target,
      // and is refused rather than assumed.
      resource: projectSrn({ projectId: args.projectPublicId }),
    };
  });
};

/**
 * The authority an **edit** needs, on top of the right to resolve.
 *
 * Approving as proposed adjudicates a call somebody else's agent composed;
 * editing composes a new one — and the approved action executes under the
 * *proposing* generation's principal, not the approver's. Without this, an
 * approver holding nothing but `approvals:ResolveApproval` could turn another
 * principal's agent into a machine for running whatever they wrote.
 *
 * So an editor must hold what making the call themselves would need:
 * `tools:CallTool` on the tool, and whatever the call performs in-process
 * (`underlyingEditChecks`) — a `builtin` action, or a held `write_memory`
 * call's memory writes. That work runs under the proposer's credential or the
 * agent's caps, so nothing else on this path asks whether the approver
 * could have performed it.
 *
 * The tool row is consulted only for the second half; `tools:CallTool` is
 * answered from the proposal alone, so a proposal naming a tool that has since
 * been deleted is still bounded.
 */
const assertMayEditProposedAction = async (args: {
  authUser: AuthUser;
  approval: {
    project_id?: string | null;
    agent_id?: string | null;
    proposed_action?: WireProposedAction;
  };
}): Promise<void> => {
  const proposed = args.approval.proposed_action;
  const projectPublicId = args.approval.project_id;
  if (!proposed?.tool_id || !projectPublicId) return;

  // Editing the proposed arguments needs permission to make the call
  // yourself; approving it as proposed does not.
  const requireAllowedCall = async (check: {
    action: string;
    resource: string;
    context?: Record<string, string>;
  }) => {
    if (await args.authUser.isAllowed({ projectPublicId, ...check })) return;
    throw callerDenied({
      authUser: args.authUser,
      action: check.action,
      resource: check.resource,
    });
  };

  await requireAllowedCall({
    action: 'tools:CallTool',
    resource: projectSrn({
      projectId: projectPublicId,
      type: 'tool',
      id: proposed.tool_id,
    }),
  });

  for (const check of await underlyingEditChecks({
    projectPublicId,
    agentId: args.approval.agent_id ?? null,
    proposed,
  })) {
    await requireAllowedCall(check);
  }
};

/**
 * A native tool has no row, so `approveApproval`'s check against the tool's
 * `parameters` has nothing to read; its input is checked by its registry entry.
 */
const assertValidNativeEdit = (args: {
  proposed?: WireProposedAction;
  editedArguments: unknown;
}): void => {
  const toolId = args.proposed?.tool_id;
  if (!toolId || !isNativeProposal(toolId)) return;
  // A non-object edit is refused by `approveApproval` with its own message.
  if (!isPlainObject(args.editedArguments)) return;
  const error = nativeProposalEditError({
    toolId,
    input: args.editedArguments,
  });
  if (!error) return;
  throw new DomainError(
    'APPROVAL_INVALID_EDIT',
    `edited arguments are not a valid call: ${error}`
  );
};

const parseApprovalStatuses = (ctx: Context) => {
  return parseEnumListQuery({
    ctx,
    name: 'status',
    allowed: APPROVAL_STATUSES,
  });
};

approvalsRouter.get('/approvals', async (ctx: Context) => {
  requireAuth(ctx);

  const { projectIds } = await resolveListScope({
    ctx,
    action: 'approvals:ListApprovals',
    resourceType: 'approval',
    projectSelector: 'optional',
  });

  ctx.body = await listApprovals({
    projectIds,
    statuses: parseApprovalStatuses(ctx),
    origin: ctx.query.origin as string | undefined,
    expiresFrom: parseDateQuery({ ctx, name: 'expires_from' }),
    expiresTo: parseDateQuery({ ctx, name: 'expires_to' }),
    ...parsePagination(ctx),
  });
});

// Registered before `/approvals/:approval_id` so the static `recurrences`
// segment matches this handler rather than binding as an `:approval_id` value.
approvalsRouter.get('/approvals/recurrences', async (ctx: Context) => {
  requireAuth(ctx);

  const { projectIds } = await resolveListScope({
    ctx,
    action: 'approvals:ListApprovalRecurrences',
    resourceType: 'approval',
    projectSelector: 'optional',
  });

  const minCountRaw = ctx.query.min_count as string | undefined;
  const minCount =
    minCountRaw != null ? Number.parseInt(minCountRaw, 10) : undefined;

  ctx.body = await listApprovalRecurrences({
    projectIds,
    statuses: parseApprovalStatuses(ctx),
    minCount: Number.isFinite(minCount) ? minCount : undefined,
    ...parsePagination(ctx),
  });
});

approvalsRouter.get('/approvals/:approval_id', async (ctx: Context) => {
  requireAuth(ctx);

  const approval = await getApproval({ id: ctx.params.approval_id });

  await requireAllowed({
    ctx,
    check: {
      projectPublicId: approval.project_id!,
      action: 'approvals:GetApproval',
      resource: approvalSrn(approval),
    },
    notFound: notFound({
      noun: 'Approval',
      id: ctx.params.approval_id,
      code: 'APPROVAL_NOT_FOUND',
    }),
  });

  ctx.body = approval;
});

approvalsRouter.post(
  '/approvals/:approval_id/approve',
  async (ctx: Context) => {
    requireAuth(ctx);

    const approval = await getApproval({ id: ctx.params.approval_id });

    await requireAllowed({
      ctx,
      check: {
        projectPublicId: approval.project_id!,
        action: 'approvals:ResolveApproval',
        resource: approvalSrn(approval),
      },
      notFound: notFound({
        noun: 'Approval',
        id: ctx.params.approval_id,
        code: 'APPROVAL_NOT_FOUND',
      }),
    });

    if (approval.task_id && approval.task_transition) {
      await assertMayFireTransition({
        ctx,
        taskId: approval.task_id,
        transition: approval.task_transition,
      });
    }

    const body = ctx.request.body as {
      arguments?: object;
      tool_context?: unknown;
    };

    if (body.arguments != null) {
      await assertMayEditProposedAction({
        authUser: ctx.authUser,
        approval,
      });
      assertValidNativeEdit({
        proposed: approval.proposed_action,
        editedArguments: body.arguments,
      });
    }

    const { item } = await approveApproval({
      id: ctx.params.approval_id,
      editedArguments: body.arguments ?? null,
      resolvedBy: requestPrincipalFromCtx(ctx),
      toolContext: parseToolContextBody({
        raw: body.tool_context,
        reservedPrefix: 'refuse',
      }),
    });

    ctx.body = item;
  }
);

approvalsRouter.post('/approvals/:approval_id/reject', async (ctx: Context) => {
  requireAuth(ctx);

  const approval = await getApproval({ id: ctx.params.approval_id });

  await requireAllowed({
    ctx,
    check: {
      projectPublicId: approval.project_id!,
      action: 'approvals:ResolveApproval',
      resource: approvalSrn(approval),
    },
    notFound: notFound({
      noun: 'Approval',
      id: ctx.params.approval_id,
      code: 'APPROVAL_NOT_FOUND',
    }),
  });

  // `reason` is guaranteed present by the strict-field middleware (required in
  // the OpenAPI request schema); the lib re-checks for a non-empty value.
  const body = ctx.request.body as { reason: string };

  const { item } = await rejectApproval({
    id: ctx.params.approval_id,
    reason: body.reason,
    resolvedBy: requestPrincipalFromCtx(ctx),
  });

  ctx.body = item;
});

export { approvalsRouter };
