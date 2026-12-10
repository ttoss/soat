import { db } from '../db';
import { DomainError } from '../errors';
import { isPlainObject } from './plainObject';
import type { PlaybookCaseRow } from './playbookCaseStore';
import type { PlaybookDefinition } from './playbookDefinition';
import { isUniqueViolationOf } from './uniqueViolation';

const REUSABLE_CASE_INDEX =
  'playbook_cases_playbook_id_actor_id_reusable_subject_unique';

export type Reusable = {
  playbookId: number;
  actorDbId: number;
  subject: string;
};

/** Among an actor's cases, reuse picks the oldest. */
const OLDEST_FIRST: [string, string][] = [
  ['createdAt', 'ASC'],
  ['id', 'ASC'],
];

/**
 * Whether a create returns the actor's existing case. Reuse is keyed by the
 * actor, so a request asking for it names one. Request validation refuses a
 * non-boolean `reuse_existing` before it gets here.
 */
export const readReuseExisting = (args: {
  reuseExisting: unknown;
  actorId: unknown;
}): boolean => {
  if (args.reuseExisting !== true) return false;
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
    order: OLDEST_FIRST,
  });
};

/**
 * A reusing create's `upstreams`: each declared upstream `raw` does not name
 * bound to the actor's oldest case of that upstream's playbook. Any other
 * create's `raw` as is. `readCaseBindings` still checks every binding.
 */
export const withActorUpstreams = async (args: {
  definition: PlaybookDefinition;
  raw: unknown;
  reusable: Reusable | null;
}): Promise<unknown> => {
  if (args.reusable === null) return args.raw;
  const { actorDbId } = args.reusable;
  // The request schema holds a written `upstreams` to an object of strings.
  const named = isPlainObject(args.raw) ? args.raw : {};
  const upstreams: Record<string, unknown> = { ...named };
  for (const { name, playbook_id } of args.definition.upstreams ?? []) {
    if (Object.hasOwn(named, name)) continue;
    const found = await db.PlaybookCase.findOne({
      where: { actorId: actorDbId },
      include: [
        {
          model: db.Playbook,
          as: 'playbook',
          where: { publicId: playbook_id },
          attributes: [],
        },
      ],
      order: OLDEST_FIRST,
    });
    if (!found) {
      throw new DomainError(
        'PLAYBOOK_CASE_UPSTREAM_INVALID',
        `Upstream '${name}' reads a case of playbook '${playbook_id}', and the actor has none: create that case first.`,
        { upstream: name, playbook_id }
      );
    }
    upstreams[name] = found.publicId;
  }
  return upstreams;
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
