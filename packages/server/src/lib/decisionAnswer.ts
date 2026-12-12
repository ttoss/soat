import createDebug from 'debug';

import { db } from '../db';
import { DomainError } from '../errors';
import {
  type ChoiceQuestion,
  type DeciderQuestion,
  type DeciderQuestions,
  type DecisionAnswer,
  parseDeciderQuestions,
  type PredicateQuestion,
  type ScoreQuestion,
} from './deciderQuestions';
import type { AnsweredBy } from './decisionBackends';
import {
  announceDecision,
  answerPending,
  type DecisionRow,
  decisions,
  expirePending,
  mapDecision,
  type MappedDecision,
} from './decisionRecord';
import { isPlainObject } from './plainObject';
import type { RequestPrincipal } from './principals';

const log = createDebug('naturali-engine:decisions');

/**
 * A person's answer to a `pending` decision: one entry per question, each
 * inside its answer space, stored in the shape a machine's answers have.
 */

const invalid = (path: string, message: string): DomainError => {
  return new DomainError('VALIDATION_FAILED', `${path} ${message}`, { path });
};

const FIELD_OF: Record<DeciderQuestion['type'], string> = {
  predicate: 'probability',
  choice: 'choice',
  score: 'score',
};

type Reader<Q extends DeciderQuestion> = (args: {
  at: string;
  question: Q;
  value: unknown;
}) => DecisionAnswer;

const readPredicate: Reader<PredicateQuestion> = ({ at, question, value }) => {
  if (value !== 0 && value !== 1) throw invalid(at, 'must be 0 or 1.');
  return { type: 'predicate', name: question.name, probability: value };
};

const readChoice: Reader<ChoiceQuestion> = ({ at, question, value }) => {
  const declared = question.choices.some((choice) => {
    return choice.value === value;
  });
  if (typeof value !== 'string' || !declared) {
    throw invalid(at, "must be one of the question's choice values.");
  }
  return { type: 'choice', name: question.name, choice: value };
};

const readScore: Reader<ScoreQuestion> = ({ at, question, value }) => {
  const top = question.levels.length - 1;
  const inRange =
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= top;
  if (!inRange) throw invalid(at, `must be a level index in 0–${top}.`);
  return { type: 'score', name: question.name, score: value };
};

const readAnswer = (args: {
  path: string;
  question: DeciderQuestion;
  answer: Record<string, unknown>;
}): DecisionAnswer => {
  const { path, question, answer } = args;
  const field = FIELD_OF[question.type];
  for (const key of Object.keys(answer)) {
    if (key !== 'name' && key !== field) {
      throw invalid(
        `${path}.${key}`,
        `is not part of a '${question.type}' answer, which takes '${field}'.`
      );
    }
  }
  const read = { at: `${path}.${field}`, value: answer[field] };
  switch (question.type) {
    case 'predicate':
      return readPredicate({ ...read, question });
    case 'choice':
      return readChoice({ ...read, question });
    case 'score':
      return readScore({ ...read, question });
  }
};

/** Reads the answers in question order, or throws naming the path at fault. */
export const parsePersonAnswers = (args: {
  questions: DeciderQuestions;
  answers: unknown;
}): DecisionAnswer[] => {
  if (!Array.isArray(args.answers)) {
    throw invalid('answers', 'must be an array.');
  }
  const byName = new Map<
    string,
    { path: string; answer: Record<string, unknown> }
  >();
  for (const [index, answer] of args.answers.entries()) {
    const path = `answers[${index}]`;
    if (!isPlainObject(answer)) throw invalid(path, 'must be an object.');
    const { name } = answer;
    if (
      typeof name !== 'string' ||
      !args.questions.some((question) => {
        return question.name === name;
      })
    ) {
      throw invalid(`${path}.name`, 'names no question.');
    }
    if (byName.has(name)) throw invalid(path, `answers '${name}' twice.`);
    byName.set(name, { path, answer });
  }
  return args.questions.map((question) => {
    const entry = byName.get(question.name);
    if (!entry) {
      throw invalid('answers', `has no answer to '${question.name}'.`);
    }
    return readAnswer({ ...entry, question });
  });
};

const notPending = (row: DecisionRow): DomainError => {
  if (row.status === 'expired') {
    return new DomainError(
      'DECISION_EXPIRED',
      `Decision '${row.publicId}' expired unanswered.`,
      { decision_id: row.publicId }
    );
  }
  return new DomainError(
    'DECISION_NOT_PENDING',
    `Decision '${row.publicId}' is ${row.status}, not pending.`,
    { decision_id: row.publicId, status: row.status }
  );
};

/** The question set the decision was opened under. */
const questionsOf = async (row: DecisionRow): Promise<DeciderQuestions> => {
  if (row.questions) return parseDeciderQuestions(row.questions);
  const decider = await db.Decider.findOne({
    where: { publicId: row.deciderId, projectId: row.projectId },
    attributes: ['id'],
  });
  const archived = decider
    ? await db.DeciderVersion.findOne({
        where: { deciderId: decider.id, version: row.deciderVersion },
      })
    : null;
  /* istanbul ignore next -- deleting a decider expires its pending decisions. */
  if (!archived) throw notPending(row);
  return parseDeciderQuestions(
    (archived.config as { questions: unknown }).questions
  );
};

/** Settles the decision as expired when its deadline passed unanswered. */
const expiredError = async (row: DecisionRow): Promise<DomainError> => {
  if (await expirePending({ where: { id: row.id }, now: new Date() })) {
    await announceDecision({ decisionDbId: row.id as number });
  }
  return notPending(await decisions.reload(row));
};

export const answerDecision = async (args: {
  projectIds?: number[];
  id: string;
  answers: unknown;
  principal: RequestPrincipal;
}): Promise<MappedDecision> => {
  log('answerDecision: id=%s', args.id);
  const row = await decisions.getByPublicId({
    projectIds: args.projectIds,
    id: args.id,
  });
  if (row.status !== 'pending') throw notPending(row);
  const now = new Date();
  if (row.expiresAt && row.expiresAt <= now) throw await expiredError(row);

  const answers = parsePersonAnswers({
    questions: await questionsOf(row),
    answers: args.answers,
  });
  const answeredBy: AnsweredBy = {
    type: args.principal.principalType,
    id: args.principal.principalId,
    acts_for: args.principal.actsFor,
  };
  const written = await answerPending({
    decisionDbId: row.id as number,
    answers,
    answeredBy,
    now,
  });
  if (!written) {
    const current = await decisions.reload(row);
    throw current.status === 'pending'
      ? await expiredError(current)
      : notPending(current);
  }
  await announceDecision({ decisionDbId: row.id as number });
  return mapDecision(await decisions.reload(row));
};
