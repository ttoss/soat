/**
 * Resolving the public-id filters `list-generations` accepts into the internal
 * ids a `where` clause needs.
 *
 * Its own module because it only serves the list query, while `generations.ts`
 * writes and updates generation records. The resolution itself is shared
 * (`scopedIdFilters.ts`); what lives here is which column each filter fills.
 */
import { db } from '../db';
import type { ScopedIdResource } from './scopedIdFilters';
import { applyScopedIdFilters, resolveScopedIds } from './scopedIdFilters';

type GenerationScopeFilters = {
  agentId?: string;
  traceId?: string;
  initiatorGenerationId?: string;
  sessionId?: string;
  originSessionId?: string;
  actorId?: string;
  playbookCaseId?: string;
};

// `actorId` fills `startedByActorId`: the generation names who started it,
// while the usage event copies the same actor under its own column.
const SCOPED_FILTERS: ReadonlyArray<{
  key: Exclude<keyof GenerationScopeFilters, 'playbookCaseId'>;
  column: string;
  resource: ScopedIdResource;
}> = [
  { key: 'agentId', column: 'agentId', resource: 'agent' },
  { key: 'traceId', column: 'traceId', resource: 'trace' },
  {
    key: 'initiatorGenerationId',
    column: 'initiatorGenerationId',
    resource: 'generation',
  },
  { key: 'sessionId', column: 'sessionId', resource: 'session' },
  { key: 'originSessionId', column: 'originSessionId', resource: 'session' },
  { key: 'actorId', column: 'startedByActorId', resource: 'actor' },
];

/** The generations whose tool calls wrote an entry of the case. */
const writersOfCase = async (args: {
  playbookCaseId: string;
  projectIds?: number[];
}): Promise<number[] | null> => {
  const ids = await resolveScopedIds({
    filters: [
      {
        key: 'caseId',
        resource: 'playbookCase',
        publicId: args.playbookCaseId,
      },
    ],
    ...(args.projectIds !== undefined ? { projectIds: args.projectIds } : {}),
  });
  if (!ids?.caseId) return null;
  const entries = await db.PlaybookEntry.findAll({
    where: { caseId: ids.caseId },
    attributes: ['generationId'],
    group: ['generationId'],
  });
  return entries.flatMap((entry) => {
    return entry.generationId === null ? [] : [entry.generationId];
  });
};

// Resolves the publicId filters into `where` (mutating it). Returns false when
// a referenced resource does not exist in scope.
export const applyGenerationScopeFilters = async (
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  where: Record<string, any>,
  args: GenerationScopeFilters & { projectIds?: number[] }
): Promise<boolean> => {
  if (args.playbookCaseId !== undefined) {
    const writers = await writersOfCase({
      playbookCaseId: args.playbookCaseId,
      ...(args.projectIds !== undefined ? { projectIds: args.projectIds } : {}),
    });
    if (!writers?.length) return false;
    where.id = writers;
  }
  return applyScopedIdFilters({
    where,
    filters: SCOPED_FILTERS.map((filter) => {
      return {
        key: filter.column,
        resource: filter.resource,
        publicId: args[filter.key],
      };
    }),
    ...(args.projectIds !== undefined ? { projectIds: args.projectIds } : {}),
  });
};
