import { db } from '../db';
import { DomainError } from '../errors';
import type { PlaybookCaseRow } from './playbookCaseStore';
import { isUniqueViolationOf } from './uniqueViolation';

const REUSABLE_CASE_INDEX =
  'playbook_cases_playbook_id_actor_id_reusable_subject_unique';

type Reusable = { playbookId: number; actorDbId: number; subject: string };

/**
 * Whether a create returns the actor's existing case. Reuse is keyed by the
 * actor, so a request asking for it names one.
 */
export const readReuseExisting = (args: {
  reuseExisting: unknown;
  actorId: unknown;
}): boolean => {
  if (args.reuseExisting === undefined || args.reuseExisting === false) {
    return false;
  }
  if (args.reuseExisting !== true) {
    throw new DomainError(
      'VALIDATION_FAILED',
      'reuse_existing must be a boolean.'
    );
  }
  if (args.actorId === undefined || args.actorId === null) {
    throw new DomainError(
      'VALIDATION_FAILED',
      'reuse_existing requires actor_id: a case is reused per actor.'
    );
  }
  return true;
};

/** The actor's oldest case on this playbook and subject. */
const findReusableCase = async (
  args: Reusable
): Promise<PlaybookCaseRow | null> => {
  return db.PlaybookCase.findOne({
    where: {
      playbookId: args.playbookId,
      actorId: args.actorDbId,
      subject: args.subject,
    },
    order: [
      ['createdAt', 'ASC'],
      ['id', 'ASC'],
    ],
  });
};

/**
 * The actor's case, else the one `insert` makes. When a concurrent request
 * inserts first, the unique index refuses this insert and the winner's case is
 * returned.
 */
export const findOrInsertReusableCase = async (args: {
  reusable: Reusable;
  insert: () => Promise<PlaybookCaseRow>;
}): Promise<{ row: PlaybookCaseRow; created: boolean }> => {
  const found = await findReusableCase(args.reusable);
  if (found) return { row: found, created: false };
  try {
    return { row: await args.insert(), created: true };
  } catch (error) {
    if (!isUniqueViolationOf({ error, index: REUSABLE_CASE_INDEX })) {
      throw error;
    }
    const existing = await findReusableCase(args.reusable);
    if (!existing) throw error;
    return { row: existing, created: false };
  }
};
