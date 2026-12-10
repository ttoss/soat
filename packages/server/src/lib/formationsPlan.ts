import { db } from 'src/db';

import {
  collectApplyAuthorizationRequests,
  collectAuthorizationDenials,
} from './formationsAuthorization';
import { deployedResourceOf } from './formationsComparison';
import { buildDependencyGraph, topologicalSort } from './formationsHelpers';
import { resolveParameterValues } from './formationsParameters';
import {
  computeOrphanedPlanChanges,
  planResourceChange,
} from './formationsPlanHelpers';
import { redactPlanChanges } from './formationsSensitive';
import type {
  FormationAuthorizer,
  FormationTemplate,
  PlanChange,
  PlanResult,
} from './formationsTypes';

export const planFormation = async (args: {
  projectId: number;
  template: FormationTemplate;
  formationId?: string;
  parameters?: Record<string, string>;
  authorize: FormationAuthorizer;
}): Promise<PlanResult> => {
  const graph = buildDependencyGraph(args.template);
  const sortedOrder = topologicalSort(graph) ?? [];

  const existingMap = new Map<string, string>();
  const lastAppliedMap = new Map<string, Record<string, unknown> | null>();
  let existingResources: InstanceType<(typeof db)['FormationResource']>[] = [];
  let deployedFormation: InstanceType<(typeof db)['Formation']> | null = null;
  if (args.formationId) {
    const formation = await db.Formation.findOne({
      where: { publicId: args.formationId, projectId: args.projectId },
    });
    if (formation) {
      deployedFormation = formation;
      existingResources = await db.FormationResource.findAll({
        where: {
          formationId: formation.id as number,
        },
      });
      for (const r of existingResources) {
        if (r.physicalResourceId)
          existingMap.set(r.logicalId, r.physicalResourceId);
        lastAppliedMap.set(
          r.logicalId,
          r.lastAppliedProperties as Record<string, unknown> | null
        );
      }
    }
  }

  const resolvedParams = resolveParameterValues(args.template, args.parameters);
  const templateResourceKeys = new Set(Object.keys(args.template.resources));

  const changes: PlanChange[] = await Promise.all(
    sortedOrder.map((logicalId) => {
      return planResourceChange({
        logicalId,
        decl: args.template.resources[logicalId],
        template: args.template,
        physicalResourceId: existingMap.get(logicalId),
        projectId: args.projectId,
        resolvedParams,
        existingMap,
        templateResourceKeys,
        lastAppliedProperties: lastAppliedMap.get(logicalId),
        deployed: deployedFormation
          ? deployedResourceOf({
              formation: deployedFormation,
              logicalId,
              physicalIds: existingMap,
            })
          : undefined,
      });
    })
  );

  // Surface resources the ledger still tracks but the new template no longer
  // declares — they are about to be orphaned/deleted on `update-formation` —
  // so `plan` and `update` agree on the same set of changes.
  const orphanedChanges = computeOrphanedPlanChanges({
    templateResourceKeys,
    existingResources,
  });

  // A plan is read-only, so it *reports* what an apply would refuse rather than
  // becoming a refusal itself — naming every action at once beats an
  // apply that fails at resource seven and rolls the rest back.
  const unauthorizedActions = await collectAuthorizationDenials({
    authorize: args.authorize,
    requests: await collectApplyAuthorizationRequests({
      template: args.template,
      existingResources,
    }),
  });

  // Omitted rather than empty, so a plan a caller may fully apply carries no
  // field at all rather than an empty list to interpret.
  return {
    changes: redactPlanChanges({ changes: [...changes, ...orphanedChanges] }),
    ...(unauthorizedActions.length > 0 ? { unauthorizedActions } : {}),
  };
};
