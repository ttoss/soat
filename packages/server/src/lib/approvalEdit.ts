import { DomainError } from '../errors';
import type { ProposedAction } from './decisionApprovals';
import { compileJsonSchema, describeSchemaErrors } from './jsonSchemaValidator';
import { isPlainObject } from './plainObject';
import { toolReferences } from './resourceReferences';

/**
 * Checks the `arguments` an approval is answered with against the action it
 * proposes: there must be one, and a stored tool's own `parameters` schema
 * must accept the edit, since nothing downstream re-reads it.
 *
 * Silent where there is nothing to check against: a tool that no longer
 * exists, declares no schema, or declares one ajv cannot compile. A native
 * tool has no row; the route checks its edit (`nativeProposalEditError`).
 */
export const assertValidEdit = async (args: {
  editedArguments: Record<string, unknown> | null;
  proposedAction: ProposedAction;
  projectId: number;
}): Promise<void> => {
  if (args.editedArguments === null) return;
  const toolId = args.proposedAction?.toolId;
  if (!toolId) {
    throw new DomainError(
      'DECISION_INVALID_EDIT',
      'This decision proposes no action, so it takes no edited arguments.'
    );
  }
  const tool = await toolReferences.find({
    id: toolId,
    projectId: args.projectId,
    reach: 'project',
  });
  if (!isPlainObject(tool?.parameters)) return;
  const validate = compileJsonSchema(tool.parameters);
  if (!validate || validate(args.editedArguments)) return;
  throw new DomainError(
    'DECISION_INVALID_EDIT',
    `edited arguments do not satisfy the tool's parameters schema: ${describeSchemaErrors(validate.errors)}`
  );
};
