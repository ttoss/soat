import { DomainError } from '../errors';
import {
  type ApprovalResolverKind,
  resolverKindsProblems,
} from './approvalResolverKinds';
import { RUNTIME_CONTEXT_CATALOG } from './guardrailRuntimeCatalog';
import { isLogic } from './jsonLogicMapping';
import { rootVarPaths } from './jsonLogicVars';
import { isPlainObject } from './plainObject';

/**
 * Guardrail action classes (see the guardrails module docs):
 *   A — read-only / harmless (always execute)
 *   B — autonomous with a guard (execute iff the guard passes)
 *   C — human sign-off (files an approval item)
 *   D — forbidden (blocked at dispatch)
 */
export const ACTION_CLASSES = ['A', 'B', 'C', 'D'] as const;

export type ActionClass = (typeof ACTION_CLASSES)[number];

/** Fail-closed default: anything nobody classified requires a human. */
export const DEFAULT_ACTION_CLASS: ActionClass = 'C';

export type GuardrailDocument = {
  class: ActionClass | Record<string, unknown>;
  default_class?: ActionClass;
  guard?: Record<string, unknown>;
  escalate?: boolean;
  // Lets a guardrail carry its own sign-off deadline without a separate
  // taxonomy; the governing guardrail's value wins when several apply.
  expires_in?: number;
  // Who may resolve a class-C approval it files; intersected across the
  // guardrails that route one call to approval.
  resolver_kinds?: ApprovalResolverKind[];
};

/** The whole document; a formation guardrail flattens exactly these. */
export const GUARDRAIL_DOCUMENT_KEYS = [
  'class',
  'default_class',
  'guard',
  'escalate',
  'expires_in',
  'resolver_kinds',
] as const satisfies readonly (keyof GuardrailDocument)[];

const isDocumentKey = (
  key: string
): key is (typeof GUARDRAIL_DOCUMENT_KEYS)[number] => {
  return (GUARDRAIL_DOCUMENT_KEYS as readonly string[]).includes(key);
};

export const isActionClass = (value: unknown): value is ActionClass => {
  return (
    typeof value === 'string' &&
    (ACTION_CLASSES as readonly string[]).includes(value)
  );
};

/**
 * Every root-data JSON Logic `var` path referenced by a document's `class` and
 * `guard` expressions, de-duplicated and in first-seen order. This is the exact set the
 * evaluation audit record snapshots (guardrails.md — Evaluation Audit Record):
 * only the vars an expression actually read, keyed by fully-qualified path. A
 * literal `class` (no expression) contributes nothing.
 */
export const collectDocumentVarPaths = (
  document: GuardrailDocument
): string[] => {
  const paths: string[] = [];
  if (isPlainObject(document.class)) {
    paths.push(...rootVarPaths(document.class));
  }
  if (isPlainObject(document.guard)) {
    paths.push(...rootVarPaths(document.guard));
  }
  return [...new Set(paths)];
};

const isAllowedVarPath = (path: string): boolean => {
  if (path === 'args' || path.startsWith('args.')) return true;
  if (path === 'context' || path.startsWith('context.')) return true;
  return RUNTIME_CONTEXT_CATALOG.has(path);
};

const assertVarNamespaces = (expression: unknown, field: string): void => {
  for (const path of rootVarPaths(expression)) {
    if (isAllowedVarPath(path)) continue;
    const detail = path.startsWith('runtime.')
      ? `'${path}' is not in the runtime.* catalog`
      : `'${path}' is outside the args.* / context.* / runtime.* namespaces`;
    throw new DomainError(
      'VALIDATION_FAILED',
      `Guardrail ${field} expression references an unknown variable: ${detail}.`,
      { field, var: path }
    );
  }
};

const assertKnownKeys = (document: Record<string, unknown>): void => {
  for (const key of Object.keys(document)) {
    if (!isDocumentKey(key)) {
      throw new DomainError(
        'VALIDATION_FAILED',
        `Guardrail document has an unknown field '${key}'. Allowed fields: ${GUARDRAIL_DOCUMENT_KEYS.join(', ')}.`,
        { field: key }
      );
    }
  }
};

const validateClassField = (klass: unknown): void => {
  if (typeof klass === 'string') {
    if (!isActionClass(klass)) {
      throw new DomainError(
        'VALIDATION_FAILED',
        `Guardrail 'class' literal must be one of ${ACTION_CLASSES.join(' / ')}.`
      );
    }
    return;
  }
  if (isLogic(klass)) {
    assertVarNamespaces(klass, 'class');
    return;
  }
  throw new DomainError(
    'VALIDATION_FAILED',
    "Guardrail 'class' must be a class literal (A/B/C/D) or a JSON Logic expression."
  );
};

const validateGuardField = (document: Record<string, unknown>): void => {
  if (!('guard' in document) || document.guard === undefined) {
    return;
  }
  if (!isLogic(document.guard)) {
    throw new DomainError(
      'VALIDATION_FAILED',
      "Guardrail 'guard' must be a JSON Logic expression."
    );
  }
  assertVarNamespaces(document.guard, 'guard');
};

const validateOptionalFields = (document: Record<string, unknown>): void => {
  if ('default_class' in document && !isActionClass(document.default_class)) {
    throw new DomainError(
      'VALIDATION_FAILED',
      `Guardrail 'default_class' must be one of ${ACTION_CLASSES.join(' / ')}.`
    );
  }
  validateGuardField(document);
  if ('escalate' in document && typeof document.escalate !== 'boolean') {
    throw new DomainError(
      'VALIDATION_FAILED',
      "Guardrail 'escalate' must be a boolean."
    );
  }
  if (
    'expires_in' in document &&
    (typeof document.expires_in !== 'number' ||
      !Number.isInteger(document.expires_in) ||
      document.expires_in <= 0)
  ) {
    throw new DomainError(
      'VALIDATION_FAILED',
      "Guardrail 'expires_in' must be a positive integer (seconds).",
      { field: 'expires_in' }
    );
  }
  const [problem] = resolverKindsProblems({
    value: document.resolver_kinds,
    path: 'document.resolver_kinds',
  });
  if (problem) {
    throw new DomainError('VALIDATION_FAILED', problem.message, {
      field: 'resolver_kinds',
      path: problem.path,
    });
  }
};

/**
 * Validates a guardrail document against the `{ class, default_class, guard?,
 * escalate? }` contract and the fail-closed variable rules. Throws
 * `DomainError('VALIDATION_FAILED', ...)` on any violation so the route handler
 * returns `400`. Pure — no database or evaluation, safe to call on every write.
 */
export const validateGuardrailDocument = (document: unknown): void => {
  if (!isPlainObject(document)) {
    throw new DomainError(
      'VALIDATION_FAILED',
      'Guardrail document must be a JSON object.'
    );
  }

  assertKnownKeys(document);

  if (!('class' in document)) {
    throw new DomainError(
      'VALIDATION_FAILED',
      "Guardrail document is missing the required 'class' field."
    );
  }

  validateClassField(document.class);
  validateOptionalFields(document);
};
