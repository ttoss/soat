import type { db } from 'src/db';

import { isOrphanedResource } from './formationsApplyHelpers';
import {
  type DeployedResource,
  propertyComparisonFor,
} from './formationsComparison';
import { resolveParamExpressions, resolveRefs } from './formationsHelpers';
import {
  driftedFrom,
  mergeWithPrevious,
  normalizeDeclaredProperties,
} from './formationsProperties';
import {
  clearablePropertiesOf,
  getFormationModule,
} from './formationsRegistry';
import { previewPropertyRefAttrs } from './formationsResolve';
import type {
  FormationTemplate,
  PlanChange,
  ResourceDeclaration,
} from './formationsTypes';

// A ref or ref_attr to a not-yet-created resource is left unresolved rather
// than thrown, so the raw expression surfaces in the plan's `desired` payload
// instead of failing the whole call.
const resolveForDiff = async (args: {
  decl: ResourceDeclaration;
  template: FormationTemplate;
  projectId: number;
  resolvedParams: Map<string, unknown>;
  templateResourceKeys: Set<string>;
  existingMap: Map<string, string>;
}): Promise<Record<string, unknown>> => {
  const { decl, resolvedParams, templateResourceKeys, existingMap } = args;
  const resolvedProperties = normalizeDeclaredProperties(
    await previewPropertyRefAttrs({
      properties: resolveParamExpressions(
        decl.properties ?? {},
        resolvedParams,
        templateResourceKeys
      ) as Record<string, unknown>,
      template: args.template,
      resolvedIds: existingMap,
      projectId: args.projectId,
    })
  );
  try {
    return resolveRefs(resolvedProperties, existingMap) as Record<
      string,
      unknown
    >;
  } catch {
    return resolvedProperties;
  }
};

// What a plan reads of an existing resource: its live properties, `gone` when
// the read says it no longer exists, `unknown` when nothing can be read, and
// `write-only` for a resource whose state of record is its last-applied one.
type LiveState = Record<string, unknown> | 'gone' | 'unknown' | 'write-only';

const readLive = async (args: {
  resourceType: string;
  physicalResourceId: string;
  projectId: number;
}): Promise<LiveState> => {
  const module = getFormationModule({ resourceType: args.resourceType });
  if (!module?.read) return 'unknown';
  try {
    const live = await module.read({
      physicalResourceId: args.physicalResourceId,
      projectId: args.projectId,
    });
    if (live !== null) return live;
    // A write-only resource reads null on every call, not on deletion.
    return module.writeOnly ? 'write-only' : 'gone';
  } catch {
    return 'unknown';
  }
};

const driftOf = (args: {
  live: LiveState;
  lastApplied: Record<string, unknown>;
  comparison: ReturnType<typeof propertyComparisonFor>;
}): boolean | null => {
  const { live } = args;
  if (live === 'gone') return true;
  if (typeof live === 'string') return null;
  return driftedFrom({ ...args, live });
};

export const planResourceChange = async (args: {
  logicalId: string;
  decl: ResourceDeclaration;
  template: FormationTemplate;
  physicalResourceId: string | undefined;
  projectId: number;
  resolvedParams: Map<string, unknown>;
  existingMap: Map<string, string>;
  templateResourceKeys: Set<string>;
  lastAppliedProperties?: Record<string, unknown> | null;
  /** This resource in the formation's last deploy. */
  deployed: DeployedResource | undefined;
}): Promise<PlanChange> => {
  const { logicalId, decl, physicalResourceId, lastAppliedProperties } = args;
  const resolvedProperties = await resolveForDiff(args);

  if (!physicalResourceId) {
    return {
      logicalId,
      resourceType: decl.type,
      action: 'create',
      diff: { desired: resolvedProperties, current: null },
    };
  }

  const lastApplied = lastAppliedProperties ?? {};
  const comparison = propertyComparisonFor({
    declared: { type: decl.type, properties: resolvedProperties },
    deployed: args.deployed,
  });
  // The verdict apply takes, from the same inputs: live state never decides
  // the action, so the plan previews what the deploy does.
  const { merged: desired, changed } = mergeWithPrevious({
    resolved: resolvedProperties,
    lastApplied,
    clearable: clearablePropertiesOf(decl.type),
    uncleared: 'keep',
    comparison,
  });
  const live = await readLive({
    resourceType: decl.type,
    physicalResourceId,
    projectId: args.projectId,
  });
  return {
    logicalId,
    resourceType: decl.type,
    physicalResourceId,
    action: changed ? 'update' : 'no-op',
    drifted: driftOf({ live, lastApplied, comparison }),
    diff: {
      desired,
      current:
        live === 'write-only'
          ? (lastAppliedProperties ?? null)
          : typeof live === 'object'
            ? live
            : null,
    },
  };
};

// Ledger resources the new template no longer declares are deleted on the next
// `update-formation`, so surfacing them keeps `plan` and `update` reporting the
// same set. Tombstoned rows are excluded, or a resource removed in a prior
// deploy would keep showing up as pending.
export const computeOrphanedPlanChanges = (args: {
  templateResourceKeys: Set<string>;
  existingResources: InstanceType<(typeof db)['FormationResource']>[];
}): PlanChange[] => {
  const { templateResourceKeys, existingResources } = args;
  return existingResources
    .filter((resource) => {
      return isOrphanedResource({
        resource,
        declaredLogicalIds: templateResourceKeys,
      });
    })
    .map((r) => {
      return {
        logicalId: r.logicalId,
        resourceType: r.resourceType,
        ...(r.physicalResourceId
          ? { physicalResourceId: r.physicalResourceId }
          : {}),
        action: 'delete' as const,
      };
    });
};
