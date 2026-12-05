/** SOAT's `@ttoss/iam` conditions and evaluator over its resource names. */
import { createConditions, createEvaluator } from '@ttoss/iam';

import { SRN_NAMES } from './srn';

export const IAM_CONDITIONS = createConditions({
  namespace: 'iam',
  variables: ['iam:ActorId'],
});

export const IAM_EVALUATOR = createEvaluator({
  names: SRN_NAMES,
  conditions: IAM_CONDITIONS,
});
