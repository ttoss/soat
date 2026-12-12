import createDebug from 'debug';

import { db } from '../db';
import { reactsToExpiredApproval } from './agentApprovalExpiry';
import {
  type AgentAuthority,
  resolveAgentAuthority,
  unresolvedAgentAuthority,
} from './agentAuthority';
import { emitClientToolReHandoff } from './agentClientToolReHandoff';
import { fireAgentContinuation } from './agentContinuation';
import {
  runApprovedWriteMemory,
  WRITE_MEMORY_TOOL_ID,
  writeMemoryEditChecks,
  writeMemoryInputError,
} from './agentKnowledge';
import { isInlineProposal, isNativeProposal } from './agentToolApproval';
import { outliveCaller } from './callerSignal';
import {
  type ApprovalResumeHandler,
  type DecisionOutput,
  type HeldApproval,
  registerApprovalResumeHandler,
} from './decisionApprovals';
import { expireChainIfSettled } from './generationChains';
import { countStoredToolResult } from './generationProvenance';
import { loggableError } from './loggableError';
import { isPlainObject } from './plainObject';
import { agentReferences } from './resourceReferences';
import { toolCallRunsAs } from './toolCallRunsAs';
import { toolErrorAnswer } from './toolErrorRelay';
import { callTool } from './tools';
import { meterNativeToolExecution } from './usageToolRecording';
import {
  forWork,
  parseWorkAuthority,
  type WorkAuthority,
} from './workAuthority';

const log = createDebug('naturali-engine:decisions');

const errorMessage = (error: unknown): string => {
  return error instanceof Error ? error.message : String(error);
};

/**
 * The continuation's authority: the one the generation that proposed the
 * approved call stores. The approval can sit pending for days, so it comes
 * from the row, not the resolving request: the approver decided *whether* the
 * action happens, not *as whom*. Null when there is no proposing generation.
 */
const resolveContinuationAuthority = async (args: {
  item: HeldApproval;
}): Promise<WorkAuthority | null> => {
  if (!args.item.generationId) return null;
  const proposing = await db.Generation.findOne({
    where: { publicId: args.item.generationId },
    attributes: ['authority'],
  });
  const authority = parseWorkAuthority(proposing?.authority);
  return authority ? forWork({ authority, work: args.item.id }) : null;
};

/** The end user the proposing generation ran for, bound into its policies. */
const proposingActorId = async (
  generationId: string | null | undefined
): Promise<string | null> => {
  return (await toolCallRunsAs(generationId)).actorId;
};

/**
 * The proposing agent's caps as they stand now, the same the agent's
 * own calls are held to.
 */
const proposingAgentAuthority = async (args: {
  item: HeldApproval;
  projectInternalId: number;
}): Promise<AgentAuthority> => {
  const agent = args.item.agentId
    ? await agentReferences.find({
        id: args.item.agentId,
        projectId: args.projectInternalId,
        reach: 'project',
      })
    : null;
  if (!agent) return unresolvedAgentAuthority(args.item.agentId ?? null);
  return resolveAgentAuthority({
    agentId: agent.publicId,
    runAs: agent.runAs,
    policyIds: agent.policyIds,
    ownerProjectId: agent.projectId as number,
    actorId: await proposingActorId(args.item.generationId),
    projectPublicId: args.item.projectPublicId,
  });
};

type NativeExecuteArgs = {
  item: HeldApproval;
  projectInternalId: number;
  input: Record<string, unknown>;
  authority: WorkAuthority | null;
  markExecuted: () => void;
};

/** The approved `write_memory` call, run as the agent that proposed it. */
const executeApprovedWriteMemory = async (
  args: NativeExecuteArgs
): Promise<object> => {
  const agent = args.item.agentId
    ? await agentReferences.find({
        id: args.item.agentId,
        projectId: args.projectInternalId,
        reach: 'project',
      })
    : null;
  const actorId = await proposingActorId(args.item.generationId);
  return runApprovedWriteMemory({
    agent,
    generationId: args.item.generationId ?? null,
    projectId: args.projectInternalId,
    authority: args.authority,
    agentAuthority: await proposingAgentAuthority({
      item: args.item,
      projectInternalId: args.projectInternalId,
    }),
    actorId: actorId ?? undefined,
    input: args.input,
    markExecuted: args.markExecuted,
  });
};

type EditCheck = {
  action: string;
  resource: string;
  context?: Record<string, string>;
};

/** Everything resolution needs to know about one native tool, a tool with no row. */
type NativeTool = {
  /** How an approved call runs; `markExecuted` when its side effect starts. */
  execute: (args: NativeExecuteArgs) => Promise<object>;
  /**
   * What an approver must hold, beyond `tools:CallTool`, to edit a held call:
   * the work the call performs in-process, which nothing else checks against
   * the approver.
   */
  editChecks: (args: {
    agentId: string | null;
    projectId: number;
    projectPublicId: string;
  }) => Promise<EditCheck[]>;
  /**
   * Why an input cannot be a call of this tool, or `null`. With no tool row
   * there is no `parameters` schema to check an edit against, so this is it.
   */
  inputError: (input: Record<string, unknown>) => string | null;
};

/**
 * Every native tool, by `tool_id`. One missing here is refused at resolution
 * rather than looked up as a stored tool, so an edit of it adds nothing.
 */
const NATIVE_TOOLS: Record<string, NativeTool | undefined> = {
  [WRITE_MEMORY_TOOL_ID]: {
    execute: executeApprovedWriteMemory,
    editChecks: writeMemoryEditChecks,
    inputError: writeMemoryInputError,
  },
};

export const nativeProposalEditChecks = async (args: {
  toolId: string;
  agentId: string | null;
  projectId: number;
  projectPublicId: string;
}): Promise<EditCheck[]> => {
  return (await NATIVE_TOOLS[args.toolId]?.editChecks(args)) ?? [];
};

/**
 * Why an edit of a held native call is refused, or `null`. A native tool
 * missing from {@link NATIVE_TOOLS} recognises no input, so its edit is refused.
 */
export const nativeProposalEditError = (args: {
  toolId: string;
  input: Record<string, unknown>;
}): string | null => {
  const nativeTool = NATIVE_TOOLS[args.toolId];
  if (!nativeTool) return `${args.toolId} takes no edited arguments.`;
  return nativeTool.inputError(args.input);
};

const executeApprovedNativeAction = async (args: {
  toolId: string;
  item: HeldApproval;
  projectInternalId: number;
  input: Record<string, unknown>;
  authority: WorkAuthority | null;
}): Promise<object> => {
  const nativeTool = NATIVE_TOOLS[args.toolId];
  if (!nativeTool) {
    return {
      error: `The approved action targets ${args.toolId}, which cannot be executed at resolution time.`,
    };
  }
  // Metered here, once for every native tool, under the proposing turn: the
  // approver released the call, as for an approved stored tool.
  return meterNativeToolExecution({
    meter: {
      projectId: args.projectInternalId,
      toolId: args.toolId,
      attribution: { generationId: args.item.generationId },
    },
    run: (markExecuted) => {
      return nativeTool.execute({
        item: args.item,
        projectInternalId: args.projectInternalId,
        input: args.input,
        authority: args.authority,
        markExecuted,
      });
    },
  });
};

/**
 * Executes the frozen (or edited) proposed action at resolution time and returns
 * its output as the decision `result`. A persisted tool runs through
 * `callTool`, which re-applies preset parameters and output mapping; a native
 * tool runs through its {@link NATIVE_TOOLS} entry. An inline tool has nothing to
 * execute against, so it carries a structured note instead of a result.
 */
const executeApprovedAction = async (args: {
  item: HeldApproval;
  editedArgs: object | null;
  projectInternalId: number;
  authority: WorkAuthority | null;
  toolContext?: Record<string, string>;
}): Promise<object | null> => {
  const proposed = args.item.proposedAction;
  if (!proposed?.toolId || isInlineProposal(proposed.toolId)) {
    return {
      error:
        'The approved action targets an inline tool and cannot be executed at resolution time.',
    };
  }
  const input = (args.editedArgs ?? proposed.arguments ?? {}) as Record<
    string,
    unknown
  >;

  if (isNativeProposal(proposed.toolId)) {
    return executeApprovedNativeAction({
      toolId: proposed.toolId,
      item: args.item,
      projectInternalId: args.projectInternalId,
      input,
      authority: args.authority,
    });
  }

  log(
    'executeApprovedAction: id=%s toolId=%s action=%s',
    args.item.id,
    proposed.toolId,
    proposed.action ?? '(none)'
  );

  const rawResult = await callTool({
    // The guardrail that filed this approval is what classified the call, and a
    // human then approved these arguments; re-classifying would re-decide what
    // the sign-off already settled.
    guardrails: 'already-adjudicated',
    // The agent's binding may name a tool another project shares with it.
    projectId: args.projectInternalId,
    reach: 'shares',
    id: proposed.toolId,
    action: proposed.action,
    input,
    // The approved action runs as the chain's principal too, not just the
    // continuation that reports it — a proposed `builtin` call is executed here,
    // and without the credential it reaches the loopback unauthenticated.
    authority: args.authority,
    toolContext: args.toolContext,
    attribution: { generationId: args.item.generationId },
    signedOff: {
      frozenArguments: isPlainObject(proposed.arguments)
        ? proposed.arguments
        : {},
    },
    agentAuthority: await proposingAgentAuthority({
      item: args.item,
      projectInternalId: args.projectInternalId,
    }),
  });

  // The result enters the continuation, which starts from the proposing row.
  await countStoredToolResult({
    generationId: args.item.generationId,
    toolId: proposed.toolId,
    action: proposed.action,
  });

  return isPlainObject(rawResult) ? rawResult : { output: rawResult };
};

/**
 * A single natural-language summary of the decision, fed back to the agent as
 * the continuation's opening message so it can finish what it proposed. The
 * structured decision (decision id, executed result, rejection reason) is
 * embedded for the model to reason over.
 */
const buildContinuationMessage = (args: {
  item: HeldApproval;
  decision: DecisionOutput;
}): string => {
  const { item, decision } = args;
  // Always a tool-call item here (guarded upstream), so proposedAction is set;
  // fall back defensively rather than asserting.
  const proposed = item.proposedAction;
  const toolRef = proposed?.action
    ? `${proposed.toolId} (${proposed.action})`
    : (proposed?.toolId ?? 'the requested tool');
  const parts = [
    `Approval decision ${decision.decisionId} for your proposed call to tool ${toolRef} was ${decision.decision}.`,
  ];
  if (decision.editedArgs) {
    parts.push(
      `It was approved with edited arguments: ${JSON.stringify(decision.editedArgs)}.`
    );
  }
  if (decision.decision === 'approved') {
    parts.push(
      `The action has been executed. Result: ${JSON.stringify(decision.result)}.`
    );
  } else if (decision.decision === 'rejected') {
    parts.push(
      `Nothing was executed. Reason: ${decision.reason ?? 'no reason given'}.`
    );
  } else {
    parts.push(
      'It expired before a human decided, so nothing was executed. Do not silently retry; report the staleness.'
    );
  }
  return parts.join(' ');
};

/**
 * Whether this agent wants an expired approval reported back to it.
 *
 * Read off the agent at resume time rather than frozen onto the approval at
 * proposal time: the item can sit pending for days, and what its owner wants
 * applied is the config as it stands now — the same reason the chain budget is
 * read live rather than captured. An agent that no longer exists cannot react,
 * so a missing row terminates.
 */
const reportsExpiryToAgent = async (args: {
  item: HeldApproval;
  projectInternalId: number;
}): Promise<boolean> => {
  if (!args.item.agentId) return false;
  const agent = await agentReferences.find({
    id: args.item.agentId,
    projectId: args.projectInternalId,
    reach: 'project',
  });
  return reactsToExpiredApproval(agent?.onApprovalExpiry);
};

/**
 * Records a terminal expiry on the chain the lapsed call belonged to, when it
 * belonged to one. A chain whose *root* held the call has no row — chains are
 * created by the first continuation — so this only fires for a chain that had
 * already grown, which is exactly the case where "it ended on a deadline" is
 * worth distinguishing from "it finished".
 */
const recordChainExpiry = async (item: HeldApproval): Promise<void> => {
  if (!item.generationId) return;
  const generation = await db.Generation.findOne({
    where: { publicId: item.generationId },
    attributes: ['rootGenerationId'],
  });
  if (!generation?.rootGenerationId) return;
  await expireChainIfSettled({
    rootGenerationId: generation.rootGenerationId,
  });
};

/**
 * Fires the continuation that closes the return-pending loop (§4.2), feeding
 * the decision back into the agent's context (`fireAgentContinuation`).
 */
const fireContinuation = async (args: {
  item: HeldApproval;
  decision: DecisionOutput;
  projectInternalId: number;
  authority: WorkAuthority | null;
  toolContext?: Record<string, string>;
}): Promise<void> => {
  const { item } = args;
  if (!item.agentId) return;
  log('fireContinuation: id=%s session=%s', item.id, item.sessionId);
  await fireAgentContinuation({
    agentPublicId: item.agentId,
    projectInternalId: args.projectInternalId,
    sessionPublicId: item.sessionId ?? null,
    initiatorGenerationId: item.generationId ?? null,
    message: buildContinuationMessage({ item, decision: args.decision }),
    authority: args.authority,
    toolContext: args.toolContext,
  });
};

/**
 * Runs the full tool-call continuation for a resolved `tool_call` item: execute
 * the approved action (populating the decision `result`), then fire the
 * continuation generation. Self-contained — it never rejects, so the resume
 * handler can fire it and forget it without an unhandled rejection.
 */
const runToolCallContinuation = async (args: {
  item: HeldApproval;
  decision: DecisionOutput;
  toolContext?: Record<string, string>;
}): Promise<void> => {
  const { item } = args;
  try {
    const projectInternalId = item.projectId;

    const authority = await resolveContinuationAuthority({ item });

    let result: object | null = null;
    if (args.decision.decision === 'approved') {
      // A client tool cannot run server-side, so approval re-hands the call off
      // via a fresh linked generation and there is no server-side result or NL
      // continuation — the client resumes the loop itself.
      const reHandedOff = await emitClientToolReHandoff({
        item,
        editedArgs: args.decision.editedArgs,
        projectInternalId,
        authority,
        toolContext: args.toolContext,
      });
      if (reHandedOff) return;

      result = await executeApprovedAction({
        item,
        editedArgs: args.decision.editedArgs,
        projectInternalId,
        authority,
        toolContext: args.toolContext,
      }).catch((error: unknown) => {
        log(
          'executeApprovedAction failed id=%s %o',
          item.id,
          loggableError(error)
        );
        // An error this API relays or decides keeps the code and meta a model
        // reads elsewhere.
        return toolErrorAnswer(error)?.result ?? { error: errorMessage(error) };
      });
    }

    // An expiry means nobody was at the wheel, so by default there is nobody to
    // report to and nothing a turn would add: the `expired` row, the
    // `decisions.expired` event and the auto-filed exception are already the
    // whole record. Continuing instead compounds a runaway chain — under a
    // forcing `tool_choice` the reported-to turn can only propose more gated
    // calls, which expire, which continue again.
    if (
      args.decision.decision === 'expired' &&
      !(await reportsExpiryToAgent({ item, projectInternalId }))
    ) {
      log('runToolCallContinuation: expiry is terminal id=%s', item.id);
      await recordChainExpiry(item);
      return;
    }

    await fireContinuation({
      item,
      decision: { ...args.decision, result },
      projectInternalId,
      authority,
      toolContext: args.toolContext,
    });
  } catch (error) {
    // The continuation is best-effort: the decision is already persisted and
    // its webhook emitted. A failure here (e.g. the proposing agent was since
    // deleted) is logged, never thrown — the resolve request must not fail.
    log(
      'runToolCallContinuation failed id=%s %o',
      item.id,
      loggableError(error)
    );
  }
};

/**
 * The tool-call producer's resumption callback. Registered alongside the
 * `approval` node's handler; each guards on `sourceType` so only its own
 * decisions are handled. Kicks the continuation off fire-and-forget so the resolve request
 * (approve/reject) returns promptly — the decision is already persisted and its
 * lifecycle webhook already emitted, matching the manage-by-exception model
 * ("the agent proposed; you'll be notified when it executes"). Safe without a
 * `.catch` because {@link runToolCallContinuation} never rejects.
 */
export const resumeToolCallApproval: ApprovalResumeHandler = async ({
  item,
  decision,
  toolContext,
}) => {
  if (item.sourceType !== 'generation') return;
  outliveCaller(() => {
    void runToolCallContinuation({ item, decision, toolContext });
  });
};

registerApprovalResumeHandler(resumeToolCallApproval);
