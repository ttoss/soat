import type { AuthUser, Context } from 'src/Context';
import { DomainError } from 'src/errors';
import { isNativeProposal } from 'src/lib/agentToolApproval';
import {
  nativeProposalEditChecks,
  nativeProposalEditError,
} from 'src/lib/agentToolApprovalContinuation';
import { APPROVAL_QUESTION_NAME } from 'src/lib/approvalQuestion';
import { callerDenied } from 'src/lib/authorizationDenial';
import { findBuiltinAction } from 'src/lib/builtinActionCatalog';
import { approvalOriginOf } from 'src/lib/decisionApprovals';
import type { MappedDecision, WireProposedAction } from 'src/lib/decisions';
import { isPlainObject } from 'src/lib/plainObject';
import { toolReferences } from 'src/lib/resourceReferences';
import { projectSrn } from 'src/lib/srnNames';

import { assertMayFireTransition } from './taskAccess';

type EditCheck = {
  action: string;
  resource: string;
  context?: Record<string, string>;
};

/**
 * The IAM actions a `builtin` proposal would perform: its native action's, or
 * what the deployment declares for an action it adds. None for any other tool,
 * a tool that no longer exists, or an action the catalog does not offer.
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

/** What the proposed call performs in-process, beyond calling the tool. */
const underlyingEditChecks = async (args: {
  projectId: number;
  projectPublicId: string;
  agentId: string | null;
  proposed: NonNullable<WireProposedAction>;
}): Promise<EditCheck[]> => {
  if (isNativeProposal(args.proposed.tool_id)) {
    return nativeProposalEditChecks({
      toolId: args.proposed.tool_id,
      agentId: args.agentId,
      projectId: args.projectId,
      projectPublicId: args.projectPublicId,
    });
  }
  const iamActions = await proposedBuiltinIamActions(args);
  return iamActions.map((action) => {
    // The edit names its own target inside the arguments, so what is asked is
    // whether the answerer may perform the action anywhere in the project.
    return {
      action,
      resource: projectSrn({ projectId: args.projectPublicId }),
    };
  });
};

/**
 * The authority an **edit** needs, on top of the right to answer. Approving
 * as proposed adjudicates a call somebody else's agent composed; editing
 * composes a new one, which runs under the proposer's authority. So an editor
 * must hold what making the call themselves would need: `tools:CallTool` on
 * the tool, and whatever the call performs in-process.
 */
const assertMayEdit = async (args: {
  authUser: AuthUser;
  projectId: number;
  projectPublicId: string;
  agentId: string | null;
  proposed: WireProposedAction;
}): Promise<void> => {
  const { proposed, projectPublicId } = args;
  if (!proposed?.tool_id) return;
  const requireAllowedCall = async (check: EditCheck) => {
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
  for (const check of await underlyingEditChecks({ ...args, proposed })) {
    await requireAllowedCall(check);
  }
};

/** A native tool has no `parameters` schema; its registry entry checks the edit. */
const assertValidNativeEdit = (args: {
  proposed: WireProposedAction;
  editedArguments: Record<string, unknown>;
}): void => {
  const toolId = args.proposed?.tool_id;
  if (!toolId || !isNativeProposal(toolId)) return;
  const error = nativeProposalEditError({
    toolId,
    input: args.editedArguments,
  });
  if (!error) return;
  throw new DomainError(
    'DECISION_INVALID_EDIT',
    `edited arguments are not a valid call: ${error}`
  );
};

const approvalEntryOf = (answers: unknown): Record<string, unknown> | null => {
  if (!Array.isArray(answers)) return null;
  const entry: unknown = answers.find((answer: unknown) => {
    return isPlainObject(answer) && answer.name === APPROVAL_QUESTION_NAME;
  });
  return isPlainObject(entry) ? entry : null;
};

/**
 * What answering an approval needs beyond `deciders:AnswerDecision`: a
 * request of its own, never in-process work; to approve a `task` source,
 * firing its parked transition; and to edit the arguments, making the call
 * yourself. A decision holding no approval needs nothing more.
 */
export const assertMayAnswerApproval = async (args: {
  ctx: Context;
  authUser: AuthUser;
  projectId: number;
  decision: MappedDecision;
  answers: unknown;
}): Promise<void> => {
  const { decision } = args;
  if (!decision.source) return;
  // As approve and reject were, an approval is kept out of builtin tools: in-
  // process work never answers one, so an agent cannot approve its own call.
  if (args.authUser.work) {
    throw new DomainError(
      'DECISION_ANSWERED_BY_PERSON',
      `Decision '${decision.id}' holds an approval, which a builtin tool call cannot answer.`,
      { decision_id: decision.id }
    );
  }
  const entry = approvalEntryOf(args.answers);
  if (entry?.approved !== true) return;
  if (decision.source.type === 'task' && decision.source.transition) {
    await assertMayFireTransition({
      ctx: args.ctx,
      taskId: decision.source.id,
      transition: decision.source.transition,
    });
  }
  if (!isPlainObject(entry.arguments)) return;
  await assertMayEdit({
    authUser: args.authUser,
    projectId: args.projectId,
    projectPublicId: decision.project_id,
    agentId: (await approvalOriginOf({ decisionId: decision.id })).agentId,
    proposed: decision.proposed_action,
  });
  assertValidNativeEdit({
    proposed: decision.proposed_action,
    editedArguments: entry.arguments,
  });
};
