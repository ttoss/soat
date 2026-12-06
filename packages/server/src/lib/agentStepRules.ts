/**
 * `step_rules` — the per-step `tool_choice` / `active_tool_ids` overrides an
 * agent can declare (`modules/agents.md` — Step Rules) — compiled into the AI
 * SDK's `prepareStep` callback, together with the per-step prompt-cache
 * breakpoint (`promptCaching.ts`) and the provenance snapshot the step's calls
 * are judged on (`generationProvenance.ts`).
 *
 * A leaf module, so both the streaming and non-streaming paths can call one
 * `buildPrepareStep`: `agentGenerationHelpers` cannot import
 * `agentNonStreamGeneration`, which imports it, so a copy in either would be
 * duplicated in the other along with the `StepRule` type.
 */
import type { ModelMessage, Tool, ToolChoice } from 'ai';
import createDebug from 'debug';

import { DomainError } from '../errors';
import { ownerProjectId, type TypedAgent } from './agentGenerationTypes';
import { resolveToolIdsToNames } from './agentToolSelection';
import type { GenerationProvenance } from './generationProvenance';
import {
  buildStepCacheBreakpoint,
  readPromptCachingConfig,
} from './promptCaching';

const log = createDebug('naturali-engine:generation');

/** One persisted rule, in the wire spelling every caller sends and stores. */
export type StepRule = {
  step: number;
  tool_choice?: unknown;
  active_tool_ids?: unknown;
};

// `tool_choice` is stored verbatim, so its object form arrives wire-shaped
// (`tool_name`) while the AI SDK expects `toolName`. The single translation
// point for that.
export type TurnToolChoice =
  'auto' | 'required' | 'none' | { type: 'tool'; toolName: string } | undefined;

export const normalizeToolChoice = (value: unknown): TurnToolChoice => {
  if (value === 'auto' || value === 'required' || value === 'none') {
    return value;
  }
  if (value && typeof value === 'object') {
    const record = value as { type?: unknown; tool_name?: unknown };
    if (record.type === 'tool' && typeof record.tool_name === 'string') {
      return { type: 'tool', toolName: record.tool_name };
    }
  }
  return undefined;
};

/**
 * Refuses a `tool_choice`, on the agent or any `step_rules` entry, that
 * {@link normalizeToolChoice} does not recognise: generation would read it as
 * no choice, so a forcing intent would pass the stop-condition gate unseen.
 */
export const assertValidToolChoices = (args: {
  toolChoice?: unknown;
  stepRules?: unknown;
}): void => {
  const choices: Array<{ field: string; value: unknown }> = [
    { field: 'tool_choice', value: args.toolChoice },
  ];
  const stepRules: unknown[] = Array.isArray(args.stepRules)
    ? args.stepRules
    : [];
  for (const [index, rule] of stepRules.entries()) {
    if (rule && typeof rule === 'object' && 'tool_choice' in rule) {
      choices.push({
        field: `step_rules.${index}.tool_choice`,
        value: rule.tool_choice,
      });
    }
  }
  for (const { field, value } of choices) {
    if (value === undefined || value === null) continue;
    if (normalizeToolChoice(value) !== undefined) continue;
    throw new DomainError(
      'VALIDATION_FAILED',
      `${field} must be "auto", "required", "none" or { "type": "tool", "tool_name": "<name>" }.`,
      { [field]: value }
    );
  }
};

/**
 * Whether a tool choice forbids a final assistant message — `required`, or a
 * named tool. The only exit left to a turn running under one is exhausting its
 * step budget or a declared stop condition, which is why
 * `assertForcedToolChoiceCanStop` requires the latter on write.
 *
 * The single definition of "forcing": the write-time gate and any runtime
 * reader must agree on it, or an agent could pass validation and still be
 * unable to stop.
 */
export const forcesATool = (toolChoice: unknown): boolean => {
  const normalized = normalizeToolChoice(toolChoice);
  return normalized === 'required' || typeof normalized === 'object';
};

/**
 * Every tool id named by any rule's `active_tool_ids`, deduped. This is the
 * set `resolveToolIdsToNames` needs resolved to names before `buildPrepareStep`
 * can honor a step-level restriction — the AI SDK's `activeTools` option is
 * keyed by tool name, the persisted rule holds tool ids.
 */
export const collectStepRuleActiveToolIds = (stepRules: unknown): string[] => {
  if (!Array.isArray(stepRules)) return [];
  const ids = new Set<string>();
  for (const rule of stepRules as StepRule[]) {
    const ruleIds = rule?.active_tool_ids;
    if (!Array.isArray(ruleIds)) continue;
    for (const id of ruleIds) {
      if (typeof id === 'string') ids.add(id);
    }
  }
  return [...ids];
};

/**
 * Translates a single rule's `active_tool_ids` (tool ids) into the tool names
 * `activeTools` expects, via the id→name map `collectStepRuleActiveToolIds` +
 * `resolveToolIdsToNames` produced. Returns `undefined` — "no restriction from
 * this rule" — when the field is absent/empty/not-an-array, or when every id
 * fails to resolve (mirrors `narrowToActiveTools`'s fail-open stance: an
 * unresolvable restriction is never read as "make no tools active").
 */
export const resolveStepActiveTools = (args: {
  activeToolIds: unknown;
  toolIdToName: Record<string, string>;
}): string[] | undefined => {
  if (!Array.isArray(args.activeToolIds) || args.activeToolIds.length === 0) {
    return undefined;
  }
  const names = args.activeToolIds
    .filter((id): id is string => {
      return typeof id === 'string';
    })
    .map((id) => {
      return args.toolIdToName[id];
    })
    .filter((name): name is string => {
      return typeof name === 'string';
    });
  return names.length > 0 ? names : undefined;
};

/**
 * The active set for a rule that names a tool and narrows nothing itself.
 *
 * `toolChoice` already obliges the model to call that tool, so trimming the
 * tool block to it changes no outcome — it is a token saving, and the default.
 *
 * Under `prompt_caching` it stops being one. The tool block sits inside the
 * cached prefix, so a trimmed step writes its own cache entry and the next
 * step — back to the full block — writes another: the prefix is bought twice
 * to save it once. An `active_tool_ids` the author wrote is a
 * capability restriction and narrows either way; this synthesized one is not.
 */
const forcedToolActiveTools = (args: {
  toolName: string;
  promptCachingEnabled: boolean;
}): string[] | undefined => {
  return args.promptCachingEnabled ? undefined : [args.toolName];
};

/**
 * Combines a rule's normalized `tool_choice` and resolved `active_tool_ids`
 * into the shape `prepareStep` returns. Split out of `buildPrepareStep`'s
 * closure so the closure body stays a thin log-and-delegate wrapper.
 */
export const resolvePrepareStepResult = (args: {
  ruleToolChoice: ReturnType<typeof normalizeToolChoice>;
  ruleActiveTools: string[] | undefined;
  promptCachingEnabled?: boolean;
}): {
  toolChoice?: ToolChoice<Record<string, Tool>>;
  activeTools?: string[];
} => {
  const { ruleToolChoice, ruleActiveTools } = args;
  if (ruleToolChoice === undefined) {
    return ruleActiveTools ? { activeTools: ruleActiveTools } : {};
  }
  if (typeof ruleToolChoice === 'object' && ruleToolChoice.type === 'tool') {
    const activeTools =
      ruleActiveTools ??
      forcedToolActiveTools({
        toolName: ruleToolChoice.toolName,
        promptCachingEnabled: args.promptCachingEnabled === true,
      });
    return activeTools
      ? { toolChoice: ruleToolChoice, activeTools }
      : { toolChoice: ruleToolChoice };
  }
  // A string choice ('auto' | 'required' | 'none') overrides the agent's own
  // tool_choice for this step; no tool is named, so the active tool set is
  // only narrowed if the rule also sets active_tool_ids.
  return ruleActiveTools
    ? { toolChoice: ruleToolChoice, activeTools: ruleActiveTools }
    : { toolChoice: ruleToolChoice };
};

/**
 * Resolves the id→name map `buildPrepareStep` needs for a set of `step_rules`,
 * skipping the DB round trip when no rule names any tool id.
 */
export const resolveStepRuleToolIdToName = async (args: {
  stepRules: unknown;
  projectId: number;
}): Promise<Record<string, string>> => {
  const stepRuleToolIds = collectStepRuleActiveToolIds(args.stepRules);
  if (stepRuleToolIds.length === 0) return {};
  return resolveToolIdsToNames({
    toolIds: stepRuleToolIds,
    projectId: args.projectId,
  });
};

/** {@link resolveStepRuleToolIdToName} for a whole agent config. */
export const resolveAgentStepRuleToolIdToName = async (
  typedAgent: TypedAgent
): Promise<Record<string, string>> => {
  return resolveStepRuleToolIdToName({
    stepRules: typedAgent.stepRules,
    projectId: ownerProjectId(typedAgent),
  });
};

export const buildPrepareStep = (args: {
  stepRules: unknown;
  logContext: 'stream' | 'non_stream';
  toolIdToName?: Record<string, string>;
  /**
   * The agent's `prompt_caching`, as stored. Decides whether a forced tool may
   * trim the tool block, and whether each step's last message is marked; the
   * system mark is `withPromptCacheBreakpoint`'s, placed once for the turn.
   */
  promptCaching?: unknown;
  /**
   * Steps the turn spent before this segment. Rules are numbered from the
   * first step of the *turn*, and a resume after `submit-tool-outputs`
   * continues one — the AI SDK's `stepNumber` restarts at 0 there regardless.
   */
  stepsAlreadySpent?: number;
  /**
   * The 1-indexed turn step that runs under `tool_choice: "none"` whatever
   * its rule says (`resolveAnswerStep`), or `null`.
   */
  answerStep: number | null;
  /** The turn's tally, snapshotted as each step starts. */
  provenance: GenerationProvenance;
}): ((opts: { stepNumber: number; messages: ModelMessage[] }) => {
  toolChoice?: ToolChoice<Record<string, Tool>>;
  activeTools?: string[];
  messages?: ModelMessage[];
}) => {
  const rules = Array.isArray(args.stepRules)
    ? (args.stepRules as StepRule[])
    : [];
  const markStep = buildStepCacheBreakpoint(args.promptCaching);

  const toolIdToName = args.toolIdToName ?? {};
  const promptCachingEnabled = readPromptCachingConfig(
    args.promptCaching
  ).enabled;
  log('buildPrepareStep (%s): rules=%o', args.logContext, rules);

  const stepsAlreadySpent = args.stepsAlreadySpent ?? 0;

  return ({ stepNumber, messages }) => {
    args.provenance.startStep();
    // stepNumber is 0-based (AI SDK) and segment-local; step_rules are
    // 1-indexed and turn-wide.
    const oneIndexedStep = stepNumber + stepsAlreadySpent + 1;
    const rule = rules.find((candidate) => {
      return candidate.step === oneIndexedStep;
    });

    log(
      'prepareStep (%s): stepNumber=%d (1-indexed=%d) rule=%o',
      args.logContext,
      stepNumber,
      oneIndexedStep,
      rule
    );

    // The answer step leaves with no tool at all (`toolFreeCall.ts`).
    const result =
      oneIndexedStep === args.answerStep
        ? { toolChoice: 'none' as const }
        : resolvePrepareStepResult({
            ruleToolChoice: normalizeToolChoice(rule?.tool_choice),
            ruleActiveTools: resolveStepActiveTools({
              activeToolIds: rule?.active_tool_ids,
              toolIdToName,
            }),
            promptCachingEnabled,
          });
    log('prepareStep (%s): result=%o', args.logContext, result);
    return markStep ? { ...result, messages: markStep(messages) } : result;
  };
};
