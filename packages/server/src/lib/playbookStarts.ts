import type { IsAllowedFn } from '../middleware/authProjectResolvers';
import type {
  PlaybookDefinition,
  PlaybookExecutor,
  PlaybookNode,
} from './playbookDefinition';
import {
  executorResolves,
  toolCallProblem,
  type ToolStart,
} from './playbookExecutorReferences';
import { throwPlaybookDefinitionProblems } from './playbookWire';
import { policiesAllow } from './policiesAllow';
import { mayStart, startCheck } from './startActions';
import type { ValidationProblem } from './validationProblems';
import { assertWriterHolds, startOf, type Writer } from './writerRule';

/**
 * What a node starts: its executor and each export's tool, with
 * the field of the node that names it.
 */
const startsOf = (
  node: PlaybookNode
): { executor: PlaybookExecutor; field: string; start: ToolStart }[] => {
  return [
    ...(node.executor
      ? [
          {
            executor: node.executor,
            field: 'executor.id',
            start: 'executor' as const,
          },
        ]
      : []),
    ...(node.transformations ?? []).map((transformation, index) => {
      return {
        executor: { type: 'tool' as const, id: transformation.tool },
        field: `transformations[${index}].tool`,
        start: 'transformation' as const,
      };
    }),
  ];
};

export const executorsOf = (node: PlaybookNode): PlaybookExecutor[] => {
  return startsOf(node).map(({ executor }) => {
    return executor;
  });
};

/**
 * A start the version's grant refuses fails every run of its node, so the
 * write is refused instead. `undefined` states no grant, and checks none.
 */
const ungrantedProblem = async (args: {
  executor: PlaybookExecutor;
  policyIds: string[] | null | undefined;
  projectPublicId: string;
  node: PlaybookNode;
  path: string;
}): Promise<ValidationProblem | null> => {
  const { executor, policyIds, node } = args;
  if (policyIds === undefined) return null;
  const check = await startCheck({
    projectPublicId: args.projectPublicId,
    type: executor.type,
    id: executor.id,
  });
  if (
    await policiesAllow({
      carrier: 'playbookVersions',
      policyIds,
      projectPublicId: args.projectPublicId,
      ...check,
    })
  ) {
    return null;
  }
  return {
    code: 'EXECUTOR_NOT_GRANTED',
    path: args.path,
    message: `Node '${node.id}' starts ${executor.type} '${executor.id}', but the playbook's policy_ids do not allow ${check.action} on ${check.resource}.`,
  };
};

/**
 * Every executor `isAllowed` may start that names nothing a run in the project
 * could start, a tool or tool action a run could not call, or a start
 * `policyIds` do not grant. One it may not start is left to the permission
 * check, so the answer never tells a caller whether a resource it cannot
 * start exists.
 */
export const executorReferenceProblems = async (args: {
  definition: PlaybookDefinition;
  policyIds: string[] | null | undefined;
  projectId: number;
  projectPublicId: string;
  isAllowed: IsAllowedFn;
}): Promise<ValidationProblem[]> => {
  const problems: ValidationProblem[] = [];
  for (const [index, node] of args.definition.nodes.entries()) {
    for (const { executor, field, start } of startsOf(node)) {
      const allowed = await mayStart({
        isAllowed: args.isAllowed,
        projectPublicId: args.projectPublicId,
        type: executor.type,
        id: executor.id,
      });
      if (!allowed) continue;
      if (!(await executorResolves({ executor, projectId: args.projectId }))) {
        problems.push({
          code: 'EXECUTOR_NOT_FOUND',
          path: `definition.nodes[${index}].${field}`,
          message: `Node '${node.id}' starts ${executor.type} '${executor.id}', which does not exist in the project.`,
        });
        continue;
      }
      const ungranted = await ungrantedProblem({
        executor,
        policyIds: args.policyIds,
        projectPublicId: args.projectPublicId,
        node,
        path: `definition.nodes[${index}].${field}`,
      });
      if (ungranted) problems.push(ungranted);
      const callProblem = await toolCallProblem({
        executor,
        start,
        projectId: args.projectId,
      });
      if (callProblem) {
        problems.push({
          code: callProblem.code,
          path: `definition.nodes[${index}].${
            callProblem.on === 'tool' ? field : 'executor.operation_id'
          }`,
          message: `Node '${node.id}': ${callProblem.message}`,
        });
      }
    }
  }
  return problems;
};

/**
 * Refuses a definition whose writer does not hold what it starts or the
 * `policy_ids` it runs under, one naming an executor that does not exist, or
 * one whose `policy_ids` do not grant a start.
 */
export const assertWriterCanRun = async (args: {
  definition: PlaybookDefinition;
  policyIds: string[] | null | undefined;
  projectId: number;
  projectPublicId: string;
  writer: Writer;
}): Promise<void> => {
  const { definition, writer } = args;
  await assertWriterHolds({
    carrier: 'playbookVersions',
    writer,
    projectId: args.projectId,
    carried: {
      policyIds: args.policyIds,
      actions: definition.nodes.flatMap((node) => {
        return executorsOf(node).map(startOf);
      }),
    },
  });
  throwPlaybookDefinitionProblems(
    await executorReferenceProblems({
      definition,
      policyIds: args.policyIds ?? null,
      projectId: args.projectId,
      projectPublicId: args.projectPublicId,
      isAllowed: writer.isAllowed,
    })
  );
};
