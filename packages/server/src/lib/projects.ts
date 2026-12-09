import createDebug from 'debug';

import type { AuthUser } from '../Context';
import { db } from '../db';
import { DomainError, notFound } from '../errors';
import { invalidateReadAuditCache } from './auditLog';
import { callerDenied } from './authorizationDenial';
import { validateContentBoundTagKeys } from './contentBoundTags';
import { type RetrievalMode } from './conversationRetrieval';
import { assertGuardrailsExist } from './guardrails';
import {
  assertDefaultModelRouteInProject,
  assertProjectDefaultNotInherited,
} from './modelRouteDefaults';
import { emptyPage, paginatedList } from './pagination';
import {
  countProjectDependents,
  deleteProjectWithNonDependents,
  forceDeleteProjectWithDependents,
} from './projectDependents';
import { projectSrn, resourceSrn } from './srnNames';
import type { TaskRetrievalMode } from './taskSearchIndex';
import {
  clearTraceContentModeCache,
  validateTraceContentMode,
  validateTraceContentRetentionDays,
} from './traceContentPolicy';
import { assertWriterHolds, type Writer } from './writerRule';

const log = createDebug('naturali-engine:projects');

export const mapProject = (project: InstanceType<(typeof db)['Project']>) => {
  return {
    id: project.publicId,
    srn: resourceSrn({ type: 'project', id: project.publicId, root: null }),
    name: project.name,
    guardrail_ids: project.guardrailIds,
    agent_policy_ids: project.agentPolicyIds,
    actor_policy_ids: project.actorPolicyIds,
    content_bound_tag_keys: project.contentBoundTagKeys ?? [],
    default_model_route_id: project.defaultModelRouteId,
    max_concurrent_runs: project.maxConcurrentRuns,
    max_chain_generations: project.maxChainGenerations,
    max_orchestration_run_depth: project.maxOrchestrationRunDepth,
    min_trigger_interval_seconds: project.minTriggerIntervalSeconds,
    audit_reads_enabled: project.auditReadsEnabled,
    require_priced_model: project.requirePricedModel,
    default_conversation_retrieval: project.defaultConversationRetrieval,
    task_retrieval: project.taskRetrieval,
    trace_content_retention_days: project.traceContentRetentionDays,
    trace_content_mode: project.traceContentMode,
    paused_at: project.pausedAt,
    pause_reason: project.pauseReason,
    created_at: project.createdAt,
    updated_at: project.updatedAt,
  };
};

/**
 * Validates a `maxConcurrentRuns` value. `null` clears the limit (unlimited);
 * otherwise it must be an integer ≥ 1. Returns an error message, or `null` when
 * valid. Pure — the single source of truth shared by every write path.
 */
const validateMaxConcurrentRuns = (value: unknown): string | null => {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    return 'max_concurrent_runs must be an integer >= 1, or null to clear it.';
  }
  return null;
};

/**
 * Validates a `maxChainGenerations` value. `null` clears the project's ceiling
 * (the deployment-wide one still applies); otherwise it must be an integer ≥ 1.
 * Returns an error message, or `null` when valid.
 */
const validateMaxChainGenerations = (value: unknown): string | null => {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    return 'max_chain_generations must be an integer >= 1, or null to clear it.';
  }
  return null;
};

/**
 * Validates a `maxOrchestrationRunDepth` value. `null` clears the project's bound (the
 * deployment-wide one still applies); otherwise it must be an integer >= 1.
 */
const validateMaxOrchestrationRunDepth = (value: unknown): string | null => {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    return 'max_orchestration_run_depth must be an integer >= 1, or null to clear it.';
  }
  return null;
};

const validateMinTriggerIntervalSeconds = (value: unknown): string | null => {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    return 'min_trigger_interval_seconds must be an integer >= 1, or null to clear it.';
  }
  return null;
};

/**
 * Validates a `requirePricedModel` value. A boolean only: the field decides
 * whether a generation runs at all, so a truthy string must not switch it on by
 * accident.
 */
const validateRequirePricedModel = (value: unknown): string | null => {
  if (typeof value !== 'boolean') {
    return 'require_priced_model must be a boolean.';
  }
  return null;
};

export const getProjectOrThrow = async (
  id: string
): Promise<InstanceType<(typeof db)['Project']>> => {
  const project = await db.Project.findOne({ where: { publicId: id } });

  if (!project) {
    throw notFound({ noun: 'Project', id });
  }

  return project;
};

/**
 * The public id of a project held by its internal row id.
 *
 * The one direction the rest of the codebase never needs — everything else
 * resolves the other way, from the id a caller sent. A formation apply is the
 * exception: it carries the internal id through the pipeline, and an
 * operator-registered resource type has to name the project to its handler in
 * the id that handler's own callers use (`.claude/rules/server.md` — the
 * internal id must never leave the process).
 */
export const findProjectPublicId = async (args: {
  id: number;
}): Promise<string> => {
  const project = await db.Project.findOne({
    where: { id: args.id },
    attributes: ['publicId'],
  });
  if (!project) {
    throw notFound({ noun: 'Project', id: String(args.id) });
  }
  return project.publicId;
};

/** The public ids of the projects held by these internal row ids. */
export const findProjectPublicIds = async (args: {
  ids: number[];
}): Promise<string[]> => {
  if (args.ids.length === 0) return [];
  const projects = await db.Project.findAll({
    where: { id: args.ids },
    attributes: ['publicId'],
  });
  return projects.map((project) => {
    return project.publicId;
  });
};

export const listProjects = async (args: {
  authUser: AuthUser;
  limit?: number;
  cursor?: string;
}) => {
  const listWhere = async (): Promise<
    Record<string, unknown> | undefined | null
  > => {
    // The route gated an organization key on `organizations:ListProjects`.
    const organizationId = args.authUser.apiKeyOrganizationId;
    if (organizationId !== undefined) return { organizationId };
    const projectIds = await args.authUser.resolveProjectIds({
      action: 'projects:ListProjects',
    });

    if (projectIds === null) return null;
    if (projectIds === undefined) return undefined;
    if (projectIds.length === 0) return null;
    return { id: projectIds };
  };

  const where = await listWhere();
  if (where === null) return emptyPage(args);

  return paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: {},
    where,
    order: [['createdAt', 'ASC']],
    query: ({ where: pageWhere, limit, order }) => {
      return db.Project.findAll({ where: pageWhere, order, limit });
    },
    map: mapProject,
  });
};

export const getProject = async (args: { id: string; authUser: AuthUser }) => {
  const project = await db.Project.findOne({ where: { publicId: args.id } });

  if (!project) {
    throw notFound({ noun: 'Project', id: String(args.id) });
  }

  const allowed = await args.authUser.isAllowed({
    projectPublicId: args.id,
    action: 'projects:GetProject',
    resource: projectSrn({ projectId: args.id }),
  });

  if (!allowed) {
    throw callerDenied({
      authUser: args.authUser,
      action: 'projects:GetProject',
      resource: projectSrn({ projectId: args.id }),
    });
  }

  return mapProject(project);
};

export const createProject = async (args: { name: string }) => {
  const project = await db.Project.create({ name: args.name });
  return mapProject(project);
};

/**
 * Validates a `default_model_route_id` write. Setting it requires a route in the
 * same project; clearing it is refused while consumers inherit it — the two
 * write-time guards that keep "this consumer has no model at all"
 * unrepresentable once a consumer may bind neither field.
 *
 * Repointing from one route to another is deliberately unguarded: that is the
 * project-wide switch the feature exists for.
 */
const assertDefaultModelRouteWritable = async (args: {
  projectId: number;
  projectPublicId: string;
  defaultModelRouteId: string | null;
}): Promise<void> => {
  if (args.defaultModelRouteId === null) {
    await assertProjectDefaultNotInherited({
      projectId: args.projectId,
      projectPublicId: args.projectPublicId,
    });
    return;
  }

  await assertDefaultModelRouteInProject({
    projectId: args.projectId,
    defaultModelRouteId: args.defaultModelRouteId,
  });
};

/**
 * `agent_policy_ids` caps every agent turn in the project and
 * `actor_policy_ids` grants every actor token it issues, so the writer holds
 * every grant either names, as for an agent's `policy_ids`.
 */
const assertProjectPolicyIdsWritable = async (args: {
  projectId: number;
  policyIds: string[] | null | undefined;
  writer: Writer;
}): Promise<void> => {
  if (args.policyIds === undefined) return;
  await assertWriterHolds({
    carrier: 'projects',
    writer: args.writer,
    projectId: args.projectId,
    carried: { policyIds: args.policyIds },
  });
};

/** Every column a project update may set. Listed once so "provided means
 * write it, absent means leave it" is one rule rather than one branch per
 * field. */
const PROJECT_UPDATABLE_FIELDS = [
  'name',
  'guardrailIds',
  'agentPolicyIds',
  'actorPolicyIds',
  'contentBoundTagKeys',
  'defaultModelRouteId',
  'maxConcurrentRuns',
  'maxChainGenerations',
  'maxOrchestrationRunDepth',
  'minTriggerIntervalSeconds',
  'auditReadsEnabled',
  'requirePricedModel',
  'defaultConversationRetrieval',
  'taskRetrieval',
  'traceContentRetentionDays',
  'traceContentMode',
] as const;

type ProjectUpdatableField = (typeof PROJECT_UPDATABLE_FIELDS)[number];

type ProjectUpdateFields = Partial<Record<ProjectUpdatableField, unknown>>;

const buildProjectUpdates = (
  args: ProjectUpdateFields
): Record<string, unknown> => {
  const updates: Record<string, unknown> = {};
  for (const field of PROJECT_UPDATABLE_FIELDS) {
    if (args[field] !== undefined) updates[field] = args[field];
  }
  return updates;
};

/** Pure per-field validators, applied only to the fields a write provides. */
const PROJECT_SCALAR_VALIDATORS: Partial<
  Record<ProjectUpdatableField, (value: unknown) => string | null>
> = {
  contentBoundTagKeys: validateContentBoundTagKeys,
  maxConcurrentRuns: validateMaxConcurrentRuns,
  maxChainGenerations: validateMaxChainGenerations,
  maxOrchestrationRunDepth: validateMaxOrchestrationRunDepth,
  minTriggerIntervalSeconds: validateMinTriggerIntervalSeconds,
  requirePricedModel: validateRequirePricedModel,
  traceContentRetentionDays: validateTraceContentRetentionDays,
  traceContentMode: validateTraceContentMode,
};

const assertProjectScalarsValid = (args: ProjectUpdateFields): void => {
  for (const [field, validate] of Object.entries(PROJECT_SCALAR_VALIDATORS)) {
    const value = args[field as ProjectUpdatableField];
    if (value === undefined) continue;
    const error = validate(value);
    if (error) throw new DomainError('VALIDATION_FAILED', error);
  }
};

export const updateProject = async (args: {
  id: string;
  name?: string;
  guardrailIds?: string[] | null;
  agentPolicyIds?: string[] | null;
  actorPolicyIds?: string[] | null;
  writer: Writer;
  contentBoundTagKeys?: string[] | null;
  defaultModelRouteId?: string | null;
  maxConcurrentRuns?: number | null;
  maxChainGenerations?: number | null;
  maxOrchestrationRunDepth?: number | null;
  minTriggerIntervalSeconds?: number | null;
  auditReadsEnabled?: boolean;
  requirePricedModel?: boolean;
  defaultConversationRetrieval?: RetrievalMode;
  taskRetrieval?: TaskRetrievalMode;
  traceContentRetentionDays?: number | null;
  traceContentMode?: string;
}) => {
  log('updateProject: id=%s name=%s', args.id, args.name);

  const project = await getProjectOrThrow(args.id);

  if (args.guardrailIds !== undefined) {
    await assertGuardrailsExist({
      guardrailIds: args.guardrailIds,
      projectId: (project as unknown as { id: number }).id,
    });
  }

  for (const policyIds of [args.agentPolicyIds, args.actorPolicyIds]) {
    await assertProjectPolicyIdsWritable({
      projectId: project.id as number,
      policyIds,
      writer: args.writer,
    });
  }

  if (args.defaultModelRouteId !== undefined) {
    await assertDefaultModelRouteWritable({
      projectId: (project as unknown as { id: number }).id,
      projectPublicId: args.id,
      defaultModelRouteId: args.defaultModelRouteId,
    });
  }

  assertProjectScalarsValid(args);

  await project.update(buildProjectUpdates(args));

  // The audit middleware caches this flag to keep reads off its queue, so a
  // flip must take effect on the next request rather than after the TTL.
  invalidateReadAuditCache(args.id);

  // The cache is keyed by agent and a project flip changes every agent's
  // effective mode, so there is no narrower key to drop — and `none` must stop
  // content writes on the next generation, not 30 seconds later.
  if (args.traceContentMode !== undefined) {
    clearTraceContentModeCache();
  }

  return mapProject(project);
};

export const deleteProject = async (args: {
  id: string;
  force?: boolean;
}): Promise<void> => {
  log('deleteProject: id=%s force=%s', args.id, Boolean(args.force));

  const project = await db.Project.findOne({ where: { publicId: args.id } });

  if (!project) {
    throw notFound({ noun: 'Project', id: String(args.id) });
  }

  const projectId = (project as unknown as { id: number }).id;

  const dependentCount = await countProjectDependents({ projectId });

  if (dependentCount > 0) {
    if (!args.force) {
      throw new DomainError(
        'PROJECT_HAS_DEPENDENTS',
        `Project '${args.id}' has dependent resources and cannot be deleted.`
      );
    }

    log(
      'deleteProject: force-cascading id=%s dependents=%d',
      args.id,
      dependentCount
    );

    await forceDeleteProjectWithDependents({ project, projectId });
  } else {
    await deleteProjectWithNonDependents({ project, projectId });
  }
};
