/**
 * Policy evaluation on a resource's chain: its name, aliases, live links and
 * the tag bag of each tagged node, decided by `@ttoss/iam`.
 */
import type { ResourceChain, ResourceLink } from '@ttoss/iam';

import type { PolicyOwner } from './iam';
import { IAM_EVALUATOR } from './iamEngine';

export type SrnLink = ResourceLink;
export type SrnChain = ResourceChain;

/** The name an owner's `Allow`s act under; `null` for the top level. */
export const policyOwnerRoot = (owner: PolicyOwner): string | null => {
  return IAM_EVALUATOR.ownerRoot(owner);
};

/** Whether `owner`'s `Allow` acts on the chain. */
export const withinReach = IAM_EVALUATOR.withinReach;

/** Whether `pattern` reaches the chain's name, an alias or a link carrying `action`. */
export const chainMatches = IAM_EVALUATOR.chainMatches;

/** The decision on `action` over every tag bag of the chain. */
export const decideOnChain = IAM_EVALUATOR.decideOnChain;
