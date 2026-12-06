import { Op } from '@ttoss/postgresdb';
import createDebug from 'debug';

import { db } from '../db';
import { notFound } from '../errors';
import type { ActsFor } from './actsFor';
import { emptyPage, type Page, paginatedList } from './pagination';
import { servedPrincipal } from './principals';
import { projectScopeWhere } from './projectScope';
import { makeResourceAccessor, scopedWhere } from './resourceAccessor';
import { rowSrn } from './srnNames';

// The write path lives in its own module; re-exported here so `saveTrace` and
// friends keep their long-standing import site.
export { recordTraceError, saveTrace, serializeSteps } from './traceWrite';

const log = createDebug('naturali-engine:traces');

export type Trace = {
  id: string;
  srn: string;
  project_id: string;
  agent_id: string;
  file_id: string | null;
  step_count: number;
  parent_trace_id: string | null;
  root_trace_id: string | null;
  error: Record<string, unknown> | null;
  content_redacted_at: Date | null;
  content_redacted_by_principal_type: string | null;
  content_redacted_by_principal_id: string | null;
  content_redacted_by_acts_for: ActsFor | null;
  created_at: Date;
};

export type TraceTreeNode = Trace & {
  children: TraceTreeNode[];
};

type TraceRow = InstanceType<(typeof db)['Trace']> & {
  project?: InstanceType<(typeof db)['Project']>;
  agent?: InstanceType<(typeof db)['Agent']> | null;
  file?: InstanceType<(typeof db)['File']> | null;
  parentTrace?: InstanceType<(typeof db)['Trace']> | null;
  rootTrace?: InstanceType<(typeof db)['Trace']> | null;
};

export const traceRows = makeResourceAccessor<TraceRow>({
  model: () => {
    return db.Trace;
  },
  includes: () => {
    return [
      { model: db.Project, as: 'project' },
      { model: db.Agent, as: 'agent' },
      { model: db.File, as: 'file' },
      { model: db.Trace, as: 'parentTrace' },
      { model: db.Trace, as: 'rootTrace' },
    ];
  },
  label: 'Trace',
});

export const mapTrace = (row: TraceRow): Trace => {
  return {
    id: row.publicId,
    srn: rowSrn({ type: 'trace', row }),
    project_id: (row.project?.publicId ?? String(row.projectId)) as string,
    // The durable id outlives a shared agent its owner deleted.
    agent_id: row.agentPublicId,
    file_id: row.file?.publicId ?? null,
    step_count: row.stepCount,
    parent_trace_id: row.parentTrace?.publicId ?? null,
    root_trace_id: row.rootTrace?.publicId ?? null,
    error: row.error,
    // A purged trace still reads back as a skeleton rather than a 404, so the
    // erasure is provable instead of indistinguishable from a resource that
    // never existed.
    content_redacted_at: row.contentRedactedAt,
    ...servedPrincipal({
      row,
      prefix: 'contentRedactedBy',
      wire: 'content_redacted_by_',
    }),
    created_at: row.createdAt,
  };
};

// A trace runs for an actor when one of its generations does; a nested
// generation carries its parent's actor, so its own trace matches too.
const actorTraceWhere = async (args: {
  actorId: string;
  projectIds?: number[];
}): Promise<object | null> => {
  const actor = await db.Actor.findOne({
    where: scopedWhere({ id: args.actorId, projectIds: args.projectIds }),
    attributes: ['id'],
  });
  if (!actor) return null;
  return {
    // Integer from the actor row, never caller text.
    [Op.in]: db.sequelize.literal(
      `(SELECT trace_id FROM generations WHERE started_by_actor_id = ${Number(actor.id)})`
    ),
  };
};

export const listTraces = async (args: {
  projectIds?: number[];
  parentTraceId?: string;
  actorId?: string;
  limit?: number;
  cursor?: string;
}): Promise<Page<Trace>> => {
  const where: Record<string, unknown> = {};
  if (args.projectIds?.length === 0) return emptyPage(args);
  Object.assign(where, projectScopeWhere({ projectIds: args.projectIds }));
  if (args.parentTraceId !== undefined) {
    // A parent naming nothing in scope empties the page rather than dropping
    // the filter, so a mistyped id never reads back as every trace.
    const parent = await db.Trace.findOne({
      where: { publicId: args.parentTraceId, ...where },
      attributes: ['id'],
    });
    if (!parent) return emptyPage(args);
    where.parentTraceId = parent.id;
  }
  if (args.actorId !== undefined) {
    const ofActor = await actorTraceWhere({
      actorId: args.actorId,
      projectIds: args.projectIds,
    });
    if (!ofActor) return emptyPage(args);
    where.id = ofActor;
  }

  return paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: {
      projectIds: args.projectIds,
      parentTraceId: args.parentTraceId,
      actorId: args.actorId,
    },
    where: Object.keys(where).length > 0 ? where : undefined,
    order: [['createdAt', 'DESC']],
    query: ({ where: pageWhere, limit, order }) => {
      return db.Trace.findAll({
        where: pageWhere,
        include: [
          { model: db.Project, as: 'project' },
          { model: db.Agent, as: 'agent' },
          { model: db.File, as: 'file' },
          { model: db.Trace, as: 'parentTrace' },
          { model: db.Trace, as: 'rootTrace' },
        ],
        order,
        limit,
      });
    },
    map: mapTrace,
  });
};

export const getTrace = async (args: {
  projectIds?: number[];
  traceId: string;
}): Promise<Trace> => {
  return mapTrace(
    await traceRows.getByPublicId({
      id: args.traceId,
      projectIds: args.projectIds,
    })
  );
};

const buildTraceTree = (traces: Trace[]): TraceTreeNode | undefined => {
  const nodeMap = new Map<string, TraceTreeNode>();
  for (const trace of traces) {
    nodeMap.set(trace.id, { ...trace, children: [] });
  }

  let root: TraceTreeNode | undefined;
  for (const node of nodeMap.values()) {
    if (!node.parent_trace_id) {
      root = node;
    } else {
      const parent = nodeMap.get(node.parent_trace_id);
      if (parent) {
        parent.children.push(node);
      }
    }
  }
  return root;
};

/**
 * Returns the full trace tree rooted at the given trace.
 *
 * Strategy:
 * 1. Resolve the target trace.
 * 2. Determine the root: if `rootTraceId` is null, this trace is the root;
 *    otherwise fetch the root.
 * 3. Query all traces that share the same root (rootTraceId = rootPublicId)
 *    plus the root itself.
 * 4. Build the tree in memory from the flat list.
 */
export const getTraceTree = async (args: {
  projectIds?: number[];
  traceId: string;
}): Promise<TraceTreeNode> => {
  log('getTraceTree: traceId=%s projectIds=%o', args.traceId, args.projectIds);

  const targetRow = await traceRows.getByPublicId({
    id: args.traceId,
    projectIds: args.projectIds,
  });

  // Determine root publicId
  const rootTraceDbId = (targetRow.rootTraceId ??
    (targetRow.id as number)) as number;

  // Query all traces in the tree (root + all descendants sharing rootTraceId)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const treeWhere: Record<string, any> = {
    [Op.or]: [{ id: rootTraceDbId }, { rootTraceId: rootTraceDbId }],
  };
  Object.assign(treeWhere, projectScopeWhere({ projectIds: args.projectIds }));

  const allRows = await db.Trace.findAll({
    where: treeWhere,
    include: [
      { model: db.Project, as: 'project' },
      { model: db.Agent, as: 'agent' },
      { model: db.File, as: 'file' },
      { model: db.Trace, as: 'parentTrace' },
      { model: db.Trace, as: 'rootTrace' },
    ],
    order: [['createdAt', 'ASC']],
  });

  const allTraces = allRows.map(mapTrace);
  const tree = buildTraceTree(allTraces);
  if (!tree) throw notFound({ noun: 'Trace tree for', id: args.traceId });

  return tree;
};
