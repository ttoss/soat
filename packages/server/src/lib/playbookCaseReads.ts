import createDebug from 'debug';

import { db } from '../db';
import { DomainError } from '../errors';
import { paginatedList } from './pagination';
import { caseDefinition, caseStates, playbookCases } from './playbookCases';
import {
  type PlaybookCaseStatesOf,
  upstreamCaseStates,
} from './playbookCaseUpstreams';
import type { PlaybookDefinition } from './playbookDefinition';
import { nodesByKey, upstreamOf } from './playbookGraph';
import {
  type PlaybookMissingInput,
  playbookMissingInputs,
} from './playbookMissing';
import { missingInstructions } from './playbookMissingInstructions';
import { servedPrincipal } from './principals';

const log = createDebug('naturali-engine:playbookCases');

type CaseStates = Awaited<ReturnType<PlaybookCaseStatesOf>>;
type MissingWaves = (PlaybookMissingInput & { case_id: string })[][];
type Definitions = Map<string, PlaybookDefinition>;

/** Wave `i` of every list, together. */
const mergeWaves = (lists: MissingWaves[]): MissingWaves => {
  const merged: MissingWaves = [];
  for (const waves of lists) {
    for (const [index, wave] of waves.entries()) {
      merged[index] = [...(merged[index] ?? []), ...wave];
    }
  }
  return merged;
};

/**
 * A case's missing inputs before `node`, and those of every bound case an
 * upstream node before it pulls from, each with the case that holds it: one
 * read lists everything to ask, and each answer is written to its own case.
 */
const missingAcrossCases = async (args: {
  states: CaseStates;
  node: string;
  definitions: Definitions;
}): Promise<MissingWaves> => {
  const { states } = args;
  args.definitions.set(states.publicId, states.definition);
  const own = playbookMissingInputs({
    definition: states.definition,
    views: states.views,
    node: args.node,
  }).map((wave) => {
    return wave.map((input) => {
      return { case_id: states.publicId, ...input };
    });
  });

  const pulls = [
    ...upstreamOf({ definition: states.definition, node: args.node }),
  ]
    .map((key) => {
      return nodesByKey({ definition: states.definition }).get(key)?.upstream;
    })
    .filter((ref) => {
      return ref !== undefined;
    });
  if (pulls.length === 0) return own;

  const bound = await upstreamCaseStates({
    caseDbId: states.caseDbId,
    statesOf: caseStates,
  });
  const upstream = await Promise.all(
    pulls.map((ref) => {
      const upstreamStates = bound.get(ref.name);
      return upstreamStates?.views.has(ref.node_id)
        ? missingAcrossCases({
            states: upstreamStates,
            node: ref.node_id,
            definitions: args.definitions,
          })
        : [];
    })
  );
  return mergeWaves([...upstream, own]);
};

/**
 * The manual inputs still to fill before `node` can be reached, in waves: an
 * agent asks for the first wave first, since nothing later can run before it.
 * Each names its case: a bound upstream case's inputs are listed too. Without
 * `node`, one entry per final node: final nodes can need different inputs.
 * Beside the waves, the instructions of the cases and nodes they list.
 */
export const getPlaybookCaseMissing = async (args: {
  projectIds?: number[];
  id: string;
  node: unknown;
}) => {
  log('getPlaybookCaseMissing: id=%s node=%s', args.id, args.node);
  const row = await playbookCases.getByPublicId(args);
  const definition = await caseDefinition({ row });
  const byKey = nodesByKey({ definition });

  if (
    args.node !== undefined &&
    (typeof args.node !== 'string' || !byKey.has(args.node))
  ) {
    throw new DomainError(
      'VALIDATION_FAILED',
      `node_id must name a node of the case's playbook version.`,
      { node_id: args.node }
    );
  }

  const states = await caseStates({ caseDbId: row.id as number });
  const missingAt = async (node: string) => {
    const definitions: Definitions = new Map();
    const waves = await missingAcrossCases({ states, node, definitions });
    const instructions = missingInstructions({
      caseId: row.publicId,
      waves,
      definitions,
    });
    return { waves, instructions };
  };
  if (typeof args.node === 'string') {
    return {
      case_id: row.publicId,
      node_id: args.node,
      ...(await missingAt(args.node)),
    };
  }

  const finals = [...byKey.values()].filter((node) => {
    return node.final;
  });
  const nodes = await Promise.all(
    finals.map(async (node) => {
      return { node_id: node.id, ...(await missingAt(node.id)) };
    })
  );
  return { case_id: row.publicId, nodes };
};

const mapEntry = (row: InstanceType<(typeof db)['PlaybookEntry']>) => {
  return {
    id: row.publicId,
    revision: row.revision,
    node_id: row.node,
    kind: row.kind,
    input: row.field,
    value: row.value,
    basis: row.basis,
    playbook_version: row.playbookVersion,
    ...servedPrincipal({
      row,
      prefix: 'createdBy',
      wire: 'created_by_',
    }),
    on_behalf_of: row.onBehalfOf ?? null,
    generation_id: row.generation?.publicId ?? null,
    session_id: row.session?.publicId ?? null,
    created_at: row.createdAt,
  };
};

/** A case's entries, newest first: every value each field has held. */
export const listPlaybookCaseEntries = async (args: {
  projectIds?: number[];
  id: string;
  node?: string;
  limit?: number;
  cursor?: string;
}) => {
  log('listPlaybookCaseEntries: id=%s node=%s', args.id, args.node);
  const row = await playbookCases.getByPublicId(args);
  const where: Record<string, unknown> = { caseId: row.id as number };
  if (args.node !== undefined) where.node = args.node;

  return paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: { projectIds: args.projectIds, id: args.id, node: args.node },
    where,
    order: [['revision', 'DESC']],
    // A revision names one entry within a case.
    tiebreak: [],
    query: ({ where: pageWhere, limit, order }) => {
      return db.PlaybookEntry.findAll({
        where: pageWhere,
        include: [
          { model: db.Generation, attributes: ['publicId'] },
          { model: db.Session, attributes: ['publicId'] },
        ],
        order,
        limit,
      });
    },
    map: (entry) => {
      return mapEntry(entry);
    },
  });
};
