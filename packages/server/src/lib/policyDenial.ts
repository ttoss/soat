import { carriesDenial } from '@ttoss/iam';

import { DomainError } from '../errors';

/**
 * A denial decides what every caller under the policy reads, so only an
 * unrestricted admin writes a policy carrying one.
 */
export const assertMayWriteDenial = (args: {
  document: unknown;
  writerUnrestricted: boolean;
}): void => {
  if (args.writerUnrestricted || !carriesDenial(args.document)) return;
  throw new DomainError(
    'POLICY_DENIAL_RESERVED',
    'Only an unrestricted admin may write a policy statement carrying a denial.'
  );
};
