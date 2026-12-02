import type { OwnedPolicy, PolicyDocument, PolicyOwner } from './iam';
import { validatePolicyActions } from './iam';
import { validatePolicyDocument } from './policyDocumentValidation';
import { findAllowResourcesOutsideReach } from './policyProjectIds';
import { organizationSrn } from './srnNames';

/** A stored policy as its owner reads it: project, organization, or neither. */
export type StoredPolicy = {
  document: object;
  project?: { publicId: string } | null;
  organization?: { publicId: string } | null;
};

/** The owner of a stored policy: its organization, its project, or the top level. */
export const storedPolicyOwner = (row: StoredPolicy): PolicyOwner => {
  if (row.organization) {
    return { kind: 'organization', id: row.organization.publicId };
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
 * Every refusal of an organization policy's document: an `Allow` resource
 * beyond the organization's reach is refused.
 */
export const validateOrganizationPolicyDocument = (args: {
  document: unknown;
  organizationPublicId: string;
}): string[] => {
  const root = organizationSrn({ organizationId: args.organizationPublicId });
  const allowResourceForm = `${root}/..., srn:project/<project_id>/... for a project in the organization, or omit resource for the organization's reach`;
  const structural = validatePolicyDocument(args.document, {
    allowResourceForm,
  });
  if (!structural.valid) return structural.errors;
  const document = args.document as PolicyDocument;
  const outside = findAllowResourcesOutsideReach({
    document,
    owner: { kind: 'organization', id: args.organizationPublicId },
  });
  return [
    ...validatePolicyActions(document).errors,
    ...outside.map((resource) => {
      return `Allow resource '${resource}' is outside the policy's organization; name ${allowResourceForm}.`;
    }),
  ];
};
