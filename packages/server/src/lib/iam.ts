import type { PolicyDocument } from '@ttoss/iam';

import { IAM_CONDITIONS } from './iamEngine';

export type {
  Condition,
  ConditionOperator,
  Effect,
  PolicyDecision,
  PolicyDenial,
  PolicyDocument,
  Statement,
} from '@ttoss/iam';

/**
 * Who a policy belongs to, which bounds where its `Allow`s act: a stored
 * policy's project, group or the top level; a credential's own document its
 * pinned scope.
 */
export type PolicyOwner =
  | 'top'
  | { type: 'project'; id: string }
  | { type: 'organization'; id: string };

export type OwnedPolicy = { owner: PolicyOwner; document: PolicyDocument };

/**
 * A caller's effective policies as sets that must each allow: a credential's
 * boundary (its key policies, an OAuth consent) is a set beside its owner's.
 */
export type PolicySets = OwnedPolicy[][];

/** Policy sets as a token or a stored authority carries them: owned by its pinned scope. */
export type PolicyDocumentSets = PolicyDocument[][];

/** The owner a credential's own documents take: its pinned project, else the top level. */
export const pinnedOwner = (pinned: string | null): PolicyOwner => {
  return pinned === null ? 'top' : { type: 'project', id: pinned };
};

/** Each document of `documents`, owned by `owner`. */
export const ownedBy = (args: {
  owner: PolicyOwner;
  documents: readonly PolicyDocument[];
}): OwnedPolicy[] => {
  return args.documents.map((document) => {
    return { owner: args.owner, document };
  });
};

/** Whether `condition` holds in `context` for a statement of `effect`. */
export const evaluateCondition = IAM_CONDITIONS.evaluateCondition;

export { validatePolicyDocument } from './policyDocumentValidation';
export {
  policySetsConcernOrganization,
  policySetsConcernProject,
} from './policyProjectIds';
