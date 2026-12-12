import { DomainError } from '../errors';
import { answersByName, type DecisionAnswer } from './deciderQuestions';
import { evaluateLogic, isLogic, logicProblem } from './jsonLogicMapping';
import { isPlainObject } from './plainObject';
import { type StoredError, toStoredError } from './storedError';

/**
 * A machine-answered decider's hand-over to a person: `when` reads the
 * machine's answers, and a decision it holds for waits `expires_in` seconds
 * for a person's answer.
 */

export type DeciderEscalation = { when: object; expires_in: number };

/** Bounds of every `expires_in`, a decision's or an escalation's. */
export const EXPIRES_IN_MIN = 60;
export const EXPIRES_IN_MAX = 30 * 24 * 60 * 60;
export const EXPIRES_IN_DEFAULT = 24 * 60 * 60;

/** Reads an `expires_in`, defaulted when absent. */
export const parseExpiresIn = (args: {
  value: unknown;
  path: string;
}): number => {
  const { value } = args;
  if (value === undefined) return EXPIRES_IN_DEFAULT;
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < EXPIRES_IN_MIN ||
    value > EXPIRES_IN_MAX
  ) {
    throw new DomainError(
      'VALIDATION_FAILED',
      `${args.path} must be an integer number of seconds in ${EXPIRES_IN_MIN}–${EXPIRES_IN_MAX}.`
    );
  }
  return value;
};

/**
 * Reads `escalation`, or null for none. Refused for a person answerer, who has
 * no one to hand over to.
 */
export const parseDeciderEscalation = (args: {
  escalation: unknown;
  answererType: string;
}): DeciderEscalation | null => {
  const { escalation } = args;
  if (escalation === undefined || escalation === null) return null;
  if (args.answererType === 'person') {
    throw new DomainError(
      'VALIDATION_FAILED',
      'escalation hands a machine answer to a person; a person answerer takes none.'
    );
  }
  if (!isPlainObject(escalation)) {
    throw new DomainError(
      'VALIDATION_FAILED',
      'escalation must be an object: { when, expires_in }.'
    );
  }
  const { when } = escalation;
  if (!isLogic(when)) {
    throw new DomainError(
      'VALIDATION_FAILED',
      'escalation.when must be a JSON Logic expression.'
    );
  }
  const problem = logicProblem(when);
  if (problem) {
    throw new DomainError(
      'VALIDATION_FAILED',
      `escalation.when does not compile: ${problem}`
    );
  }
  return {
    when: when as object,
    expires_in: parseExpiresIn({
      value: escalation.expires_in,
      path: 'escalation.expires_in',
    }),
  };
};

/** An escalation as stored, or null; written only through the parser above. */
export const storedEscalation = (value: unknown): DeciderEscalation | null => {
  if (!isPlainObject(value) || !isPlainObject(value.when)) return null;
  return {
    when: value.when,
    expires_in:
      typeof value.expires_in === 'number'
        ? value.expires_in
        : EXPIRES_IN_DEFAULT,
  };
};

/** JSON Logic truthiness: an empty array is false. */
const truthy = (value: unknown): boolean => {
  return Array.isArray(value) ? value.length > 0 : Boolean(value);
};

/**
 * Whether the machine's answers hand the decision to a person: `when` holds,
 * or cannot be evaluated, which escalates with the evaluation's error.
 */
export const escalationVerdict = (args: {
  when: object;
  answers: DecisionAnswer[];
}): { escalate: boolean; error: StoredError | null } => {
  try {
    const held = evaluateLogic(args.when, {
      answers: args.answers,
      answers_by_name: answersByName(args.answers),
    });
    return { escalate: truthy(held), error: null };
  } catch (error) {
    return {
      escalate: true,
      error: toStoredError({
        error,
        opaque: {
          code: 'EXPRESSION_FAILED',
          message: 'escalation.when could not be evaluated.',
        },
        label: 'decision escalation',
      }),
    };
  }
};
