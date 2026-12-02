import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { PARENT_ACTIONS } from '../../packages/postgresdb/src/migrations/srnRewriteVocabulary.ts';
import { stripComments } from './sourceText.mjs';

/**
 * The migration takes child actions off every stored `Allow` on a parent, so
 * its `PARENT_ACTIONS` must equal what the registry places under each parent
 * and the specs check on each type.
 */

const serverRoot = fileURLToPath(
  new URL('../../packages/server', import.meta.url)
);
const { load } = createRequire(path.join(serverRoot, 'package.json'))(
  'js-yaml'
);
const specDir = path.join(serverRoot, 'src/rest/openapi/v1');
const ROOTS = new Set(['project', 'project_group']);

/** Each type and the actions an operation checks on it. */
const operations = () => {
  return fs
    .readdirSync(specDir)
    .filter((file) => {
      return file.endsWith('.yaml');
    })
    .flatMap((file) => {
      const spec = load(fs.readFileSync(path.join(specDir, file), 'utf8'));
      return Object.values(spec?.paths ?? {}).flatMap((item) => {
        return Object.values(item ?? {});
      });
    })
    .filter((op) => {
      return typeof op?.['x-iam-action'] === 'string';
    });
};

const checkedActions = () => {
  const checked = new Map();
  for (const op of operations()) {
    const types = [
      op['x-iam-resource-type'],
      ...(op['x-iam-also-checked-on'] ?? []).map((entry) => {
        return entry.resource_type;
      }),
    ];
    for (const type of types) {
      checked.set(
        type,
        new Set([...(checked.get(type) ?? []), op['x-iam-action']])
      );
    }
  }
  return checked;
};

/** Each non-root parent in the registry and the types it holds. */
const registryChildren = () => {
  const source = stripComments(
    fs.readFileSync(path.join(serverRoot, 'src/lib/srnRegistry.ts'), 'utf-8')
  );
  const children = new Map();
  for (const [, type, list] of source.matchAll(
    /^ {2}([a-z][a-z0-9_]*): def\(\[([^\]]*)\]/gm
  )) {
    for (const [, parent] of list.matchAll(/'([^']*)'/g)) {
      if (ROOTS.has(parent)) continue;
      children.set(parent, [...(children.get(parent) ?? []), type]);
    }
  }
  return children;
};

const derived = () => {
  const checked = checkedActions();
  return Object.fromEntries(
    [...registryChildren()].map(([parent, types]) => {
      const children = [
        ...new Set(
          types.flatMap((type) => {
            return [...(checked.get(type) ?? [])];
          })
        ),
      ].sort();
      const own = [...(checked.get(parent) ?? [])]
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

test('the migration takes off the child actions of every parent the registry holds', () => {
  assert.deepEqual(sorted(PARENT_ACTIONS), sorted(derived()));
});
