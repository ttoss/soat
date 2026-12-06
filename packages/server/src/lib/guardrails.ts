import createDebug from 'debug';

import { db } from '../db';
import { DomainError } from '../errors';
import type { CollectedGuardrail } from './guardrailCollection';
import type { GuardrailDocument } from './guardrailDocument';
import { validateGuardrailDocument } from './guardrailDocument';
import {
  buildGuardrailConfigSnapshot,
  guardrailVersionStore,
} from './guardrailVersionSnapshot';
import { type Page, paginatedList } from './pagination';
import { projectScopeWhere } from './projectScope';
import { makeResourceAccessor } from './resourceAccessor';
import { toolReferences } from './resourceReferences';
import { toResourceRef } from './resourceVersions';
import { rowSrn } from './srnNames';
import { serverSideToolProblem } from './toolsCallDispatch';
import type { VersionedWrite } from './writePrecondition';
import { assertWriterHolds, startOf, type Writer } from './writerRule';

const log = createDebug('naturali-engine:guardrails');

const CONTEXT_MODES = ['merge', 'replace'];

/**
 * A guardrail row with its project attached — the shape `mapGuardrail` reads.
 * Declaring the association here (rather than casting at each `findOne`) is
 * what lets the accessor's return type *be* the mapper's parameter type: the
 * `as GuardrailInstance` at every call site collapses to the one cast inside
 * the accessor.
 */
type GuardrailInstance = InstanceType<(typeof db)['Guardrail']> & {
  project: InstanceType<(typeof db)['Project']>;
};

/**
 * Who caused a config write, and an optional tag for the version it archives.
 * Threaded through every write path so a REST edit, a restore and a formation
 * apply all leave the same history.
 */
export type GuardrailVersionAuthorship = VersionedWrite & { writer: Writer };

const getGuardrailIncludes = () => {
  return [{ model: db.Project, as: 'project' }];
};

export const guardrails = makeResourceAccessor<GuardrailInstance>({
  model: () => {
    return db.Guardrail;
  },
  includes: getGuardrailIncludes,
  label: 'Guardrail',
});

export type MappedGuardrail = ReturnType<typeof mapGuardrail>;

export const mapGuardrail = (guardrail: GuardrailInstance) => {
  return {
    id: guardrail.publicId,
    srn: rowSrn({ type: 'guardrail', row: guardrail }),
    project_id: guardrail.project.publicId,
    name: guardrail.name,
    description: guardrail.description,
    version: guardrail.version,
    document: guardrail.document,
    context_tool_id: guardrail.contextToolId,
    context_mode: guardrail.contextMode,
    created_at: guardrail.createdAt,
    updated_at: guardrail.updatedAt,
  };
};

// ── Attachment helpers (shared across tool / agent / project scopes) ─────────

/**
 * The public IDs present in `current` but absent from `next` — a **detach**.
 * Adding an id can only tighten posture and needs just the carrying resource's
 * update permission; removing one is the sole loosening operation and
 * additionally requires `guardrails:DetachGuardrail` (guardrails.md —
 * Attachment). Pure — the caller enforces the permission with this diff.
 */
export const computeDetachedGuardrailIds = (args: {
  current: string[] | null | undefined;
  next: string[] | null | undefined;
}): string[] => {
  const nextSet = new Set(args.next ?? []);
  return (args.current ?? []).filter((id) => {
    return !nextSet.has(id);
  });
};

/**
 * Validates that every id in `guardrailIds` names a guardrail in the given
 * project — an attach can only reference guardrails the project owns, so a
 * guardrail can never gate a resource in another tenant. Throws
 * `GUARDRAIL_NOT_FOUND` (400) on the first unknown id. A null/empty list is a
 * no-op (it clears all attachments).
 */
export const assertGuardrailsExist = async (args: {
  guardrailIds: string[] | null | undefined;
  projectId: number;
}): Promise<void> => {
  const ids = args.guardrailIds ?? [];
  if (ids.length === 0) return;

  const found = await db.Guardrail.findAll({
    where: { publicId: ids, projectId: args.projectId },
    attributes: ['publicId'],
  });
  const foundSet = new Set(
    found.map((guardrail) => {
      return guardrail.publicId;
    })
  );
  const missing = ids.filter((id) => {
    return !foundSet.has(id);
  });
  if (missing.length > 0) {
    throw new DomainError(
      'GUARDRAIL_NOT_FOUND',
      `Guardrail(s) not found in the project: ${missing.join(', ')}.`,
      { missing }
    );
  }
};

export type GuardrailReferences = {
  tools: string[];
  agents: string[];
  projects: string[];
};

const idListIncludes = (list: unknown, id: string): boolean => {
  return Array.isArray(list) && list.includes(id);
};

/**
 * Finds every tool, agent, or project in the guardrail's project whose
 * `guardrail_ids` still references it (by public id). References are scanned in
 * JS rather than with a JSONB containment operator to stay storage-portable.
 * Used to block deletion (409) while the guardrail is still attached.
 */
export const findGuardrailReferences = async (args: {
  guardrailPublicId: string;
  projectId: number;
}): Promise<GuardrailReferences> => {
  const [tools, agents, project] = await Promise.all([
    db.Tool.findAll({
      where: { projectId: args.projectId },
      attributes: ['publicId', 'guardrailIds'],
    }),
    db.Agent.findAll({
      where: { projectId: args.projectId },
      attributes: ['publicId', 'guardrailIds'],
    }),
    db.Project.findByPk(args.projectId, {
      attributes: ['publicId', 'guardrailIds'],
    }),
  ]);

  return {
    tools: tools
      .filter((tool) => {
        return idListIncludes(tool.guardrailIds, args.guardrailPublicId);
      })
      .map((tool) => {
        return tool.publicId;
      }),
    agents: agents
      .filter((agent) => {
        return idListIncludes(agent.guardrailIds, args.guardrailPublicId);
      })
      .map((agent) => {
        return agent.publicId;
      }),
    projects:
      project && idListIncludes(project.guardrailIds, args.guardrailPublicId)
        ? [project.publicId]
        : [],
  };
};

const validateContextMode = (contextMode: unknown): void => {
  if (
    contextMode !== undefined &&
    contextMode !== null &&
    !CONTEXT_MODES.includes(contextMode as string)
  ) {
    throw new DomainError(
      'VALIDATION_FAILED',
      `Guardrail context_mode must be one of ${CONTEXT_MODES.join(' / ')}.`
    );
  }
};

const CONTEXT_TOOL_PROBLEMS = {
  runs_on_client:
    'is a client tool, which cannot run server-side where a guardrail is evaluated',
  action_required:
    "needs the action to call in its preset_parameters: a guardrail's call names none",
} as const;

const assertContextToolRunnable = async (args: {
  contextToolId: string | null | undefined;
  projectId: number;
}): Promise<void> => {
  const tools = await toolReferences.requireMany({
    ids: args.contextToolId ? [args.contextToolId] : [],
    projectId: args.projectId,
    reach: 'project',
  });
  const tool = args.contextToolId ? tools.get(args.contextToolId) : undefined;
  if (!tool) return;
  // The call's input is `{ call }`, which names no action.
  const problem = serverSideToolProblem({ tool, action: null, input: null });
  if (!problem) return;
  throw new DomainError(
    'VALIDATION_FAILED',
    `Guardrail context_tool_id '${tool.publicId}' ${CONTEXT_TOOL_PROBLEMS[problem]}.`
  );
};

/** Holds the writer to the context tool the guardrail calls on every evaluation. */
const assertWriterCallsContextTool = (args: {
  writer: Writer;
  projectId: number;
  contextToolId: string | null | undefined;
}): Promise<unknown> => {
  return assertWriterHolds({
    carrier: 'guardrails',
    writer: args.writer,
    projectId: args.projectId,
    carried: {
      actions: args.contextToolId
        ? [startOf({ type: 'tool', id: args.contextToolId })]
        : [],
    },
  });
};

export const createGuardrail = async (
  args: {
    projectId: number;
    name: string;
    description?: string;
    document: object;
    contextToolId?: string | null;
    contextMode?: string | null;
  } & GuardrailVersionAuthorship
): Promise<MappedGuardrail> => {
  log(
    'createGuardrail: projectId=%d name=%s contextToolId=%s',
    args.projectId,
    args.name,
    args.contextToolId ?? null
  );

  validateGuardrailDocument(args.document);
  validateContextMode(args.contextMode);
  await assertContextToolRunnable({
    contextToolId: args.contextToolId,
    projectId: args.projectId,
  });
  await assertWriterCallsContextTool({
    writer: args.writer,
    projectId: args.projectId,
    contextToolId: args.contextToolId,
  });

  const guardrail = await db.Guardrail.create({
    projectId: args.projectId,
    name: args.name,
    description: args.description ?? null,
    version: 1,
    document: args.document,
    contextToolId: args.contextToolId ?? null,
    contextMode: args.contextMode ?? 'merge',
  });

  // Version 1 is archived on create, so a guardrail has recoverable history from
  // the moment it exists rather than from its first edit.
  await guardrailVersionStore.writeVersion({
    resourceDbId: (guardrail as unknown as { id: number }).id,
    version: 1,
    config: buildGuardrailConfigSnapshot({ document: args.document }),
    label: args.versionLabel,
    createdBy: args.createdBy,
  });

  log('createGuardrail: created id=%s', guardrail.publicId);

  return mapGuardrail(await guardrails.reload(guardrail));
};

export const listGuardrails = async (args: {
  projectIds?: number[];
  limit?: number;
  cursor?: string;
}): Promise<Page<ReturnType<typeof mapGuardrail>>> => {
  log('listGuardrails: projectIds=%o', args.projectIds);

  const where: Record<string, unknown> = {};
  Object.assign(where, projectScopeWhere({ projectIds: args.projectIds }));

  return paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: {
      projectIds: args.projectIds,
    },
    where,
    order: [['createdAt', 'DESC']],
    query: ({ where: pageWhere, limit, order }) => {
      return db.Guardrail.findAll({
        where: pageWhere,
        include: getGuardrailIncludes(),
        order,
        limit,
      });
    },
    map: (guardrail) => {
      return mapGuardrail(guardrail as GuardrailInstance);
    },
  });
};

// Cross-project access resolves as "not found", so a guardrail's existence
// never leaks across a tenant boundary — that decision lives in `scopedWhere`.
// Exported because `guardrailVersions.ts` needs the identical scoped lookup.
export const findGuardrailInstance = async (args: {
  projectIds?: number[];
  id: string;
}): Promise<GuardrailInstance> => {
  return guardrails.getByPublicId({ id: args.id, projectIds: args.projectIds });
};

export const getGuardrail = async (args: {
  projectIds?: number[];
  id: string;
}): Promise<ReturnType<typeof mapGuardrail>> => {
  log('getGuardrail: id=%s', args.id);
  const guardrail = await findGuardrailInstance(args);
  return mapGuardrail(guardrail);
};

export const updateGuardrail = async (
  args: {
    projectIds?: number[];
    id: string;
    name?: string;
    description?: string | null;
    document?: object;
    contextToolId?: string | null;
    contextMode?: string | null;
  } & GuardrailVersionAuthorship
): Promise<MappedGuardrail> => {
  log(
    'updateGuardrail: id=%s documentWrite=%s',
    args.id,
    args.document !== undefined
  );

  const guardrail = await findGuardrailInstance({
    projectIds: args.projectIds,
    id: args.id,
  });

  const beforeConfig = buildGuardrailConfigSnapshot({
    document: guardrail.document,
  });

  const updates: Record<string, unknown> = {};
  if (args.name !== undefined) updates.name = args.name;
  if (args.description !== undefined) updates.description = args.description;
  if (args.contextToolId !== undefined) {
    await assertContextToolRunnable({
      contextToolId: args.contextToolId,
      projectId: guardrail.projectId,
    });
    updates.contextToolId = args.contextToolId;
  }
  if (args.contextMode !== undefined) {
    validateContextMode(args.contextMode);
    updates.contextMode = args.contextMode;
  }
  if (args.document !== undefined) {
    validateGuardrailDocument(args.document);
    updates.document = args.document;
  }
  await assertWriterCallsContextTool({
    writer: args.writer,
    projectId: guardrail.projectId,
    contextToolId:
      args.contextToolId === undefined
        ? guardrail.contextToolId
        : args.contextToolId,
  });

  // A `document` write bumps the version, so the audit chain survives edits.
  // Metadata-only edits and re-writing the identical document leave it
  // untouched — restoring the live policy is a no-op, not a version chain.
  await guardrailVersionStore.commitConfigChange({
    resource: toResourceRef(guardrail),
    expectedVersion: args.expectedVersion,
    before: beforeConfig,
    label: args.versionLabel,
    createdBy: args.createdBy,
    applyWrite: async ({ transaction }) => {
      await guardrail.update(updates, { transaction });
      return {
        row: guardrail,
        after: buildGuardrailConfigSnapshot({ document: guardrail.document }),
      };
    },
  });

  return mapGuardrail(guardrail);
};

export const deleteGuardrail = async (args: {
  projectIds?: number[];
  id: string;
}): Promise<void> => {
  log('deleteGuardrail: id=%s', args.id);

  const guardrail = await findGuardrailInstance({
    projectIds: args.projectIds,
    id: args.id,
  });

  // A guardrail cannot be deleted while still attached: deletion must never do
  // what detach permissions forbid (guardrails.md — Deletion). Every reference
  // must be detached first (each detach gated by guardrails:DetachGuardrail).
  const references = await findGuardrailReferences({
    guardrailPublicId: guardrail.publicId,
    projectId: (guardrail as unknown as { projectId: number }).projectId,
  });
  const referenceCount =
    references.tools.length +
    references.agents.length +
    references.projects.length;
  if (referenceCount > 0) {
    log(
      'deleteGuardrail: blocked id=%s references tools=%d agents=%d projects=%d',
      args.id,
      references.tools.length,
      references.agents.length,
      references.projects.length
    );
    throw new DomainError(
      'GUARDRAIL_HAS_REFERENCES',
      `Guardrail '${args.id}' is still attached and cannot be deleted. Detach it from every tool, agent, and project first.`,
      { references }
    );
  }

  // Archived versions are owned by the guardrail; remove them before the parent
  // so no orphan version rows are left behind.
  await guardrailVersionStore.deleteVersions({
    resourceDbId: (guardrail as unknown as { id: number }).id,
  });

  await guardrail.destroy();
};

/**
 * Loads the fields the dispatch / dry-run pipeline needs for one guardrail,
 * resolving both the internal and public project id (the former drives usage
 * queries and context-tool scoping). Throws `RESOURCE_NOT_FOUND` when the id is
 * unknown or outside the caller's projects.
 */
export const loadGuardrailForEvaluation = async (args: {
  projectIds?: number[];
  id: string;
}): Promise<{
  guardrail: CollectedGuardrail;
  projectId: number;
  projectPublicId: string;
}> => {
  const instance = await findGuardrailInstance(args);
  return {
    guardrail: {
      guardrailId: instance.publicId,
      version: instance.version,
      scope: 'tool',
      document: instance.document as GuardrailDocument,
      contextToolId: instance.contextToolId,
      contextMode: instance.contextMode ?? 'merge',
    },
    projectId: instance.projectId,
    projectPublicId: instance.project.publicId,
  };
};
