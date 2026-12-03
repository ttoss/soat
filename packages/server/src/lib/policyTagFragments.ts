/**
 * The `iam:ResourceTag/<key>` conditions of a compiled list: matched against
 * each row's own tags column or its parent's, or decided once against a bag
 * every listed row shares (its tagged parent's), as `evaluateCondition`
 * decides it.
 */
import { Op, Sequelize } from '@ttoss/postgresdb';

import type { Statement } from './iam';
import { evaluateCondition } from './iam';
import { RESOURCE_TAG_KEY_PREFIX, resourceTagKey } from './iamConditionKeys';
import { jsonbFn } from './jsonbQuery';
import {
  colRef,
  type ColumnSpec,
  globToLike,
  type ResourceFieldMap,
} from './policyColumns';
import {
  hasUnboundPolicyVariable,
  unsuppliedKeyHolds,
} from './policyVariables';

/**
 * The right-hand side of a JSONB containment test.
 *
 * Sequelize types the operand from the model attribute, which it cannot resolve
 * through an association reference (`$document.tags$`) — it rejects the object
 * with "Invalid value". JSON text gives Postgres an unknown-typed literal it
 * coerces to `jsonb` against the column, so the same `@>` runs either way.
 */
const containmentOperand = (
  spec: ColumnSpec,
  tagKey: string,
  expected: string
): Record<string, string> | string => {
  const pair = { [tagKey]: expected };
  return spec.alias ? JSON.stringify(pair) : pair;
};

/**
 * Build a WHERE fragment for a single tag key-value pair with StringEquals.
 */
const buildTagEqualsFragment = (
  spec: ColumnSpec,
  tagKey: string,
  expected: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Record<string, any> => {
  return {
    [colRef(spec)]: {
      [Op.contains]: containmentOperand(spec, tagKey, expected),
    },
  };
};

/**
 * Build a WHERE fragment for a single tag key-value pair with StringNotEquals.
 *
 * Negating containment, rather than comparing the extracted value, is what
 * makes a resource whose bag holds a *different* value for the key match — the
 * same answer `evaluateCondition` gives when the context key is absent.
 *
 * A resource with no tag bag at all needs the explicit `IS NULL` arm: `NULL @>
 * x` is NULL, not false, so `NOT (tags @> x)` is NULL too and SQL drops the
 * row. Without it an untagged resource silently disappears from every listing
 * a `StringNotEquals` condition touches, which is the common case for memory
 * entries.
 */
const buildTagNotEqualsFragment = (
  spec: ColumnSpec,
  tagKey: string,
  expected: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Record<string, any> => {
  return {
    [Op.or]: [
      { [Op.not]: buildTagEqualsFragment(spec, tagKey, expected) },
      { [colRef(spec)]: null },
    ],
  };
};

/**
 * Build a WHERE fragment for a single tag key-value pair with StringLike.
 */
const buildTagLikeFragment = (
  tagsColumn: ColumnSpec,
  tagKey: string,
  expected: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Record<string, any> | null => {
  if (!/^[\w.-]+$/.test(tagKey)) return null; // skip unsafe keys
  const colPath = tagsColumn.alias
    ? `${tagsColumn.alias}.${tagsColumn.column}`
    : tagsColumn.column;
  return Sequelize.where(
    jsonbFn({
      fn: 'extract_path_text',
      source: { column: colPath },
      params: [tagKey],
    }),
    { [Op.like]: globToLike(expected) }
  ) as unknown as Record<string, unknown>;
};

/**
 * Build WHERE fragments for condition keys that match `iam:ResourceTag/<key>`.
 * Uses `Op.contains` for parameterized JSONB equality, and Sequelize.fn for
 * LIKE/NOT-LIKE comparisons.
 */
const buildTagFragmentForKey = (args: {
  op: string;
  tagsColumn: ColumnSpec;
  tagKey: string;
  expected: string;
}): Array<Record<string, unknown>> => {
  if (args.op === 'StringEquals') {
    return [
      buildTagEqualsFragment(args.tagsColumn, args.tagKey, args.expected),
    ];
  }
  if (args.op === 'StringNotEquals') {
    return [
      buildTagNotEqualsFragment(args.tagsColumn, args.tagKey, args.expected),
    ];
  }
  if (args.op === 'StringLike') {
    const frag = buildTagLikeFragment(
      args.tagsColumn,
      args.tagKey,
      args.expected
    );
    return frag ? [frag] : [];
  }
  return [];
};

/** `null` when a key naming an unbound variable fails, so no row matches. */
const buildTagFragments = (
  statement: Statement,
  tagsColumn: ColumnSpec | undefined
): Array<Record<string, unknown>> | null => {
  const { condition, effect } = statement;
  if (!condition || !tagsColumn) return [];

  const frags: Array<Record<string, unknown>> = [];

  for (const [op, block] of Object.entries(condition)) {
    if (!block) continue;
    for (const [key, expected] of Object.entries(
      block as Record<string, string>
    )) {
      if (!key.startsWith(RESOURCE_TAG_KEY_PREFIX)) continue;
      if (hasUnboundPolicyVariable(expected)) {
        if (unsuppliedKeyHolds({ effect })) continue;
        return null;
      }
      const tagKey = key.slice(RESOURCE_TAG_KEY_PREFIX.length);

      const tagFrags = buildTagFragmentForKey({
        op,
        tagsColumn,
        tagKey,
        expected,
      });
      frags.push(...tagFrags);
    }
  }

  return frags;
};

/** Whether the condition's resource-tag keys hold for one shared bag. */
const resourceTagsHold = (args: {
  statement: Statement;
  bag: Record<string, string>;
}): boolean => {
  const { condition, effect } = args.statement;
  if (!condition) return true;
  const tagBlocks = Object.fromEntries(
    Object.entries(condition).map(([op, block]) => {
      return [
        op,
        Object.fromEntries(
          Object.entries(block ?? {}).filter(([key]) => {
            return key.startsWith(RESOURCE_TAG_KEY_PREFIX);
          })
        ),
      ];
    })
  );
  const context = Object.fromEntries(
    Object.entries(args.bag).map(([key, value]) => {
      return [resourceTagKey(key), value];
    })
  );
  return evaluateCondition({ condition: tagBlocks, context, effect });
};

/**
 * Whose tags one pass of a compiled list reads: each row's own column, each
 * row's parent's column, or one bag every listed row shares.
 */
export type TagPass = 'row' | 'parent' | Record<string, string>;

/**
 * The tag fragments a statement adds in `pass`; `null` when a shared bag
 * fails its condition, so the statement applies to no row in that pass.
 */
export const passTagFragments = (args: {
  statement: Statement;
  fieldMap: ResourceFieldMap;
  pass: TagPass;
}): Array<Record<string, unknown>> | null => {
  if (args.pass === 'row') {
    return buildTagFragments(args.statement, args.fieldMap.tagsColumn);
  }
  if (args.pass === 'parent') {
    return buildTagFragments(args.statement, args.fieldMap.parentTagsColumn);
  }
  return resourceTagsHold({ statement: args.statement, bag: args.pass })
    ? []
    : null;
};
