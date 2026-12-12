import createDebug from 'debug';

import { db } from '../db';
import { DomainError } from '../errors';
import { outliveCaller } from './callerSignal';
import {
  answererOf,
  answererStarts,
  resolveAnswerer,
  type ResolvedAnswerer,
  type WireAnswerer,
} from './deciderAnswerer';
import {
  type DeciderEscalation,
  escalationVerdict,
  parseExpiresIn,
} from './deciderEscalation';
import { parseDecisionInput } from './deciderInput';
import {
  type DeciderQuestions,
  parseDeciderQuestions,
} from './deciderQuestions';
import { deciderQuestionSetAt } from './deciderQuestionSet';
import { deciders } from './deciders';
import {
  admitDecisionBackend,
  type DecisionEvaluation,
  type DecisionOutcome,
  failedOutcome,
} from './decisionBackends';
import {
  announceDecision,
  DECISION_LEASE_MS,
  decisions,
  type DecisionStatus,
  findDecisionRows,
  mapDecision,
  type MappedDecision,
  settleUnsettled,
} from './decisionRecord';
import { loggableError } from './loggableError';
import { type Page, paginatedList } from './pagination';
import { projectScopeWhere } from './projectScope';
import { resourceWorkAuthority } from './resourceWork';
import { gateStart } from './startGate';
import { timeRangeWhere } from './timeRange';
import type { WorkAuthority } from './workAuthority';

export {
  DECISION_STATUSES,
  decisions,
  mapDecision,
  type MappedDecision,
  type WireProposedAction,
} from './decisionRecord';

const log = createDebug('naturali-engine:decisions');

/**
 * Requesting a decision, for a decider or for questions sent with the
 * request. Everything that can refuse a request runs before the row is
 * written, so a refusal is a `4xx` and never a polled failure. A person's
 * decision is written `pending`; a machine's is evaluated, then settles or,
 * under its decider's `escalation`, waits on a person.
 */

/**
 * What a caller does with a decision a person may answer: `wait` leaves it
 * `pending`; `machine_only` refuses a person answerer and never escalates;
 * `settled_only` also refuses a decider that escalates.
 */
export type PersonAnswers = 'wait' | 'machine_only' | 'settled_only';

const waitsOnPersonError = (deciderId: string): DomainError => {
  return new DomainError(
    'DECIDER_WAITS_ON_PERSON',
    `Decider '${deciderId}' can leave a decision waiting on a person, which this caller cannot wait for.`,
    { decider_id: deciderId }
  );
};

type Escalation = { when: object; expiresIn: number; answerer: WireAnswerer };

/** The machine's answer, or the hand-over to a person it escalates to. */
const escalatedOutcome = (args: {
  outcome: DecisionOutcome;
  escalation: Escalation;
}) => {
  const { outcome, escalation } = args;
  if (outcome.status === 'completed') {
    const verdict = escalationVerdict({
      when: escalation.when,
      answers: outcome.answers,
    });
    if (!verdict.escalate) {
      return { status: 'completed' as const, outcome };
    }
    return {
      status: 'pending' as const,
      expiresInSeconds: escalation.expiresIn,
      escalatedFrom: {
        answerer: escalation.answerer,
        answers: outcome.answers,
        error: verdict.error,
        generation_id: outcome.generationId,
      },
    };
  }
  return {
    status: 'pending' as const,
    expiresInSeconds: escalation.expiresIn,
    escalatedFrom: {
      answerer: escalation.answerer,
      answers: null,
      error: outcome.error,
      generation_id: null,
    },
  };
};

/**
 * Runs the backend and settles the decision. Never throws: a failure after
 * admission is recorded on the decision, since a background caller has no
 * request left to receive it.
 */
const evaluateDecision = async (args: {
  decisionDbId: number;
  evaluation: DecisionEvaluation;
  escalation: Escalation | null;
}): Promise<void> => {
  await db.Decision.update(
    { status: 'running' },
    { where: { id: args.decisionDbId, status: 'queued' } }
  );

  let outcome: DecisionOutcome;
  try {
    outcome = await args.evaluation.answer();
  } catch (error) {
    outcome = failedOutcome({
      error,
      opaque: args.evaluation.opaqueFailure,
    });
  }

  const written = await settleUnsettled({
    decisionDbId: args.decisionDbId,
    write: args.escalation
      ? escalatedOutcome({ outcome, escalation: args.escalation })
      : outcome.status === 'completed'
        ? { status: 'completed', outcome }
        : { status: 'failed', error: outcome.error },
  });
  if (written) await announceDecision(args);
};

type DecisionRecord = {
  projectId: number;
  deciderId: string | null;
  deciderVersion: number | null;
  questions: DeciderQuestions | null;
  answerer: WireAnswerer;
  input: unknown;
  metadata?: Record<string, unknown>;
};

const rowOf = (args: DecisionRecord) => {
  return {
    projectId: args.projectId,
    deciderId: args.deciderId,
    deciderVersion: args.deciderVersion,
    questions: args.questions,
    answererType: args.answerer.type,
    answererId: args.answerer.id ?? null,
    metadata: args.metadata ?? null,
  };
};

/** Writes a person's decision `pending`; nothing evaluates it. */
const recordForPerson = async (
  args: DecisionRecord & { expiresIn: number }
): Promise<MappedDecision> => {
  const decision = await db.Decision.create({
    ...rowOf(args),
    status: 'pending',
    input: args.input,
    expiresAt: new Date(Date.now() + args.expiresIn * 1000),
  });
  log('recordForPerson: created id=%s', decision.publicId);
  await announceDecision({ decisionDbId: decision.id as number });
  return mapDecision(await decisions.reload(decision));
};

/** Writes the admitted decision, then evaluates it now or in the background. */
const recordAndEvaluate = async (
  args: DecisionRecord & {
    wait: boolean;
    evaluation: DecisionEvaluation;
    escalation: DeciderEscalation | null;
  }
): Promise<MappedDecision> => {
  const { escalation } = args;
  const decision = await db.Decision.create({
    ...rowOf(args),
    status: 'queued',
    // Kept only where a person may come to answer it.
    input: escalation ? args.input : null,
    escalationExpiresIn: escalation?.expires_in ?? null,
    leaseExpiresAt: new Date(Date.now() + DECISION_LEASE_MS),
  });
  log('recordAndEvaluate: created id=%s', decision.publicId);

  const evaluate = () => {
    return evaluateDecision({
      decisionDbId: decision.id as number,
      evaluation: args.evaluation,
      escalation: escalation
        ? {
            when: escalation.when,
            expiresIn: escalation.expires_in,
            answerer: args.answerer,
          }
        : null,
    });
  };

  if (args.wait) {
    await evaluate();
    return mapDecision(await decisions.reload(decision));
  }

  // Read before the evaluation starts, whose first write moves the row to
  // `running`: the background answer is the decision as it was admitted.
  const queued = mapDecision(await decisions.reload(decision));
  outliveCaller(() => {
    void evaluate().catch((error: unknown) => {
      log(
        'recordAndEvaluate: evaluation failed id=%s %o',
        decision.publicId,
        loggableError(error)
      );
    });
  });
  return queued;
};

const refuseMachineExpiry = (expiresIn: unknown): void => {
  if (expiresIn === undefined) return;
  throw new DomainError(
    'VALIDATION_FAILED',
    'expires_in sets how long a person has to answer; a machine answerer takes none.'
  );
};

export const createDecision = async (args: {
  projectIds?: number[];
  deciderId: string;
  input: unknown;
  metadata?: Record<string, unknown>;
  wait: boolean;
  expiresIn?: unknown;
  /**
   * Who asked, held to the decider's `policy_ids` for its backend. Borrowed,
   * not stored: evaluation never outlives this process, since an interrupted
   * decision is failed rather than re-run.
   */
  authority: WorkAuthority | null;
  /** Answer under this archived question set rather than the live one. */
  version?: number;
  /**
   * The workload the decision serves, metered on its generation or tool call
   * (`admitDecisionBackend`).
   */
  source: string;
  personAnswers: PersonAnswers;
}): Promise<MappedDecision> => {
  log('createDecision: deciderId=%s wait=%s', args.deciderId, args.wait);

  const decider = await deciders.getByPublicId({
    projectIds: args.projectIds,
    id: args.deciderId,
  });
  await gateStart({
    type: 'decider',
    id: decider.publicId as string,
    projectId: decider.projectId,
    authority: args.authority,
  });
  const questionSet = await deciderQuestionSetAt({
    decider,
    version: args.version,
  });
  const answerer = answererOf(decider);
  const record: DecisionRecord = {
    projectId: decider.projectId,
    deciderId: decider.publicId,
    deciderVersion: questionSet.version,
    questions: null,
    answerer,
    input: args.input,
    metadata: args.metadata,
  };

  if (answerer.type === 'person') {
    if (args.personAnswers !== 'wait')
      throw waitsOnPersonError(decider.publicId);
    parseDecisionInput(args.input);
    return recordForPerson({
      ...record,
      expiresIn: parseExpiresIn({ value: args.expiresIn, path: 'expires_in' }),
    });
  }
  refuseMachineExpiry(args.expiresIn);
  if (args.personAnswers === 'settled_only' && questionSet.escalation) {
    throw waitsOnPersonError(decider.publicId);
  }

  const evaluation = await admitDecisionBackend({
    projectIds: args.projectIds,
    projectId: decider.projectId,
    agent: decider.agent,
    tool: decider.tool,
    questions: questionSet.questions,
    input: args.input,
    authority: await resourceWorkAuthority({
      carrier: 'deciders',
      id: decider.publicId as string,
      projectId: decider.projectId,
      startedBy: args.authority,
      starts: answererStarts(decider),
    }),
    source: args.source,
  });

  return recordAndEvaluate({
    ...record,
    wait: args.wait,
    evaluation,
    escalation: args.personAnswers === 'wait' ? questionSet.escalation : null,
  });
};

/**
 * A decision whose questions come with the request rather than from a
 * decider, answered by the answerer the request names. The questions are
 * stored on the decision, since no version names them.
 */
export const createInlineDecision = async (args: {
  projectId: number;
  answerer: unknown;
  questions: unknown;
  input: unknown;
  metadata?: Record<string, unknown>;
  wait: boolean;
  expiresIn?: unknown;
  authority: WorkAuthority | null;
  /**
   * The workload the decision serves, metered on its generation or tool call
   * (`admitDecisionBackend`).
   */
  source: string;
}): Promise<MappedDecision> => {
  log('createInlineDecision: projectId=%d wait=%s', args.projectId, args.wait);

  const questions = parseDeciderQuestions(args.questions);
  const answerer: ResolvedAnswerer = await resolveAnswerer({
    projectId: args.projectId,
    answerer: args.answerer,
  });
  const record: DecisionRecord = {
    projectId: args.projectId,
    deciderId: null,
    deciderVersion: null,
    questions,
    answerer: answererOf(answerer),
    input: args.input,
    metadata: args.metadata,
  };
  if (answerer.type === 'person') {
    parseDecisionInput(args.input);
    return recordForPerson({
      ...record,
      expiresIn: parseExpiresIn({ value: args.expiresIn, path: 'expires_in' }),
    });
  }
  refuseMachineExpiry(args.expiresIn);
  const evaluation = await admitDecisionBackend({
    projectIds: [args.projectId],
    projectId: args.projectId,
    agent: answerer.agent,
    tool: answerer.tool,
    questions,
    input: args.input,
    authority: args.authority,
    source: args.source,
  });

  return recordAndEvaluate({
    ...record,
    wait: args.wait,
    evaluation,
    escalation: null,
  });
};

export const listDecisions = async (args: {
  projectIds?: number[];
  deciderId?: string;
  statuses?: readonly DecisionStatus[];
  answererTypes?: readonly string[];
  sourceTypes?: readonly string[];
  expiresFrom?: Date;
  expiresTo?: Date;
  limit?: number;
  cursor?: string;
}): Promise<Page<MappedDecision>> => {
  log('listDecisions: projectIds=%o', args.projectIds);
  const where: Record<string, unknown> = {};
  Object.assign(where, projectScopeWhere({ projectIds: args.projectIds }));
  if (args.deciderId !== undefined) where.deciderId = args.deciderId;
  if (args.statuses?.length) where.status = args.statuses;
  if (args.answererTypes?.length) where.answererType = args.answererTypes;
  if (args.sourceTypes?.length) where.sourceType = args.sourceTypes;
  const expiresAt = timeRangeWhere({
    from: args.expiresFrom,
    to: args.expiresTo,
  });
  if (expiresAt) where.expiresAt = expiresAt;

  return paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: {
      projectIds: args.projectIds,
      deciderId: args.deciderId,
      statuses: args.statuses,
      answererTypes: args.answererTypes,
      sourceTypes: args.sourceTypes,
      expiresFrom: args.expiresFrom,
      expiresTo: args.expiresTo,
    },
    where,
    order: [['createdAt', 'DESC']],
    query: ({ where: pageWhere, limit, order }) => {
      return findDecisionRows({ where: pageWhere, limit, order });
    },
    map: mapDecision,
  });
};

export const getDecision = async (args: {
  projectIds?: number[];
  id: string;
}): Promise<MappedDecision> => {
  log('getDecision: id=%s', args.id);
  return mapDecision(await decisions.getByPublicId(args));
};
