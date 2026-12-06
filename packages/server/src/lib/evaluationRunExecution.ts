/**
 * Executing and finalizing an eval run's items (the evaluations module doc).
 *
 * Both run modes funnel through here — a synchronous run loops in-process, a
 * queued run has one worker task per item — because a second execution path is
 * how the two would drift into scoring differently, making a `wait: true` and a
 * `wait: false` run of the same Eval incomparable.
 *
 * Aggregation reads the **persisted** `EvalResult` rows rather than in-memory
 * outcomes, for the same reason: the queued path has no in-memory list, and a
 * DB-driven finalize is the only version correct for a run assembled by several
 * workers.
 */
import createDebug from 'debug';

import { db } from '../db';
import { isAdmissionRefusal } from './admission';
import { createGeneration } from './agentGeneration';
import type { GenerationResult } from './agentGenerationTypes';
import { embedForProject } from './embeddings';
import {
  type DeciderScoring,
  runDeciderScorerCall,
} from './evaluationDeciderScorer';
import type { EmbeddingScorerRunner } from './evaluationEmbeddingScorer';
import { emitEvalRunEvent, EVAL_RUN_COMPLETED_EVENT } from './evaluationEvents';
import { JUDGE_USAGE_SOURCE, runJudgeCompletion } from './evaluationJudge';
import { buildRunAggregate } from './evaluationRunAggregate';
import type { EvalRunDefinition } from './evaluationRunDefinition';
import {
  embeddingChoiceOf,
  judgeBindingOf,
  type ScorerModels,
} from './evaluationScorerModels';
import { scoreOutput, type ScorerOutcome } from './evaluationScorers';
import { scorerOutcomeKey } from './evaluationScorerValidation';
import { runToolScorerCall, SCORER_USAGE_SOURCE } from './evaluationToolScorer';
import { runVerdict } from './evaluationVerdict';
import type { GenerationInputMessage } from './generationInputMessages';
import { principalOfAuthority } from './principals';
import { type StoredError, toStoredErrorKeepingMessage } from './storedError';
import type { WorkAuthority } from './workAuthority';

const log = createDebug('naturali-engine:evaluations');

/**
 * Usage attribution for an eval run's item generations, so verification spend is
 * separable from the spend serving real users (usage module — Coverage).
 */
export const EVAL_USAGE_SOURCE = 'eval';

/**
 * Every source an eval run's work is metered under: its item generations, its
 * judges' completions and its scorers' calls. None of it serves real users.
 */
export const VERIFICATION_USAGE_SOURCES = [
  EVAL_USAGE_SOURCE,
  JUDGE_USAGE_SOURCE,
  SCORER_USAGE_SOURCE,
];

type AgentRow = InstanceType<(typeof db)['Agent']>;
type DatasetItemRow = InstanceType<(typeof db)['DatasetItem']>;
type EvalRunRowInstance = InstanceType<(typeof db)['EvalRun']>;

export type ItemOutcome = {
  scores: ScorerOutcome[];
  passed: boolean;
  errored: boolean;
  output: string | null;
  error: StoredError | null;
  generationDbId: number | null;
};

const generationDbIdOf = async (publicId: string): Promise<number | null> => {
  const row = await db.Generation.findOne({
    where: { publicId },
    attributes: ['id'],
  });
  return row ? (row.id as number) : null;
};

/**
 * An item that could not be scored.
 *
 * `output` is whatever the agent actually produced, which is `null` only when
 * there genuinely is none — the generation threw, or did not complete. A scorer
 * that failed *after* a good generation passes the real text: the answer exists,
 * it cost money, and it is the one thing needed to debug why the scorer choked
 * on it. The item is still errored, never scored 0.
 */
const erroredOutcome = (
  error: StoredError,
  generationDbId: number | null,
  output: string | null = null
): ItemOutcome => {
  return {
    scores: [],
    passed: false,
    errored: true,
    output,
    error,
    generationDbId,
  };
};

const generationFailure = (error: unknown): StoredError => {
  return toStoredErrorKeepingMessage({ error, code: 'GENERATION_FAILED' });
};

const notCompleted = (generation: GenerationResult): StoredError => {
  return {
    code: 'GENERATION_NOT_COMPLETED',
    message: `Generation did not complete (status '${generation.status}'); the item could not be evaluated.`,
    meta: { generation_id: generation.id, status: generation.status },
  };
};

/** An eval run that still has work ahead of it, as opposed to one settled. */
export const isLiveRunStatus = (status: unknown): boolean => {
  return status === 'queued' || status === 'running';
};

/** The scorer's own failure, named as one: the generation itself succeeded. */
export const scoringFailure = (error: unknown): StoredError => {
  const failure = toStoredErrorKeepingMessage({
    error,
    code: 'EVAL_SCORING_FAILED',
  });
  return { ...failure, message: `Scoring failed: ${failure.message}` };
};

/**
 * The I/O runners the scorer kernel needs, bound to the run's project: judge
 * completions and tool scorer calls. Injected into `scoreOutput` so the kernel
 * itself stays pure.
 */
export const buildScorerRunners = (args: {
  projectId: number;
  deciderScoring: DeciderScoring;
  /** The run's `scorer_models`; a scorer without a pin grades as configured. */
  scorerModels: ScorerModels | null;
  /** The item graded, or null for a probe, which grades no item. */
  datasetItemId: string | null;
  authority: WorkAuthority | null;
}) => {
  const pinOf = (scorer: Record<string, unknown>) => {
    return args.scorerModels?.[scorerOutcomeKey(scorer)];
  };
  return {
    runJudge: (judge: {
      scorer: Record<string, unknown>;
      input: unknown;
      output: string;
      expected: string | null;
    }) => {
      return runJudgeCompletion({
        projectId: args.projectId,
        ...judge,
        binding: judgeBindingOf({
          scorer: judge.scorer,
          pin: pinOf(judge.scorer),
        }),
      });
    },
    runToolScorer: (call: {
      scorer: Record<string, unknown>;
      context: Record<string, unknown>;
    }) => {
      return runToolScorerCall({
        projectId: args.projectId,
        authority: args.authority,
        ...call,
      });
    },
    runEmbeddings: (embed: Parameters<EmbeddingScorerRunner>[0]) => {
      return embedForProject({
        projectId: args.projectId,
        texts: embed.texts,
        pinned: embeddingChoiceOf(pinOf(embed.scorer)),
        embedAs: principalOfAuthority(args.authority),
      });
    },
    runDecider: (call: { scorer: Record<string, unknown>; input: unknown }) => {
      return runDeciderScorerCall({
        projectId: args.projectId,
        authority: args.authority,
        ...call,
        scoring: args.deciderScoring,
        datasetItemId: args.datasetItemId,
      });
    },
  };
};

/**
 * Runs one item and scores it.
 *
 * A non-`completed` generation is an item-level **error**, never a score of 0.
 * A `requires_action` result — an agent with client-side tools pausing for tool
 * outputs — carries no `output` at all; scoring it 0 would report a behavioral
 * regression for what is really an un-evaluable target. The same rule covers a
 * judge that fails to answer: `scoreOutput` propagates the rejection and the item
 * is recorded as errored, excluded from the aggregates and counted in
 * `erroredCount`.
 */
export const runEvalItem = async (args: {
  projectIds?: number[];
  projectId: number;
  agentPublicId: string;
  agentVersion: number;
  agentOutputSchema: unknown;
  scorers: unknown[];
  deciderScoring: DeciderScoring;
  scorerModels: ScorerModels | null;
  datasetItemId: string;
  input: unknown;
  expectedOutput: string | null;
  itemMetadata: unknown;
  toolContext?: Record<string, string>;
  /** The run's stored authority, which its generations and scorers run under. */
  authority: WorkAuthority | null;
}): Promise<ItemOutcome> => {
  let generation: GenerationResult | ReadableStream;
  try {
    generation = await createGeneration({
      authority: args.authority,
      projectIds: args.projectIds,
      agentId: args.agentPublicId,
      messages: args.input as GenerationInputMessage[],
      // `stream: false` makes the `ReadableStream` arm of the return type
      // unreachable; the guard below keeps the narrowing honest.
      stream: false,
      pinnedAgentVersion: args.agentVersion,
      source: EVAL_USAGE_SOURCE,
      // The run's bag, so the item is scored against the configuration the
      // agent runs in production. An eval generation has no session, so
      // `buildGenerationContext` stamps no identity over it — the reserved keys
      // were already stripped when the run was started.
      toolContext: args.toolContext,
    });
  } catch (error) {
    // Admission's refusal stops the run, rather than erroring every item left.
    if (isAdmissionRefusal(error)) throw error;
    return erroredOutcome(generationFailure(error), null);
  }

  /* istanbul ignore next -- `stream: false` above means createGeneration never
     returns a stream here; the branch exists only to narrow the union. */
  if (generation instanceof ReadableStream) {
    return erroredOutcome(
      generationFailure(
        'Generation returned a stream; eval runs require stream=false.'
      ),
      null
    );
  }

  const generationDbId = await generationDbIdOf(generation.id);

  if (generation.status !== 'completed' || !generation.output) {
    return erroredOutcome(notCompleted(generation), generationDbId);
  }

  const output = {
    content: generation.output.content,
    object: generation.output.object,
  };

  let scores: ScorerOutcome[];
  try {
    scores = await scoreOutput({
      scorers: args.scorers,
      input: args.input,
      output,
      expectedOutput: args.expectedOutput,
      itemMetadata: args.itemMetadata,
      agentOutputSchema: args.agentOutputSchema,
      ...buildScorerRunners(args),
    });
  } catch (error) {
    if (isAdmissionRefusal(error)) throw error;
    // An ungraded answer is an item error, not a 0 — recording 0 would
    // fabricate a regression. The generation and output are kept: they happened
    // and cost money, and the output is what the failed scorer was looking at.
    return erroredOutcome(
      scoringFailure(error),
      generationDbId,
      output.content
    );
  }

  return {
    scores,
    passed: scores.every((outcome) => {
      return outcome.passed;
    }),
    errored: false,
    output: output.content,
    error: null,
    generationDbId,
  };
};

/**
 * Runs one item and persists its result.
 *
 * Idempotent on the unique `(eval_run_id, dataset_item_id)` index: a redelivered
 * queue task overwrites the row it wrote before rather than adding a second one,
 * so at-least-once delivery cannot double-count an item. Returns whether a new
 * result row was created, which is what advances the run's counters exactly once
 * per item.
 */
export const executeAndRecordItem = async (args: {
  projectIds?: number[];
  projectId: number;
  runDbId: number;
  agent: AgentRow;
  agentVersion: number;
  scorers: unknown[];
  deciderScoring: DeciderScoring;
  scorerModels: ScorerModels | null;
  item: DatasetItemRow;
  toolContext?: Record<string, string>;
  authority: WorkAuthority | null;
}): Promise<ItemOutcome> => {
  const outcome = await runEvalItem({
    authority: args.authority,
    projectIds: args.projectIds,
    projectId: args.projectId,
    agentPublicId: args.agent.publicId,
    agentVersion: args.agentVersion,
    agentOutputSchema: args.agent.outputSchema,
    scorers: args.scorers,
    deciderScoring: args.deciderScoring,
    scorerModels: args.scorerModels,
    datasetItemId: args.item.publicId,
    input: args.item.input,
    expectedOutput: args.item.expectedOutput,
    itemMetadata: args.item.metadata,
    toolContext: args.toolContext,
  });

  const columns = {
    // Frozen at run time: editing or deleting the item afterwards cannot
    // rewrite what this run was scored against.
    input: args.item.input,
    expectedOutput: args.item.expectedOutput,
    generationId: outcome.generationDbId,
    output: outcome.output,
    scores: outcome.scores,
    passed: outcome.passed,
    error: outcome.error,
  };

  const [result, created] = await db.EvalResult.findOrCreate({
    where: {
      evalRunId: args.runDbId,
      datasetItemId: args.item.id as number,
    },
    defaults: {
      evalRunId: args.runDbId,
      datasetItemId: args.item.id as number,
      ...columns,
    },
  });

  if (!created) {
    // A redelivered task: the item ran again, so the fresher outcome replaces
    // the older one in place. One row per item per run, always.
    await result.update(columns);
  }

  return outcome;
};

/**
 * Recomputes a run's `completedCount` / `erroredCount` from its persisted
 * results.
 *
 * Derived from the rows rather than incremented, which makes it idempotent:
 * several workers finishing at once, or a redelivered task, converge on the same
 * numbers instead of double-counting.
 */
export const recountEvalRunProgress = async (args: {
  run: EvalRunRowInstance;
}): Promise<void> => {
  const results = await db.EvalResult.findAll({
    where: { evalRunId: args.run.id as number },
    attributes: ['error'],
  });
  const erroredCount = results.filter((row) => {
    return row.error !== null;
  }).length;

  await args.run.update({
    completedCount: results.length - erroredCount,
    erroredCount,
  });
};

// ── Finalization ───────────────────────────────────────────────────────────

/** What finalize reads off the run's definition: the gate, grouping and evidence. */
export type EvalSettlement = Pick<
  EvalRunDefinition,
  'passThreshold' | 'groupBy' | 'evidence' | 'criteria'
>;

/**
 * Rolls a run's persisted results up to its terminal state and fires
 * `eval_runs.completed`.
 *
 * The single finalize path for both run modes, and the only place the completion
 * event is emitted — which is what makes "exactly once per terminal run" a
 * property of the code rather than a convention two paths have to keep.
 */
export const finalizeEvalRun = async (args: {
  run: EvalRunRowInstance;
  projectId: number;
  settlement: EvalSettlement;
}): Promise<void> => {
  const results = await db.EvalResult.findAll({
    where: { evalRunId: args.run.id as number },
  });

  const aggregate = await buildRunAggregate({
    run: args.run,
    settlement: args.settlement,
    results,
  });

  const { verdict, reasons } = runVerdict({
    settlement: args.settlement,
    aggregate,
  });

  const erroredCount = results.filter((row) => {
    return row.error !== null;
  }).length;

  await args.run.update({
    status: 'completed',
    aggregateScores: aggregate,
    verdict,
    verdictReasons: reasons,
    // The bag is only needed while items execute, and a finished run is a
    // report that outlives the work.
    toolContext: null,
    completedCount: results.length - erroredCount,
    erroredCount,
    finishedAt: new Date(),
  });

  log(
    'finalizeEvalRun: run=%s scored=%d errored=%d verdict=%s',
    args.run.publicId,
    aggregate.scored_item_count,
    erroredCount,
    verdict
  );

  await emitEvalRunEvent({
    event: EVAL_RUN_COMPLETED_EVENT,
    projectId: args.projectId,
    run: args.run,
  });
};

/**
 * Settles a run that could not be executed at all (an infrastructure failure,
 * not an item's generation failing — that is caught per item), records `error`
 * as why, and fires `eval_runs.failed`.
 *
 * A gate consumer must hear about this: a run that silently stayed `running`
 * forever is a promotion that never resolves either way.
 */
export const failEvalRun = async (args: {
  run: EvalRunRowInstance;
  projectId: number;
  error: StoredError;
}): Promise<void> => {
  log('failEvalRun: run=%s code=%s', args.run.publicId, args.error.code);

  await args.run.update({
    status: 'failed',
    error: args.error,
    finishedAt: new Date(),
    toolContext: null,
  });

  await emitEvalRunEvent({
    event: 'eval_runs.failed',
    projectId: args.projectId,
    run: args.run,
  });
};

/**
 * Wins the exclusive right to settle a run, atomically.
 *
 * Several workers can finish a run's last items at the same instant and each
 * observe an empty task queue, so "is it done?" must not be a read followed by
 * a write. This is one conditional `UPDATE` on `finished_at IS NULL`: exactly
 * one caller sees a row count of 1. Without it a run would fire
 * `eval_runs.completed` more than once — and a promotion gate that receives the
 * same verdict twice can act twice.
 *
 * Guarding on `finished_at` rather than a `finalizing` status keeps the public
 * status vocabulary unchanged.
 */
export const claimRunFinalization = async (args: {
  runDbId: number;
  now?: Date;
}): Promise<boolean> => {
  const [affected] = await db.EvalRun.update(
    { finishedAt: args.now ?? new Date() },
    { where: { id: args.runDbId, finishedAt: null } }
  );
  return affected === 1;
};

/**
 * Finalizes a run **iff** this caller wins the settle claim; returns whether it
 * did.
 *
 * The one place the claim and the finalize are paired, so neither worker call
 * site can drift into finalizing without claiming first — which is what would
 * let `eval_runs.completed` fire twice for one run.
 */
export const finalizeIfUnclaimed = async (args: {
  run: EvalRunRowInstance;
  projectId: number;
  settlement: EvalSettlement;
  now?: Date;
}): Promise<boolean> => {
  if (
    !(await claimRunFinalization({
      runDbId: args.run.id as number,
      now: args.now,
    }))
  ) {
    log('finalizeIfUnclaimed: run=%s already settling', args.run.publicId);
    return false;
  }

  await finalizeEvalRun({
    run: args.run,
    projectId: args.projectId,
    settlement: args.settlement,
  });
  return true;
};
