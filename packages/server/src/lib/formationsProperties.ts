/**
 * The rules that govern a formation resource declaration's `properties` bag.
 *
 * Both live here once rather than per pipeline: restated, the key normalization
 * gets skipped by some modules, and a second merge/changed predicate with
 * different semantics lets `plan-formation` disagree with the apply it
 * previewed.
 *
 * Neither function takes, returns or inspects a field *name*: one rewrites only
 * an object's own keys via the shared shallow normalizer, the other moves whole
 * values (`.claude/rules/case-convention.md`).
 */

import { isDeepStrictEqual } from 'node:util';

import type { PropertyComparison } from './formationsComparison';
import { normalizePropertyKeys } from './resource-inputs/normalizers';

/**
 * Puts a resource declaration's top-level property keys into the snake_case the
 * OpenAPI schemas, the modules' `read()` output, and the persisted
 * `lastAppliedProperties` all use — so a template may be authored in either
 * casing and every stage downstream agrees on the key set.
 *
 * The one place this happens per pipeline (validate, plan, apply, and the
 * module-dispatch seam), rather than in each module by hand, where any one of
 * them can forget. Shallow, per `case-convention.md`: nested value
 * bags — a policy `document`, orchestration node expressions, free-form
 * `metadata` — are copied as values and never inspected.
 */
export const normalizeDeclaredProperties = (
  properties: Record<string, unknown>
): Record<string, unknown> => {
  return normalizePropertyKeys(properties);
};

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};

// Fills each `undefined` in `value` from `previous` at the same path; one with
// no previous value is left out, an array item included.
const keepUnresolved = (args: {
  value: unknown;
  previous: unknown;
}): unknown => {
  const { value, previous } = args;
  if (value === undefined) return previous;
  if (Array.isArray(value)) {
    const before = Array.isArray(previous) ? previous : [];
    return value.flatMap((item, index) => {
      const kept = keepUnresolved({ value: item, previous: before[index] });
      return kept === undefined ? [] : [kept];
    });
  }
  if (isPlainObject(value)) {
    const before = isPlainObject(previous) ? previous : {};
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      const kept = keepUnresolved({ value: item, previous: before[key] });
      if (kept !== undefined) result[key] = kept;
    }
    return result;
  }
  return value;
};

const differs = (args: {
  keys: string[];
  from: Record<string, unknown>;
  to: Record<string, unknown>;
  comparison: PropertyComparison;
}): boolean => {
  const from = args.comparison.comparable(args.from);
  const to = args.comparison.comparable(args.to);
  return args.keys.some((key) => {
    if (args.comparison.settled.has(key)) return false;
    return !isDeepStrictEqual(from[key], to[key]);
  });
};

/**
 * Applies the "an undefined value reuses the last-applied value" rule and
 * reports whether the result differs from `lastApplied`.
 *
 * A value resolving to `undefined`, at any depth, means its parameter was kept:
 * reuse the `lastApplied` value at the same path where there is one, otherwise
 * drop the field so the underlying resource preserves what it has (a secret's
 * encrypted value is never re-applied).
 *
 * A property `lastApplied` declared that the template no longer declares is
 * removed: `null` when `clearable` names it (left out of `snapshot`, the
 * `lastAppliedProperties` to persist), else kept at its last-applied value, or
 * left out when `uncleared` is `omit` (a rollback restores only what it held).
 *
 * `plan-formation` and apply both take this verdict, and neither passes live
 * state: a plan deciding against what it read would preview an action its
 * deploy never takes. Live state is `driftedFrom`'s question. Both sides are
 * compared through `comparison` (`formationsComparison.ts`).
 */
export const mergeWithPrevious = (args: {
  resolved: Record<string, unknown>;
  lastApplied: Record<string, unknown>;
  clearable: ReadonlySet<string>;
  uncleared: 'keep' | 'omit';
  comparison: PropertyComparison;
}): {
  merged: Record<string, unknown>;
  changed: boolean;
  snapshot: Record<string, unknown>;
} => {
  const { resolved, lastApplied, clearable } = args;
  const merged: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(resolved)) {
    const kept = keepUnresolved({ value, previous: lastApplied[key] });
    if (kept !== undefined) merged[key] = kept;
  }
  const cleared = new Set<string>();
  for (const key of Object.keys(lastApplied)) {
    if (key in resolved) continue;
    if (clearable.has(key)) {
      merged[key] = null;
      cleared.add(key);
    } else if (args.uncleared === 'keep') {
      merged[key] = lastApplied[key];
    }
  }
  const changed = differs({
    keys: Object.keys(merged),
    from: lastApplied,
    to: merged,
    comparison: args.comparison,
  });
  const snapshot = Object.fromEntries(
    Object.entries(merged).filter(([key]) => {
      return !cleared.has(key);
    })
  );
  return { merged, changed, snapshot };
};

/** Whether the live resource moved away from what its last deploy applied. */
export const driftedFrom = (args: {
  live: Record<string, unknown>;
  lastApplied: Record<string, unknown>;
  comparison: PropertyComparison;
}): boolean => {
  return differs({
    keys: Object.keys(args.lastApplied),
    from: args.live,
    to: args.lastApplied,
    comparison: args.comparison,
  });
};
