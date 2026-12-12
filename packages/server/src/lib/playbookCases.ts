import createDebug from 'debug';

import { db } from '../db';
import { ownerActorWhere, resolveOwnerActorDbId } from './actorOwnership';
import { type Page, paginatedList } from './pagination';
import { advancePlaybookCase } from './playbookCascade';
import { automationWhere, caseAutomation } from './playbookCaseAutomation';
import {
  findOrInsertReusableCase,
  readReuseExisting,
  type Reusable,
  withActorUpstreams,
} from './playbookCaseReuse';
import {
  caseDefinition,
  caseIncludes,
  caseNodeStates,
  type PlaybookCaseRow,
  playbookCases,
} from './playbookCaseStore';
import {
  assertNoDependentCases,
  caseUpstreamIds,
  readCaseBindings,
  writeCaseBindings,
} from './playbookCaseUpstreams';
import type { PlaybookDefinition } from './playbookDefinition';
import { type PlaybookNodeRun, playbookNodeRuns } from './playbookNodeRuns';
import { playbooks } from './playbooks';
import type { PlaybookCaseSnapshot, PlaybookNodeView } from './playbookState';
import { resolveCaseSubject } from './playbookSubject';
import { parsePlaybookDefinition } from './playbookWire';
import { registerResourceFieldMap } from './policyCompiler';
import { projectScopeWhere } from './projectScope';
import { rowSrn } from './srnNames';
import { applyFilterWhere } from './structuredFilter';
import { SYSTEM_FILE_RELEASES } from './systemFileRelease';

export {
  appendEntries,
  assertCaseAcceptsWork,
  caseDefinition,
  caseNodeStates,
  caseSnapshot,
  caseStates,
  lockCase,
  type PlaybookCaseRow,
  playbookCases,
  type PlaybookEntryWrite,
  versionDefinition,
  withLockedCase,
} from './playbookCaseStore';

const log = createDebug('naturali-engine:playbookCases');

const mapNodes = (args: {
  definition: PlaybookDefinition;
  snapshot: PlaybookCaseSnapshot;
  views: Map<string, PlaybookNodeView>;
  runs: Map<string, PlaybookNodeRun>;
}) => {
  // One view per node, in definition order.
  const views = [...args.views.values()];

  return args.definition.nodes.map((node, index) => {
    const view = views[index];
    const output = args.snapshot[node.id]?.output;

    return {
      id: node.id,
      state: view.state,
      missing: view.missing,
      blocked_by: view.blockedBy,
      run: args.runs.get(node.id) ?? null,
      inputs: node.inputs.map((input) => {
        return {
          name: input.name,
          value: view.values[input.name] ?? null,
          revision: view.basis[input.name]?.revision ?? null,
        };
      }),
      output: output
        ? { value: output.value, revision: output.revision }
        : null,
    };
  });
};

const caseIds = (row: PlaybookCaseRow) => {
  return {
    id: row.publicId,
    srn: rowSrn({
      type: 'playbook_case',
      row,
      parent: { type: 'playbook', row: row.playbook },
    }),
    project_id: row.project.publicId,
    playbook_id: row.playbook.publicId,
  };
};

export const mapPlaybookCase = async (row: PlaybookCaseRow) => {
  const definition = await caseDefinition({ row });
  const { snapshot, views } = await caseNodeStates({
    caseDbId: row.id as number,
    definition,
  });

  return {
    ...caseIds(row),
    playbook_version: row.playbookVersion,
    subject: row.subject,
    actor_id: row.actor?.publicId ?? null,
    upstreams: (await caseUpstreamIds({ caseDbIds: [row.id as number] }))(
      row.id as number
    ),
    revision: row.revision,
    ...(await caseAutomation({ rows: [row] }))(row),
    upgrade_error: row.upgradeError ?? null,
    nodes: mapNodes({
      definition,
      snapshot,
      views,
      runs: await playbookNodeRuns({ snapshot }),
    }),
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
};

export type MappedPlaybookCase = Awaited<ReturnType<typeof mapPlaybookCase>>;

/** A case outside a list: the listing carries no node states. */
const mapCaseSummary = (args: {
  row: PlaybookCaseRow;
  automation: Awaited<ReturnType<typeof caseAutomation>>;
  upstreams: Awaited<ReturnType<typeof caseUpstreamIds>>;
}) => {
  const { row, automation } = args;
  return {
    ...caseIds(row),
    playbook_version: row.playbookVersion,
    subject: row.subject,
    actor_id: row.actor?.publicId ?? null,
    upstreams: args.upstreams(row.id as number),
    revision: row.revision,
    ...automation(row),
    upgrade_error: row.upgradeError ?? null,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
};

/** The bindings a create writes; a reusing create fills them from the actor. */
const createBindings = async (args: {
  playbook: { projectId: number };
  definition: PlaybookDefinition;
  raw: unknown;
  actorDbId: number | null;
  reusable: Reusable | null;
  canRead: (casePublicId: string) => Promise<boolean>;
}) => {
  const { definition } = args;
  return readCaseBindings({
    definition,
    raw: await withActorUpstreams({
      definition,
      raw: args.raw,
      reusable: args.reusable,
    }),
    bound: [],
    projectId: args.playbook.projectId,
    actorDbId: args.actorDbId,
    canRead: args.canRead,
  });
};

export const createPlaybookCase = async (args: {
  projectIds?: number[];
  playbookId: string;
  subject: unknown;
  /** The owner; a request serving an actor names it (`caseCreateActor`). */
  actorId: unknown;
  upstreams?: unknown;
  /** Whether the caller may read a case it binds as an upstream. */
  canReadCase: (casePublicId: string) => Promise<boolean>;
  /** Return the actor's case on this subject instead, when one exists. */
  reuseExisting: unknown;
}): Promise<{ created: boolean; playbookCase: MappedPlaybookCase }> => {
  log('createPlaybookCase: playbookId=%s', args.playbookId);
  const reuse = readReuseExisting({
    reuseExisting: args.reuseExisting,
    actorId: args.actorId,
  });

  const playbook = await playbooks.getByPublicId({
    projectIds: args.projectIds,
    id: args.playbookId,
  });
  const actorDbId = await resolveOwnerActorDbId({
    actorId: args.actorId,
    projectId: playbook.projectId,
    projectLabel: "the playbook's project",
  });
  const definition = parsePlaybookDefinition({
    definition: playbook.definition,
  });
  const subject = resolveCaseSubject({
    declared: definition.subject,
    subject: args.subject,
    actorId: args.actorId,
  });
  // A declared subject is the actor's key: every create reuses.
  const reusable =
    (reuse || definition.subject) && actorDbId !== null
      ? { playbookId: playbook.id as number, actorDbId, subject }
      : null;
  const bindings = await createBindings({
    playbook,
    definition,
    raw: args.upstreams,
    actorDbId,
    reusable,
    canRead: args.canReadCase,
  });
  // A case runs on the version it was created on; editing the playbook later
  // never reshapes it.
  const insert = () => {
    return db.sequelize.transaction(async (transaction) => {
      const row = await db.PlaybookCase.create(
        {
          projectId: playbook.projectId,
          playbookId: playbook.id as number,
          playbookVersion: playbook.version,
          subject,
          actorId: actorDbId,
          reusableSubject: reusable ? subject : null,
        },
        { transaction }
      );
      await writeCaseBindings({
        caseDbId: row.id as number,
        bindings,
        transaction,
      });
      return row;
    });
  };
  const { row, created } = reusable
    ? await findOrInsertReusableCase({ reusable, insert })
    : { row: await insert(), created: true };

  if (created) {
    log('createPlaybookCase: created id=%s', row.publicId);
    await advancePlaybookCase({ caseDbId: row.id as number });
  }
  return {
    created,
    playbookCase: await mapPlaybookCase(await playbookCases.reload(row)),
  };
};

// A list spanning playbooks joins each case's playbook as `playbook`.
registerResourceFieldMap({
  resourceType: 'playbook_case',
  parentType: 'playbook',
  publicIdColumn: { column: 'publicId' },
  parentIdColumn: { column: 'publicId', alias: 'playbook' },
});

export const listPlaybookCases = async (args: {
  projectIds?: number[];
  playbookId?: string;
  /** The compiled read policy: only the cases evaluation allows. */
  policyWhere?: Record<string, unknown>;
  /** The served actor or the `?actor_id` pin (`caseListActor`). */
  actorId: string | undefined;
  subject?: string;
  automationStatuses?: Parameters<typeof automationWhere>[0];
  limit?: number;
  cursor?: string;
}): Promise<Page<ReturnType<typeof mapCaseSummary>>> => {
  log('listPlaybookCases: projectIds=%o', args.projectIds);
  const where: Record<string | symbol, unknown> = automationWhere(
    args.automationStatuses
  );
  Object.assign(where, projectScopeWhere({ projectIds: args.projectIds }));
  if (args.playbookId !== undefined) {
    const playbook = await playbooks.findByPublicId({
      projectIds: args.projectIds,
      id: args.playbookId,
    });
    // An unknown or unreachable playbook filters to nothing, never to all.
    where.playbookId = (playbook?.id as number | undefined) ?? -1;
  }
  Object.assign(where, await ownerActorWhere({ actorId: args.actorId }));
  if (args.subject !== undefined) where.subject = args.subject;
  if (args.policyWhere) {
    applyFilterWhere({ where, fragments: [args.policyWhere] });
  }

  const page = await paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: {
      projectIds: args.projectIds,
      playbookId: args.playbookId,
      actorId: args.actorId,
      subject: args.subject,
      automationStatuses: args.automationStatuses,
    },
    where,
    order: [['createdAt', 'DESC']],
    query: ({ where: pageWhere, limit, order }) => {
      return db.PlaybookCase.findAll({
        where: pageWhere,
        include: caseIncludes(),
        order,
        limit,
      });
    },
    map: (row) => {
      return row as PlaybookCaseRow;
    },
  });
  const automation = await caseAutomation({ rows: page.data });
  const upstreams = await caseUpstreamIds({
    caseDbIds: page.data.map((row) => {
      return row.id as number;
    }),
  });
  return {
    ...page,
    data: page.data.map((row) => {
      return mapCaseSummary({ row, automation, upstreams });
    }),
  };
};

export const getPlaybookCase = async (args: {
  projectIds?: number[];
  id: string;
}): Promise<MappedPlaybookCase> => {
  log('getPlaybookCase: id=%s', args.id);
  return mapPlaybookCase(await playbookCases.getByPublicId(args));
};

/**
 * A case's pinned fields, as `rest/v1/resourcePins.ts` compares them to the
 * call's pins; null when no such case.
 */
export const findCasePinnedFields = async (args: {
  id: string;
}): Promise<{ actor_id: string | null; playbook_id: string } | null> => {
  log('findCasePinnedFields: id=%s', args.id);
  const row = await playbookCases.findByPublicId({ id: args.id });
  if (!row) return null;
  return {
    actor_id: row.actor?.publicId ?? null,
    playbook_id: row.playbook.publicId,
  };
};

/** The public id of the playbook a case runs; null when no such case. */
export const findCasePlaybookId = async (args: {
  id: string;
}): Promise<string | null> => {
  log('findCasePlaybookId: id=%s', args.id);
  const row = await playbookCases.findByPublicId({ id: args.id });
  return row?.playbook.publicId ?? null;
};

export const deletePlaybookCase = async (args: {
  projectIds?: number[];
  id: string;
}): Promise<void> => {
  log('deletePlaybookCase: id=%s', args.id);
  const row = await playbookCases.getByPublicId(args);
  await assertNoDependentCases({
    caseDbId: row.id as number,
    publicId: row.publicId,
  });
  // Entries, exports and the case's own bindings cascade with the case.
  await row.destroy();
  await SYSTEM_FILE_RELEASES.playbooks({
    projectId: row.projectId,
    casePublicId: row.publicId,
  });
};
