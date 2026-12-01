/**
 * Helper functions for formation application.
 * Handles resource creation, update, and deletion during formation application.
 */

import type { db } from 'src/db';
import { DomainError } from 'src/errors';

import { type FormationSrnOf, formationSrnOf } from './formationsHelpers';
import { getFormationModule } from './formationsRegistry';
import { applyCreateResource } from './formationsResourceHandlers';
import {
  buildFormationError,
  type FormationActor,
  type FormationEvent,
  type FormationTemplate,
} from './formationsTypes';
import { findProjectPublicId } from './projects';
import type { StoredError } from './storedError';

type ResourceRow = InstanceType<(typeof db)['FormationResource']>;

/**
 * Whether applying this logical id creates a resource rather than updating one.
 *
 * A previously deleted logical id keeps its row and a stale
 * `physicalResourceId`, so without this it would diff as an update against a
 * resource that is gone. Shared with the authorization pre-flight, which has to
 * ask for the same action the engine is about to perform.
 */
export const isCreateChange = (existing: ResourceRow | undefined): boolean => {
  return (
    !existing || existing.status === 'deleted' || !existing.physicalResourceId
  );
};

/**
 * The physical ids an apply starts from, the resources that already exist,
 * and the SRNs `srn` expressions read from them as the apply fills them in.
 */
export const seedResolvedNames = async (args: {
  existingMap: Map<string, ResourceRow>;
  template: FormationTemplate;
  projectId: number;
}): Promise<{ resolvedIds: Map<string, string>; srnOf: FormationSrnOf }> => {
  const resolvedIds = new Map<string, string>();
  for (const [lid, existing] of args.existingMap.entries()) {
    if (!isCreateChange(existing) && args.template.resources[lid]) {
      resolvedIds.set(lid, existing.physicalResourceId!);
    }
  }
  const srnOf = formationSrnOf({
    template: args.template,
    resolvedIds,
    projectPublicId: await findProjectPublicId({ id: args.projectId }),
  });
  return { resolvedIds, srnOf };
};

/**
 * A ledger row the template no longer declares and that is not yet retired —
 * with or without a physical resource behind it. Shared by apply and plan, so
 * a plan lists exactly the deletes an apply performs.
 */
export const isOrphanedResource = (args: {
  resource: ResourceRow;
  declaredLogicalIds: Set<string>;
}): boolean => {
  return (
    !args.declaredLogicalIds.has(args.resource.logicalId) &&
    args.resource.status !== 'deleted'
  );
};

/**
 * A resource the platform was asked to remove but that is already gone counts
 * as removed — teardown, rollback and the apply unwind treat it as an
 * idempotent success. Any module's own `404`, whatever its `*_NOT_FOUND` code.
 */
export const isResourceAlreadyGone = (error: unknown): boolean => {
  return (
    error instanceof DomainError &&
    !error.relayed &&
    error.httpStatus === 404 &&
    error.code.endsWith('_NOT_FOUND')
  );
};

/**
 * Records one resource as removed. Shared by the two paths that remove
 * resources — a template update orphaning one, and a full teardown — so both
 * write the same ledger status and the same event.
 */
export const markResourceDeleted = async (args: {
  resource: InstanceType<(typeof db)['FormationResource']>;
  events: FormationEvent[];
}): Promise<void> => {
  const { resource, events } = args;
  await resource.update({ status: 'deleted' });
  events.push({
    timestamp: new Date().toISOString(),
    logicalId: resource.logicalId,
    resourceType: resource.resourceType,
    action: 'delete',
    status: 'completed',
    physicalResourceId: resource.physicalResourceId ?? undefined,
  });
};

/** The snapshot shape a module wants persisted, when it narrows it. */
export const sanitizeAppliedProperties = (
  resourceType: string,
  properties: Record<string, unknown>
): Record<string, unknown> => {
  const mod = getFormationModule({ resourceType });
  return mod?.sanitizeLastAppliedProperties
    ? mod.sanitizeLastAppliedProperties(properties)
    : properties;
};

export const applyCreateChange = async (args: {
  resourceRow: ResourceRow;
  resourceType: string;
  resolvedProperties: Record<string, unknown>;
  projectId: number;
  actor: FormationActor;
  logicalId: string;
  resolvedIds: Map<string, string>;
  events: FormationEvent[];
}): Promise<void> => {
  const {
    resourceRow,
    resourceType,
    resolvedProperties,
    projectId,
    actor,
    logicalId,
    resolvedIds,
    events,
  } = args;
  const physicalId = await applyCreateResource({
    resourceType,
    resolvedProperties,
    projectId,
    actor,
    logicalId,
    resourceKey: resourceRow.publicId,
  });
  resolvedIds.set(logicalId, physicalId);
  await resourceRow.update({
    physicalResourceId: physicalId,
    status: 'created',
    lastAppliedProperties: sanitizeAppliedProperties(
      resourceType,
      resolvedProperties
    ),
  });
  events.push({
    timestamp: new Date().toISOString(),
    logicalId,
    resourceType,
    action: 'create',
    status: 'completed',
    physicalResourceId: physicalId,
  });
};

export const failFormationOperation = async (args: {
  operation: InstanceType<(typeof db)['FormationOperation']>;
  formation: InstanceType<(typeof db)['Formation']>;
  events: FormationEvent[];
  logicalId: string;
  resourceType: string;
  action: 'create' | 'update';
  /** What the resource failed with, from `formationFailure`. */
  failure: StoredError;
  /**
   * Events produced by the unwind that this failure triggered. They are
   * appended *after* the failure event so the operation history reads in the
   * order it happened — the original error first, then what was walked back
   * because of it. The error the operator has to act on stays the one that
   * broke the apply.
   */
  rollbackEvents: FormationEvent[];
}): Promise<void> => {
  args.events.push({
    timestamp: new Date().toISOString(),
    logicalId: args.logicalId,
    resourceType: args.resourceType,
    action: args.action,
    status: 'failed',
    error: args.failure,
  });
  args.events.push(...args.rollbackEvents);
  // The same bag on both records: the operation is the history, the formation
  // is what the deploy response returns, and a caller reading either gets the
  // failure in the platform's `{ code, message, meta }` shape.
  const error = buildFormationError({
    code: args.failure.code,
    message: args.failure.message,
    meta: {
      ...args.failure.meta,
      logical_id: args.logicalId,
      resource_type: args.resourceType,
    },
  });
  await args.operation.update({
    status: 'failed',
    events: args.events,
    error,
  });
  await args.formation.update({ status: 'failed', error });
};
