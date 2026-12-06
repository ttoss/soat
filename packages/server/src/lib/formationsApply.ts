import createDebug from 'debug';
import { db } from 'src/db';

import {
  applyCreateChange,
  failFormationOperation,
  isCreateChange,
  isOrphanedResource,
  isResourceAlreadyGone,
  markResourceDeleted,
  seedResolvedNames,
} from './formationsApplyHelpers';
import {
  applyUpdateChange,
  type CleanupFailure,
  collectRecordedPendingCleanups,
  type PendingCleanup,
  runPendingCleanups,
} from './formationsApplyUpdate';
import {
  type DeployedResource,
  deployedResourceOf,
} from './formationsComparison';
import {
  buildAuditableParameters,
  buildDependencyGraph,
  type FormationSrnOf,
  resolveRefs,
  resolveWorkingTemplate,
  topologicalSort,
} from './formationsHelpers';
import { normalizeDeclaredProperties } from './formationsProperties';
import {
  resolveFormationMetadata,
  resolveFormationOutputs,
} from './formationsResolve';
import { applyDeleteResource } from './formationsResourceHandlers';
import {
  type AppliedChange,
  rollbackAppliedChanges,
} from './formationsRollback';
import {
  buildFormationError,
  type FormationActor,
  type FormationEvent,
  formationFailure,
  type FormationTemplate,
  type ResourceDeclaration,
} from './formationsTypes';
import { loggableError } from './loggableError';

type Properties = Record<string, unknown>;
const log = createDebug('naturali-engine:formations');

export const handleOrphanedDeletes = async (args: {
  template: FormationTemplate;
  existingResources: InstanceType<(typeof db)['FormationResource']>[];
  projectId: number;
  actor: FormationActor;
  events: FormationEvent[];
}): Promise<void> => {
  const { template, existingResources, events } = args;
  const declaredLogicalIds = new Set(Object.keys(template.resources));
  const toDelete = existingResources.filter((resource) => {
    return isOrphanedResource({ resource, declaredLogicalIds });
  });
  for (const resource of toDelete) {
    try {
      // A row whose create never succeeded has nothing to delete upstream.
      if (resource.physicalResourceId && resource.deletionPolicy !== 'retain') {
        await applyDeleteResource({
          resourceType: resource.resourceType,
          physicalResourceId: resource.physicalResourceId,
          projectId: args.projectId,
          actor: args.actor,
          logicalId: resource.logicalId,
          resourceKey: resource.publicId,
        });
      }
      await markResourceDeleted({ resource, events });
    } catch (error) {
      if (isResourceAlreadyGone(error)) {
        await markResourceDeleted({ resource, events });
        continue;
      }
      events.push({
        timestamp: new Date().toISOString(),
        logicalId: resource.logicalId,
        resourceType: resource.resourceType,
        action: 'delete',
        status: 'failed',
        error: formationFailure(error),
      });
    }
  }
};

type ResourceRow = InstanceType<(typeof db)['FormationResource']>;

/**
 * The ledger row this logical id writes through — created on first sight, and
 * otherwise the existing one with its `deletion_policy` brought up to date.
 */
const ensureResourceRow = async (args: {
  existing: ResourceRow | undefined;
  formationId: number;
  logicalId: string;
  resourceType: string;
  deletionPolicy: string;
}): Promise<ResourceRow> => {
  const { existing, deletionPolicy } = args;
  if (!existing) {
    return db.FormationResource.create({
      formationId: args.formationId,
      logicalId: args.logicalId,
      resourceType: args.resourceType,
      status: 'pending',
      physicalResourceId: null,
      lastAppliedProperties: null,
      deletionPolicy,
    });
  }
  if ((existing.deletionPolicy ?? 'delete') !== deletionPolicy) {
    await existing.update({ deletionPolicy });
  }
  return existing;
};

export const processResourceChange = async (args: {
  logicalId: string;
  decl: ResourceDeclaration;
  existing: ResourceRow | undefined;
  resolvedIds: Map<string, string>;
  srnOf: FormationSrnOf;
  events: FormationEvent[];
  projectId: number;
  actor: FormationActor;
  formationId: number;
  pendingCleanups: PendingCleanup[];
  /** This resource in the formation's last deploy. */
  deployed: DeployedResource | undefined;
}): Promise<AppliedChange | null> => {
  const {
    logicalId,
    decl,
    existing,
    resolvedIds,
    events,
    projectId,
    actor,
    formationId,
  } = args;
  // At the top of the pipeline, so the diff and the `lastAppliedProperties`
  // snapshot are keyed the way the module's `read()` reports them, so a
  // camelCase template never compares its own keys against a snake_case read.
  const resolvedProperties = normalizeDeclaredProperties(
    resolveRefs(decl.properties, resolvedIds, args.srnOf) as Properties
  );
  log('processResourceChange: logicalId=%s type=%s', logicalId, decl.type);

  const deletionPolicy = decl.deletion_policy ?? 'delete';

  const resourceRow = await ensureResourceRow({
    existing,
    formationId,
    logicalId,
    resourceType: decl.type,
    deletionPolicy,
  });

  try {
    if (isCreateChange(existing)) {
      await applyCreateChange({
        resourceRow,
        resourceType: decl.type,
        resolvedProperties,
        projectId,
        actor,
        logicalId,
        resolvedIds,
        events,
      });
      return { kind: 'create', resourceRow };
    }
    const existingWithId = existing as ResourceRow & {
      physicalResourceId: string;
    };
    const update = await applyUpdateChange({
      resourceRow,
      existing: existingWithId,
      resourceType: decl.type,
      resolvedProperties,
      logicalId,
      projectId: args.projectId,
      actor: args.actor,
      resolvedIds,
      events,
      pendingCleanups: args.pendingCleanups,
      deployed: args.deployed,
    });
    return update ? { kind: 'update', resourceRow, update } : null;
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    log(
      'processResourceChange: error for logicalId=%s error=%o',
      logicalId,
      loggableError(errorMsg)
    );
    await resourceRow.update({
      status: 'failed',
    });
    throw error;
  }
};

// In dependency order. On the first failure it unwinds what this operation
// applied and returns false, so the caller stops before finalizing.
const runResourceChanges = async (args: {
  sortedOrder: string[];
  workingTemplate: FormationTemplate;
  existingMap: Map<string, ResourceRow>;
  resolvedIds: Map<string, string>;
  srnOf: FormationSrnOf;
  events: FormationEvent[];
  projectId: number;
  actor: FormationActor;
  formationId: number;
  formation: InstanceType<(typeof db)['Formation']>;
  operation: InstanceType<(typeof db)['FormationOperation']>;
  pendingCleanups: PendingCleanup[];
}): Promise<boolean> => {
  const { sortedOrder, workingTemplate, existingMap, events } = args;
  const applied: AppliedChange[] = [];
  // Before any change: a ref to a resource this deploy replaces then resolves
  // to a new id, so a write-only property holding it is not settled.
  const deployedIds = new Map(args.resolvedIds);
  for (const logicalId of sortedOrder) {
    const decl = workingTemplate.resources[logicalId];
    const existing = existingMap.get(logicalId);
    try {
      const change = await processResourceChange({
        logicalId,
        decl,
        existing,
        resolvedIds: args.resolvedIds,
        srnOf: args.srnOf,
        events,
        projectId: args.projectId,
        actor: args.actor,
        formationId: args.formationId,
        pendingCleanups: args.pendingCleanups,
        deployed: deployedResourceOf({
          formation: args.formation,
          logicalId,
          physicalIds: deployedIds,
        }),
      });
      if (change) applied.push(change);
    } catch (error) {
      const failure = formationFailure(error);
      log(
        'applyFormationTemplate: failed logicalId=%s error=%o',
        logicalId,
        loggableError(failure)
      );
      const rollbackEvents = await rollbackAppliedChanges({
        applied,
        projectId: args.projectId,
        actor: args.actor,
      });
      await failFormationOperation({
        operation: args.operation,
        formation: args.formation,
        events,
        logicalId,
        resourceType: decl.type,
        action: existing ? 'update' : 'create',
        failure,
        rollbackEvents,
      });
      return false;
    }
  }
  return true;
};

/**
 * The error a completed deploy still carries, when a replaced resource could not
 * be disposed of.
 *
 * The desired state is realised, so the operation is not a failure — but
 * `completed` with a null `error` would hide a resource that is still live,
 * still billable, and no longer reachable through the formation. Naming the
 * un-deleted ids here puts it in the one place a caller already reads after a
 * deploy, rather than in the events list nothing prompts them to open.
 */
const buildCleanupFailureError = (failures: CleanupFailure[]) => {
  const named = failures
    .map((failure) => {
      return `${failure.physical_resource_id} (${failure.logical_id})`;
    })
    .join(', ');
  return buildFormationError({
    code: 'FORMATION_REPLACE_CLEANUP_FAILED',
    message: `The deploy succeeded, but ${String(failures.length)} replaced resource(s) could not be deleted and are still live: ${named}. They stay on the formation as pending cleanup and are retried on the next deploy or teardown.`,
    meta: { failures },
  });
};

// Persists a successful apply: resolves outputs, top-level metadata, and the
// auditable parameter set, then flips the formation to `active`.
const finalizeSucceededFormation = async (args: {
  formation: InstanceType<(typeof db)['Formation']>;
  template: FormationTemplate;
  workingTemplate: FormationTemplate;
  parameters?: Record<string, string>;
  operation: InstanceType<(typeof db)['FormationOperation']>;
  events: FormationEvent[];
  resolvedIds: Map<string, string>;
  srnOf: FormationSrnOf;
  projectId: number;
  actor: FormationActor;
  cleanupFailures: CleanupFailure[];
}): Promise<void> => {
  const {
    formation,
    template,
    workingTemplate,
    parameters,
    operation,
    events,
    cleanupFailures,
  } = args;
  const outputs = await resolveFormationOutputs({
    template: workingTemplate,
    resolvedIds: args.resolvedIds,
    srnOf: args.srnOf,
    projectId: args.projectId,
  });
  const error =
    cleanupFailures.length > 0
      ? buildCleanupFailureError(cleanupFailures)
      : null;
  await operation.update({ status: 'completed', events, error });
  await formation.update({
    status: 'active',
    // A deploy that succeeds retires the previous failure: `error` describes
    // the current status, not the stack's history (that is what the operation
    // list is for) — so a leaked cleanup is reported here only while it is
    // still outstanding.
    error,
    outputs,
    template,
    resolvedMetadata: resolveFormationMetadata(
      workingTemplate,
      args.resolvedIds,
      args.srnOf
    ),
    resolvedParameters: buildAuditableParameters({
      template,
      provided: parameters,
      previous: formation.resolvedParameters,
    }),
  });
};

export const applyFormationTemplate = async (args: {
  formation: InstanceType<(typeof db)['Formation']>;
  template: FormationTemplate;
  existingResources: InstanceType<(typeof db)['FormationResource']>[];
  projectId: number;
  actor: FormationActor;
  operation: InstanceType<(typeof db)['FormationOperation']>;
  parameters?: Record<string, string>;
}): Promise<void> => {
  const { formation, template, existingResources, operation, parameters } =
    args;
  const workingTemplate = resolveWorkingTemplate({ template, parameters });

  const graph = buildDependencyGraph(workingTemplate);
  const sortedOrder = topologicalSort(graph)!;
  const existingMap = new Map(
    existingResources.map((r) => {
      return [r.logicalId, r];
    })
  );
  const formationId = (formation as unknown as { id: number }).id;
  const { resolvedIds, srnOf } = await seedResolvedNames({
    existingMap,
    template: workingTemplate,
    projectId: args.projectId,
  });

  const events: FormationEvent[] = [];
  log(
    'applyFormationTemplate: start formationId=%s resources=%d',
    formation.publicId,
    sortedOrder.length
  );

  // Seeded with what an earlier operation recorded and could not delete, so a
  // transient failure self-heals on the next deploy.
  const pendingCleanups = collectRecordedPendingCleanups({ existingResources });

  const ok = await runResourceChanges({
    sortedOrder,
    workingTemplate,
    existingMap,
    resolvedIds,
    srnOf,
    events,
    projectId: args.projectId,
    actor: args.actor,
    formationId,
    formation,
    operation,
    pendingCleanups,
  });
  if (!ok) return;

  await handleOrphanedDeletes({
    template: workingTemplate,
    existingResources,
    projectId: args.projectId,
    actor: args.actor,
    events,
  });

  // After every resource change and every orphan removal: a dependent that
  // still references the superseded resource has been re-pointed by then, and a
  // delete that refuses over live references would otherwise fail.
  const cleanupFailures = await runPendingCleanups({
    pendingCleanups,
    projectId: args.projectId,
    actor: args.actor,
    events,
  });

  await finalizeSucceededFormation({
    formation,
    template,
    workingTemplate,
    parameters,
    operation,
    events,
    resolvedIds,
    srnOf,
    projectId: args.projectId,
    actor: args.actor,
    cleanupFailures,
  });
  log('applyFormationTemplate: succeeded formationId=%s', formation.publicId);
};
