import type { PolicyDocument } from './iam';
import { validatePolicyActions } from './iam';
import { validatePolicyDocument } from './policyDocumentValidation';
import {
  ANY_PROJECT,
  findAllowResourcesOutsideReach,
} from './policyProjectIds';
import { projectSrn } from './srnNames';

/**
 * Every refusal of a project policy's document. Each one about an `Allow`
 * resource names the one form such a resource may take, so no refusal offers
 * a form another refuses. `projectPublicId: null` checks against every
 * project, for a policy whose project is not known yet.
 */
export const validateProjectPolicyDocument = (args: {
  document: unknown;
  projectPublicId: string | null;
}): string[] => {
  const root =
    args.projectPublicId === null
      ? 'srn:project/<project_id>'
      : projectSrn({ projectId: args.projectPublicId });
  const allowResourceForm = `${root}/..., another project's shareable resource, or omit resource for every resource of the project`;
  const structural = validatePolicyDocument(args.document, {
    allowResourceForm,
  });
  if (!structural.valid) return structural.errors;
  const document = args.document as PolicyDocument;
  const outside = findAllowResourcesOutsideReach({
    document,
    owner: { kind: 'project', id: args.projectPublicId ?? ANY_PROJECT },
  });
  return [
    ...validatePolicyActions(document).errors,
    ...outside.map((resource) => {
      return `Allow resource '${resource}' is outside the policy's project; name ${allowResourceForm}.`;
    }),
  ];
};
