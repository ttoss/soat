import { db } from '../db';
import { notFound } from '../errors';
import { type DeciderEscalation, storedEscalation } from './deciderEscalation';
import {
  type DeciderQuestions,
  parseDeciderQuestions,
} from './deciderQuestions';
import { deciderQuestionsOf, type DeciderRow } from './deciders';

/** A question set a decision is answered under, with its escalation. */
export type DeciderQuestionSet = {
  version: number;
  questions: DeciderQuestions;
  escalation: DeciderEscalation | null;
};

/**
 * The decider's live question set, or the archived one at `version` — what a
 * caller that pinned a version earlier (an eval run) is answered under.
 */
export const deciderQuestionSetAt = async (args: {
  decider: DeciderRow;
  version?: number;
}): Promise<DeciderQuestionSet> => {
  const { decider } = args;
  if (args.version === undefined || args.version === decider.version) {
    return {
      version: decider.version,
      questions: deciderQuestionsOf(decider),
      escalation: storedEscalation(decider.escalation),
    };
  }
  const archived = await db.DeciderVersion.findOne({
    where: { deciderId: decider.id as number, version: args.version },
  });
  /* istanbul ignore next -- versions are append-only and a pin is always one
     the decider held. */
  if (!archived) {
    throw notFound({
      noun: `Decider '${decider.publicId}' version`,
      id: String(args.version),
    });
  }
  const { questions, escalation } = archived.config as {
    questions: unknown;
    escalation?: unknown;
  };
  return {
    version: args.version,
    questions: parseDeciderQuestions(questions),
    escalation: storedEscalation(escalation),
  };
};
