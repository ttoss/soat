import { createPolicyValidator } from '@ttoss/iam';

import { listDeclaredDenialCodes } from '../errors';
import { IAM_CONDITIONS } from './iamEngine';
import { deploymentCatalog } from './iamRegistrations';
import { SRN_NAMES } from './srn';
import { findSrnType } from './srnRegistry';

/**
 * Structure and meaning of a policy document against what this deployment
 * enforces now: its actions, registered types, condition keys and declared
 * denial codes. `allowResourceForm` is what a refused `Allow` resource is told
 * to be, for a policy whose `Allow` accepts less than `*`.
 */
export const validatePolicyDocument = (
  doc: unknown,
  options: { allowResourceForm?: string } = {}
) => {
  return createPolicyValidator({
    names: SRN_NAMES,
    conditions: IAM_CONDITIONS,
    catalog: deploymentCatalog(),
    resourceTypes: (type) => {
      return findSrnType(type) !== undefined;
    },
    denialCodes: listDeclaredDenialCodes(),
  }).validatePolicyDocument(doc, options);
};
