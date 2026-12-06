/**
 * naturali engine's `@ttoss/iam` over its resource names: conditions, catalog, validator
 * and evaluator. The catalog, types and denial codes read the registries on use,
 * which change as a deployment registers modules.
 */
import { createIam } from '@ttoss/iam';

import { isDeclaredDenialCode } from '../errors';
import { deploymentModules } from './iamRegistrations';
import { SRN_NAMES } from './srn';
import { findSrnType } from './srnRegistry';

/** The variable a condition value names for the calling actor. */
export const ACTOR_ID_VARIABLE = 'iam:ActorId';

export const IAM = createIam({
  prefix: SRN_NAMES.prefix,
  pathAliasRootType: SRN_NAMES.pathAliasRootType,
  namespace: 'iam',
  variables: [ACTOR_ID_VARIABLE],
  modules: () => {
    return deploymentModules();
  },
  resourceTypes: (type) => {
    return findSrnType(type) !== undefined;
  },
  denialCodes: (code) => {
    return isDeclaredDenialCode(code);
  },
});

export const IAM_CONDITIONS = IAM.conditions;
export const IAM_EVALUATOR = IAM.evaluator;

/**
 * Structure and meaning of a policy document against what this deployment
 * enforces now. `allowResourceForm` is what a refused `Allow` resource is told
 * to be, for a policy whose `Allow` accepts less than `*`.
 */
export const validatePolicyDocument = IAM.validatePolicyDocument;
