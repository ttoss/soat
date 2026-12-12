import { DomainError } from '../errors';
import { isPlainObject } from './plainObject';

/**
 * The `approval` question: whether a person lets the action a decision
 * proposes run. Only a decision the engine opens holds one, and it holds
 * nothing else, so a decision is an approval exactly when its question set is
 * this one.
 */

export const APPROVAL_QUESTION_NAME = 'approval';

export type ApprovalQuestion = {
  type: 'approval';
  name: string;
  instructions: string;
};

export const APPROVAL_QUESTION: ApprovalQuestion = {
  type: 'approval',
  name: APPROVAL_QUESTION_NAME,
  instructions: 'Approve or reject the proposed action.',
};

export type ApprovalAnswer = {
  type: 'approval';
  name: string;
  approved: boolean;
  reason: string | null;
  arguments: Record<string, unknown> | null;
};

const ANSWER_FIELDS: ReadonlySet<string> = new Set([
  'name',
  'approved',
  'reason',
  'arguments',
]);

/** The approval question a stored question set holds, when it holds one. */
export const approvalQuestionOf = (
  questions: unknown
): ApprovalQuestion | null => {
  if (!Array.isArray(questions) || questions.length !== 1) return null;
  const [question] = questions as unknown[];
  if (!isPlainObject(question) || question.type !== 'approval') return null;
  return {
    type: 'approval',
    name: String(question.name),
    instructions: String(question.instructions),
  };
};

/** The approval answer a settled decision holds, when it holds one. */
export const approvalAnswerOf = (answers: unknown): ApprovalAnswer | null => {
  if (!Array.isArray(answers)) return null;
  const answer: unknown = answers[0];
  if (!isPlainObject(answer) || answer.type !== 'approval') return null;
  return {
    type: 'approval',
    name: String(answer.name),
    approved: answer.approved === true,
    reason: typeof answer.reason === 'string' ? answer.reason : null,
    arguments: isPlainObject(answer.arguments) ? answer.arguments : null,
  };
};

const invalid = (path: string, message: string): DomainError => {
  return new DomainError('VALIDATION_FAILED', `${path} ${message}`, { path });
};

const assertOnlyAnswerFields = (args: {
  path: string;
  answer: Record<string, unknown>;
}): void => {
  for (const key of Object.keys(args.answer)) {
    if (!ANSWER_FIELDS.has(key)) {
      throw invalid(
        `${args.path}.${key}`,
        "is not part of an 'approval' answer, which takes 'approved', 'reason' and 'arguments'."
      );
    }
  }
};

/** The `reason`: optional on an approval, required on a rejection. */
const readReason = (args: {
  path: string;
  approved: boolean;
  reason: unknown;
}): string | null => {
  const { reason } = args;
  if (reason !== undefined && typeof reason !== 'string') {
    throw invalid(`${args.path}.reason`, 'must be a string.');
  }
  if (!args.approved && (reason === undefined || reason.trim() === '')) {
    throw invalid(`${args.path}.reason`, 'is required when approved is false.');
  }
  return reason ?? null;
};

/** The edited `arguments`: an object, and on an approval only. */
const readArguments = (args: {
  path: string;
  approved: boolean;
  value: unknown;
}): Record<string, unknown> | null => {
  if (args.value === undefined) return null;
  if (!args.approved) {
    throw invalid(
      `${args.path}.arguments`,
      'edits the action an approval runs; a rejection takes none.'
    );
  }
  if (!isPlainObject(args.value)) {
    throw new DomainError(
      'DECISION_INVALID_EDIT',
      'edited arguments must be a JSON object.'
    );
  }
  return args.value;
};

/**
 * Reads a person's answer to an approval question. Edited `arguments` are
 * checked against the proposed action by the caller (`assertValidEdit`).
 */
export const readApprovalAnswer = (args: {
  path: string;
  question: ApprovalQuestion;
  answer: Record<string, unknown>;
}): ApprovalAnswer => {
  const { path, answer } = args;
  assertOnlyAnswerFields({ path, answer });
  const { approved } = answer;
  if (typeof approved !== 'boolean') {
    throw invalid(`${path}.approved`, 'must be true or false.');
  }
  return {
    type: 'approval',
    name: args.question.name,
    approved,
    reason: readReason({ path, approved, reason: answer.reason }),
    arguments: readArguments({ path, approved, value: answer.arguments }),
  };
};
