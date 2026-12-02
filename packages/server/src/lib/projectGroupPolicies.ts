import type { OwnedPolicy, PolicyDocument, PolicyOwner } from './iam';
import { validatePolicyActions } from './iam';
import { validatePolicyDocument } from './policyDocumentValidation';
import { findAllowResourcesOutsideReach } from './policyProjectIds';
import { projectGroupSrn } from './srnNames';

/** A stored policy as its owner reads it: project, project group, or neither. */
export type StoredPolicy = {
  document: object;
  project?: { publicId: string } | null;
  projectGroup?: { publicId: string } | null;
};

/** The owner of a stored policy: its project group, its project, or the top level. */
export const storedPolicyOwner = (row: StoredPolicy): PolicyOwner => {
  if (row.projectGroup) {
    return { kind: 'project_group', id: row.projectGroup.publicId };
  }
  if (row.project) return { kind: 'project', id: row.project.publicId };
  return { kind: 'top' };
};

/**
 * Each stored policy under its owner, in order. Every reader evaluating a
 * stored policy goes through it; the owner bounds where its `Allow`s act.
 */
export const ownedPolicies = (rows: StoredPolicy[]): OwnedPolicy[] => {
  return rows.map((row) => {
    return {
      owner: storedPolicyOwner(row),
      document: row.document as PolicyDocument,
    };
  });
};

/**
 * Every refusal of a project group policy's document: an `Allow` resource
 * beyond the project group's reach is refused.
 */
export const validateProjectGroupPolicyDocument = (args: {
  document: unknown;
  projectGroupPublicId: string;
}): string[] => {
  const root = projectGroupSrn({ projectGroupId: args.projectGroupPublicId });
  const allowResourceForm = `${root}/..., srn:project/<project_id>/... for a project in the project group, or omit resource for the project group's reach`;
  const structural = validatePolicyDocument(args.document, {
    allowResourceForm,
  });
  if (!structural.valid) return structural.errors;
  const document = args.document as PolicyDocument;
  const outside = findAllowResourcesOutsideReach({
    document,
    owner: { kind: 'project_group', id: args.projectGroupPublicId },
  });
  return [
    ...validatePolicyActions(document).errors,
    ...outside.map((resource) => {
      return `Allow resource '${resource}' is outside the policy's project group; name ${allowResourceForm}.`;
    }),
  ];
};
