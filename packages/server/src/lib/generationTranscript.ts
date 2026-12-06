/**
 * Reading a generation back as a transcript — what it was asked, each model
 * step and tool call, each tool result, and how it ended.
 *
 * Assembled at read time; there is no transcript table, column or write. The
 * inversion against the dataset-item slice, which copies, is deliberate: an
 * item must outlive its source, a transcript must die with it. Storing one
 * would create a second unpoliced copy of the content `traceContentPolicy` and
 * `contentRetention` erase.
 *
 * The halves live in several places, which is why this module exists: the
 * input is `generationInput.ts`'s, the system prompt the agent's archived
 * version plus the turn's `system.json`, the steps Files on the trace, the
 * outcome the generation row.
 */
import createDebug from 'debug';

import { db } from '../db';
import type { ActsFor } from './actsFor';
import { readGenerationInput } from './generationInput';
import {
  findInFlightToolCalls,
  type InFlightToolCall,
} from './generationProgress';
import {
  generationStepCount,
  type GenerationWithTrace,
  loadGenerationWithTrace,
  readGenerationSteps,
} from './generationTurn';
import {
  DEFAULT_TIMEZONE,
  resolveInstructionTokens,
} from './instructionTemplates';
import { withoutSystemMessages } from './modelMessages';
import { isPlainObject } from './plainObject';
import { servedPrincipal } from './principals';
import { isErrorCode, type StoredError } from './storedError';
import { composeSystemPrompt, loadTurnSystem } from './turnSystemPrompt';
import type { UsageTotals } from './usageTotals';
import { readReportedUsage, usageTotalsFromReported } from './usageTotals';

const log = createDebug('naturali-engine:generation-transcript');

export type TranscriptToolCall = {
  id: string | null;
  tool_name: string | null;
  /** Tool-owned payload, copied as a value — inner keys are never inspected. */
  args: unknown;
};

export type TranscriptToolResult = {
  tool_call_id: string | null;
  tool_name: string | null;
  /** Tool-owned payload, copied as a value. Null when the call errored. */
  result: unknown;
  /** The tool's failure, when the step recorded one. Null on success. */
  error: StoredError | null;
};

export type TranscriptStep = {
  index: number;
  text: string;
  finish_reason: string | null;
  tool_calls: TranscriptToolCall[];
  tool_results: TranscriptToolResult[];
  usage: UsageTotals | null;
};

export type GenerationTranscript = {
  generation_id: string;
  trace_id: string | null;
  project_id: string;
  agent_id: string;
  agent_version: number | null;
  status: string;
  stop_reason: string | null;
  started_at: Date;
  completed_at: Date | null;
  step_count: number;
  input: unknown[] | null;
  steps: TranscriptStep[];
  in_flight_tool_calls: InFlightToolCall[];
  output: { content: string | null; finish_reason: string | null } | null;
  error: Record<string, unknown> | null;
  content_redacted_at: Date | null;
  content_redacted_by_principal_type: string | null;
  content_redacted_by_principal_id: string | null;
  content_redacted_by_acts_for: ActsFor | null;
};

/**
 * The content parts of one serialized step.
 *
 * Everything the projection reads comes from here, because `content` is the
 * only own property carrying it. `DefaultStepResult` in `ai@7` exposes `text`,
 * `toolCalls` and `toolResults` as **prototype getters** over this same array,
 * and `serializeSteps` goes through `JSON.stringify`, which copies own
 * enumerable properties only — so those three fields are absent from every
 * stored trace. Reading them would typecheck, pass against live SDK objects,
 * and return nothing for real data.
 */
const contentParts = (
  step: Record<string, unknown>
): Record<string, unknown>[] => {
  if (!Array.isArray(step.content)) return [];
  return step.content.filter(isPlainObject);
};

const partsOfType = (
  step: Record<string, unknown>,
  type: string
): Record<string, unknown>[] => {
  return contentParts(step).filter((part) => {
    return part.type === type;
  });
};

const asStringOrNull = (value: unknown): string | null => {
  return typeof value === 'string' ? value : null;
};

const stepText = (step: Record<string, unknown>): string => {
  return partsOfType(step, 'text')
    .map((part) => {
      return typeof part.text === 'string' ? part.text : '';
    })
    .join('');
};

const projectToolCalls = (
  step: Record<string, unknown>
): TranscriptToolCall[] => {
  return partsOfType(step, 'tool-call').map((part) => {
    return {
      id: asStringOrNull(part.toolCallId),
      tool_name: asStringOrNull(part.toolName),
      args: part.input ?? null,
    };
  });
};

const TOOL_CALL_FAILED_MESSAGE = 'The tool call failed.';

/** A relayed error records the code it was answered with, not its entry. */
const wireCodeOf = (args: { code: string; wireCode: unknown }): string => {
  return typeof args.wireCode === 'string' ? args.wireCode : args.code;
};

/**
 * A stored tool failure as a failure reason. The stored value is the thrown
 * error serialized field by field (`serializeSteps`), so a `DomainError` keeps
 * its wire code and meta, and any other error is `TOOL_CALL_FAILED` with every field
 * but its message in `meta`.
 */
const toolFailure = (stored: unknown): StoredError => {
  if (typeof stored === 'string') {
    return {
      code: 'TOOL_CALL_FAILED',
      message: stored || TOOL_CALL_FAILED_MESSAGE,
    };
  }
  if (!isPlainObject(stored)) {
    return { code: 'TOOL_CALL_FAILED', message: TOOL_CALL_FAILED_MESSAGE };
  }
  const { message: rawMessage, ...fields } = stored;
  const message =
    typeof rawMessage === 'string' && rawMessage
      ? rawMessage
      : TOOL_CALL_FAILED_MESSAGE;
  if (typeof fields.code === 'string' && isErrorCode(fields.code)) {
    return {
      code: wireCodeOf({ code: fields.code, wireCode: fields.wireCode }),
      message,
      ...(isPlainObject(fields.meta) && { meta: fields.meta }),
    };
  }
  return {
    code: 'TOOL_CALL_FAILED',
    message,
    ...(Object.keys(fields).length > 0 && { meta: fields }),
  };
};

/**
 * Successful results and tool errors, in one ordered list.
 *
 * `ai@7` emits a failed call as a separate `tool-error` part rather than as a
 * result with an error field, but a reader debugging a turn wants both in one
 * place keyed by the call they answer — so both project into `tool_results`,
 * distinguished by which of `result` / `error` is set.
 */
const projectToolResults = (
  step: Record<string, unknown>
): TranscriptToolResult[] => {
  const results = partsOfType(step, 'tool-result').map((part) => {
    return {
      tool_call_id: asStringOrNull(part.toolCallId),
      tool_name: asStringOrNull(part.toolName),
      result: part.output ?? null,
      error: null,
    };
  });

  const errors = partsOfType(step, 'tool-error').map((part) => {
    return {
      tool_call_id: asStringOrNull(part.toolCallId),
      tool_name: asStringOrNull(part.toolName),
      result: null,
      error: toolFailure(part.error),
    };
  });

  return [...results, ...errors];
};

/**
 * One step's counts, in the shape every other altitude reports.
 *
 * Null means the step recorded no usage at all; within a step a dimension the
 * provider did not report is 0, not null — the distinction the whole-object
 * null keeps is the one worth keeping, and one shape across altitudes is worth
 * more than a per-dimension "not reported" no aggregate has ever had.
 */
const projectUsage = (step: Record<string, unknown>): UsageTotals | null => {
  if (!isPlainObject(step.usage)) return null;
  return usageTotalsFromReported(readReportedUsage(step.usage));
};

const EMPTY_STEP = {
  text: '',
  finish_reason: null,
  tool_calls: [],
  tool_results: [],
  usage: null,
};

/**
 * Projects stored steps into the documented transcript shape.
 *
 * Read-time serialization, the same as every other mapper: the stored shape is
 * provider- and SDK-shaped, so pinning it as a public contract would freeze an
 * internal detail of the `ai` package. Degrades rather than throws — the steps
 * object is read back from storage, so a corrupt or unfamiliar step must cost
 * that step's detail, not the whole response.
 */
export const projectTranscriptSteps = (steps: unknown): TranscriptStep[] => {
  if (!Array.isArray(steps)) return [];

  return steps.map((step, index) => {
    if (!isPlainObject(step)) return { index, ...EMPTY_STEP };

    return {
      index,
      text: stepText(step),
      finish_reason: asStringOrNull(step.finishReason),
      tool_calls: projectToolCalls(step),
      tool_results: projectToolResults(step),
      usage: projectUsage(step),
    };
  });
};

/**
 * The turn's final answer, from its projected steps.
 *
 * Scans backwards for the last step carrying non-empty text rather than reading
 * the last step blindly: a run that stopped on a tool call has no text of its
 * own, and the answer worth reporting is the one before it. `finish_reason`
 * comes from the actual last step, because that is what ended the run.
 */
// A turn in these is not over: its last step is no answer.
const OPEN_STATUSES: ReadonlySet<string> = new Set([
  'running',
  'requires_action',
]);

const deriveOutput = (
  steps: TranscriptStep[]
): { content: string | null; finish_reason: string | null } | null => {
  if (steps.length === 0) return null;

  const answered = [...steps].reverse().find((step) => {
    return step.text.trim() !== '';
  });

  return {
    content: answered?.text ?? null,
    finish_reason: steps[steps.length - 1].finish_reason,
  };
};

/**
 * The agent's instructions as the turn rendered them: its archived version's,
 * at the turn's clock. Null for a turn with no recorded version.
 */
const renderedInstructions = async (
  generation: GenerationWithTrace
): Promise<string | null> => {
  if (generation.agentVersion === null) return null;
  const archived = await db.AgentVersion.findOne({
    where: { agentId: generation.agentId, version: generation.agentVersion },
    attributes: ['config'],
  });
  const config = archived?.config;
  const instructions = isPlainObject(config) ? config.instructions : null;
  if (typeof instructions !== 'string') return null;
  return resolveInstructionTokens({
    instructions,
    clock: {
      now: generation.startedAt,
      timezone: generation.timezone ?? DEFAULT_TIMEZONE,
    },
  });
};

/**
 * The system prompt the model received, then the caller's messages. A caller
 * message with role `system` (a conversation's persona) is part of that
 * prompt, so it is not repeated. Null when a conversation turn's messages can
 * no longer be rebuilt (`generationInput.ts`).
 */
const transcriptInput = async (
  generation: GenerationWithTrace
): Promise<unknown[] | null> => {
  const read = await readGenerationInput(generation);
  if (read.status === 'conversation_changed') return null;
  const inputMessages = read.status === 'available' ? read.messages : [];
  const [instructions, additions] = await Promise.all([
    renderedInstructions(generation),
    generation.trace
      ? loadTurnSystem({
          projectId: generation.trace.projectId,
          traceId: generation.trace.publicId,
          generationId: generation.publicId,
        })
      : null,
  ]);
  const input = [
    ...composeSystemPrompt({ instructions, additions, input: inputMessages }),
    ...withoutSystemMessages(inputMessages),
  ];
  return input.length > 0 ? input : null;
};

/**
 * The two content halves of a transcript, or their absence.
 *
 * The generation's redaction marker governs **both**, and its steps are
 * not read when it is set. A generation purge clears the generation's own
 * columns and the copies on any eval result, but not the trace's step objects —
 * that belongs to `DELETE /traces/{id}/content`. The turn's answer and its tool
 * payloads live in both places, so projecting the steps after the generation was
 * purged would hand back the content the purge erased, in a response whose own
 * `content_redacted_at` says it is gone — which is why this slice references
 * rather than copies.
 */
const resolveTranscriptContent = async (
  generation: GenerationWithTrace
): Promise<{ input: unknown[] | null; steps: TranscriptStep[] }> => {
  if (generation.contentRedactedAt !== null) {
    return { input: null, steps: [] };
  }

  return {
    input: await transcriptInput(generation),
    steps: projectTranscriptSteps(await readGenerationSteps(generation)),
  };
};

/**
 * Reads one generation's turn as a transcript.
 *
 * Unlike `getGenerationTurn` this never refuses for missing content; two states
 * answer `200` with the skeleton:
 *
 * - **Content unavailable** — zero-retention never wrote it or a purge cleared
 *   it; `content_redacted_by_principal_id` distinguishes the two. Matches the
 *   traces module, where a purged trace reads back as a skeleton so the erasure
 *   is provable rather than indistinguishable from a 404.
 * - **Still running** — `steps` holds the steps ended so far,
 *   `in_flight_tool_calls` the tool calls started and not ended (skeleton, so
 *   present under zero retention too), and `output` is null until the turn
 *   settles; `status` disambiguates.
 *
 * `step_count` survives both, being a counter rather than content.
 */
export const getGenerationTranscript = async (args: {
  generationId: string;
  projectIds?: number[];
}): Promise<GenerationTranscript> => {
  log('getGenerationTranscript: generationId=%s', args.generationId);

  const generation = await loadGenerationWithTrace({
    generationId: args.generationId,
    projectIds: args.projectIds,
  });

  /* istanbul ignore next -- both are non-null FKs, so neither association can
     be missing; the guard exists to narrow the types below. */
  if (!generation.project || !generation.agent) {
    throw new Error(
      `Generation '${args.generationId}' is missing its project or agent.`
    );
  }

  const { input, steps } = await resolveTranscriptContent(generation);

  return {
    generation_id: generation.publicId,
    trace_id: generation.trace?.publicId ?? null,
    project_id: generation.project.publicId,
    agent_id: generation.agent.publicId,
    agent_version: generation.agentVersion,
    status: generation.status,
    stop_reason: generation.stopReason,
    started_at: generation.startedAt,
    completed_at: generation.completedAt,
    // A counter, not `steps.length`: part of the skeleton a purge preserves, so
    // it still reports the size of a turn whose content is gone. This turn's
    // own count — a trace grouping several would report all of them.
    step_count: generationStepCount(generation),
    input,
    steps,
    in_flight_tool_calls:
      generation.status === 'running'
        ? await findInFlightToolCalls({ generationDbId: generation.id })
        : [],
    output: OPEN_STATUSES.has(generation.status) ? null : deriveOutput(steps),
    error: generation.error,
    content_redacted_at: generation.contentRedactedAt,
    ...servedPrincipal({
      row: generation,
      prefix: 'contentRedactedBy',
      wire: 'content_redacted_by_',
    }),
  };
};
