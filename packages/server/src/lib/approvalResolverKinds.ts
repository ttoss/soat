import { DomainError } from '../errors';
import type { RequestPrincipal } from './principals';
import type { ValidationProblem } from './validationProblems';

/**
 * The principal kinds an approval can admit as its resolver. `user` covers an
 * OAuth grant acting for that user: it is not proof a human was present.
 */
export const APPROVAL_RESOLVER_KINDS = ['user', 'api_key'] as const;

export type ApprovalResolverKind = (typeof APPROVAL_RESOLVER_KINDS)[number];

/** Null admits every principal holding `approvals:ResolveApproval`. */
export type ApprovalResolverKinds = ApprovalResolverKind[] | null;

const isResolverKind = (value: unknown): value is ApprovalResolverKind => {
  return APPROVAL_RESOLVER_KINDS.some((kind) => {
    return kind === value;
  });
};

/**
 * Why a declared `resolver_kinds` is refused at write: not a list, an empty
 * one (an item nobody could resolve), or a kind no principal has. Undefined
 * and null declare nothing.
 */
export const resolverKindsProblems = (args: {
  value: unknown;
  path: string;
}): ValidationProblem[] => {
  const { value, path } = args;
  if (value === undefined || value === null) return [];
  const allowed = APPROVAL_RESOLVER_KINDS.join(', ');
  if (!Array.isArray(value)) {
    return [
      {
        code: 'INVALID_TYPE',
        path,
        message: `\`resolver_kinds\` must be a list of ${allowed}.`,
      },
    ];
  }
  if (value.length === 0) {
    return [
      {
        code: 'INVALID_VALUE',
        path,
        message:
          '`resolver_kinds` must name at least one kind; omit it to admit every kind.',
      },
    ];
  }
  return value.flatMap((kind, index) => {
    if (isResolverKind(kind)) return [];
    return [
      {
        code: 'INVALID_VALUE',
        path: `${path}[${index}]`,
        message: `\`resolver_kinds\` names unknown kind '${String(kind)}'; expected one of ${allowed}.`,
      },
    ];
  });
};

/** A declaration already validated at write, as the item freezes it. */
export const declaredResolverKinds = (
  value: unknown
): ApprovalResolverKinds => {
  if (!Array.isArray(value)) return null;
  return APPROVAL_RESOLVER_KINDS.filter((kind) => {
    return value.includes(kind);
  });
};

/**
 * The kinds every declaration admits. Null when none declares any; an empty
 * list when they admit no kind in common.
 */
export const intersectResolverKinds = (
  declarations: ApprovalResolverKinds[]
): ApprovalResolverKinds => {
  return declarations.reduce<ApprovalResolverKinds>((acc, declared) => {
    if (declared === null) return acc;
    if (acc === null) return [...declared];
    return acc.filter((kind) => {
      return declared.includes(kind);
    });
  }, null);
};

/**
 * Refuses a resolver whose principal kind the item does not admit. Runs after
 * the `approvals:ResolveApproval` check, so a caller without the action is
 * still `403 FORBIDDEN`.
 */
export const assertResolverAdmitted = (args: {
  approvalId: string;
  resolverKinds: ApprovalResolverKinds;
  resolvedBy: RequestPrincipal;
}): void => {
  const { resolverKinds } = args;
  if (resolverKinds === null) return;
  if (
    resolverKinds.some((kind) => {
      return kind === args.resolvedBy.principalType;
    })
  ) {
    return;
  }
  throw new DomainError(
    'APPROVAL_RESOLVER_NOT_ALLOWED',
    `Approval '${args.approvalId}' may be resolved only by: ${resolverKinds.join(', ')}.`,
    { approval_id: args.approvalId, resolver_kinds: resolverKinds }
  );
};
