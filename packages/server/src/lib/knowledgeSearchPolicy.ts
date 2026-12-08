import type { KnowledgePolicyWhere } from './knowledge';
import {
  compileAcrossPolicySets,
  type ScopePolicySet,
} from './scopePolicySets';

export type KnowledgeSearchPolicy =
  | { forbidden: true }
  | {
      forbidden: false;
      memoriesForbidden: boolean;
      policyWhere: KnowledgePolicyWhere;
      /** `tasks:GetTask` over the `Task` alias; null when it reaches no task. */
      taskWhere: Record<string, unknown> | null;
    };

/**
 * Compiles `knowledge:SearchKnowledge` once per resource type the search
 * reads, over every policy set it spans. A statement reaches only the types
 * its SRN names, so each type answers access on its own: no access to
 * documents searches nothing, and no access to memories leaves the memory
 * half out. A memory's clause decides its store's bag too, as its chain does.
 * A task is read under `tasks:GetTask`, the action that reads it anywhere else.
 */
export const compileKnowledgeSearchPolicy = (args: {
  policySets: ScopePolicySet[];
}): KnowledgeSearchPolicy => {
  const compileFor = (compileArgs: {
    resourceType: string;
    columnRoot?: string;
  }) => {
    return compileAcrossPolicySets({
      policySets: args.policySets,
      action: 'knowledge:SearchKnowledge',
      resourceType: compileArgs.resourceType,
      columnRoot: compileArgs.columnRoot,
    });
  };

  const document = compileFor({
    resourceType: 'document',
    // The document half ranks `DocumentChunk` rows, so a document column is
    // reached through the `document` association rather than on the query root.
    columnRoot: 'document',
  });
  if (!document.hasAccess) return { forbidden: true };

  const memory = compileFor({ resourceType: 'memory' });
  const task = compileAcrossPolicySets({
    policySets: args.policySets,
    action: 'tasks:GetTask',
    resourceType: 'task',
  });

  return {
    forbidden: false,
    memoriesForbidden: !memory.hasAccess,
    policyWhere: { document: document.where, memory: memory.where },
    taskWhere: task.hasAccess ? task.where : null,
  };
};
