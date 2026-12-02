import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import {
  CHILD_TYPE_ACTIONS,
  EVALUATION_ACTION_SPLIT,
} from '../../packages/postgresdb/src/migrations/srnRewriteMovedActions.ts';
import { PARENT_ACTIONS } from '../../packages/postgresdb/src/migrations/srnRewriteVocabulary.ts';

/**
 * An `Allow` on a parent loses only the actions a check on a child's own name
 * gated before the migration; the rest it reached already. Read from the
 * pre-migration annotations in `srnRewritePreMigrationChecks.json`, never the
 * current specs, which check parent-reached actions on the child too.
 */

const { children: TREE, checked: CHECKED } = JSON.parse(
  fs.readFileSync(
    new URL('./srnRewritePreMigrationChecks.json', import.meta.url),
    'utf8'
  )
);

const derived = () => {
  return Object.fromEntries(
    Object.entries(TREE).map(([parent, types]) => {
      const children = [
        ...new Set(
          types.flatMap((type) => {
            return CHECKED[type];
          })
        ),
      ].sort();
      const own = CHECKED[parent]
        .filter((action) => {
          return !children.includes(action);
        })
        .sort();
      return [parent, { own, children }];
    })
  );
};

const sorted = (table) => {
  return Object.fromEntries(
    Object.entries(table)
      .sort(([a], [b]) => {
        return a.localeCompare(b);
      })
      .map(([parent, { own, children }]) => {
        return [
          parent,
          { own: [...own].sort(), children: [...children].sort() },
        ];
      })
  );
};

test('the migration takes off a parent only the actions its child gated', () => {
  assert.deepEqual(sorted(PARENT_ACTIONS), sorted(derived()));
});

/** A split evaluations action reached what the action it splits reached. */
const reachedBefore = (parent, action) => {
  const own = derived()[parent].own;
  const [module, name] = action.split(':');
  return (
    own.includes(action) ||
    Object.entries(EVALUATION_ACTION_SPLIT).some(([old, split]) => {
      return split.includes(name) && own.includes(`${module}:${old}`);
    })
  );
};

test('a split evaluations action is never taken off its parent', () => {
  for (const [parent, { children }] of Object.entries(PARENT_ACTIONS)) {
    for (const split of Object.values(EVALUATION_ACTION_SPLIT).flat()) {
      const action = `evaluations:${split}`;
      if (reachedBefore(parent, action))
        assert.ok(!children.includes(action), `${action} on ${parent}`);
    }
  }
});

test('a type condition on a parent follows onto a child only actions the parent reached', () => {
  for (const [parent, byChild] of Object.entries(CHILD_TYPE_ACTIONS)) {
    for (const [child, actions] of Object.entries(byChild)) {
      assert.ok(TREE[parent].includes(child), `${child} under ${parent}`);
      for (const action of actions) {
        assert.ok(
          reachedBefore(parent, action),
          `${action} checked on ${parent} alone before the migration`
        );
      }
    }
  }
});
