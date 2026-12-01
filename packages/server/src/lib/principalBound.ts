import type { PolicyDocument, PolicyDocumentSets } from './iam';
import { validatePolicyDocument } from './iam';
import { isPlainObject } from './plainObject';

/**
 * What a credential holds its key to, beyond the key's grant: stored policies
 * by id, read as they stand at each check; an inline document (an IAM token);
 * policy sets each check must satisfy (the authority an `On-Behalf-Of`
 * assertion carried); or `unbounded`, an IAM token that names its caller
 * without narrowing it, stated so an absent claim stays refused. The key's
 * grant ∩ the bound is the most the credential, and any work it starts, may do.
 */
export type PrincipalBound =
  | { policyIds: string[] }
  | { policy: PolicyDocument }
  | { policySets: PolicyDocumentSets }
  | { unbounded: true };

/** At least one set, each of valid documents; `[[]]` allows nothing. */
export const isPolicySets = (value: unknown): value is PolicyDocumentSets => {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((set) => {
      return (
        Array.isArray(set) &&
        set.every((document) => {
          return validatePolicyDocument(document).valid;
        })
      );
    })
  );
};

/** The stored and signed form, as a JWT claim and a JSON column carry it. */
export const serializeBound = (bound: PrincipalBound): object => {
  if ('policyIds' in bound) return { policy_ids: bound.policyIds };
  if ('policySets' in bound) return { policy_sets: bound.policySets };
  if ('unbounded' in bound) return { unbounded: true };
  return { policy: bound.policy };
};

const parseTerm = (value: Record<string, unknown>): PrincipalBound | null => {
  const policyIds = value.policy_ids;
  if (
    Array.isArray(policyIds) &&
    policyIds.length > 0 &&
    policyIds.every((id) => {
      return typeof id === 'string';
    })
  ) {
    return { policyIds };
  }
  if (value.unbounded === true) return { unbounded: true };
  if (isPolicySets(value.policy_sets)) {
    return { policySets: value.policy_sets };
  }
  const policy = value.policy;
  if (policy !== undefined && validatePolicyDocument(policy).valid) {
    return { policy: policy as PolicyDocument };
  }
  return null;
};

/**
 * Reads a bound back from a claim or a column. `undefined` for an absent one;
 * `null` for a value that is not a bound, which the reader must refuse rather
 * than treat as no bound.
 */
export const parseBound = (
  value: unknown
): PrincipalBound | undefined | null => {
  if (value === undefined || value === null) return undefined;
  if (!isPlainObject(value)) return null;
  return parseTerm(value);
};
