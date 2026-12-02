import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stripComments } from './sourceText.mjs';

/**
 * An Allow on a resource reaches what the registry places under it, so an
 * action checked on a type and on an ancestor of it grants the child wherever
 * it grants the parent. Each action is the `x-iam-resource-type` of one
 * lineage only; a write is never checked as a create.
 */

const serverRoot = fileURLToPath(
  new URL('../../packages/server', import.meta.url)
);
const { load } = createRequire(path.join(serverRoot, 'package.json'))(
  'js-yaml'
);
const specDir = path.join(serverRoot, 'src/rest/openapi/v1');
const ROOTS = new Set(['project', 'project_group']);

const operations = () => {
  return fs
    .readdirSync(specDir)
    .filter((file) => {
      return file.endsWith('.yaml');
    })
    .flatMap((file) => {
      const spec = load(fs.readFileSync(path.join(specDir, file), 'utf8'));
      return Object.entries(spec?.paths ?? {}).flatMap(([route, item]) => {
        return Object.entries(item ?? {}).map(([method, op]) => {
          return { file, route, method, op };
        });
      });
    })
    .filter(({ op }) => {
      return (
        typeof op?.['x-iam-action'] === 'string' &&
        typeof op?.['x-iam-resource-type'] === 'string'
      );
    });
};

/** Each registry type and its non-root parents. */
const registryParents = () => {
  const source = stripComments(
    fs.readFileSync(path.join(serverRoot, 'src/lib/srnRegistry.ts'), 'utf-8')
  );
  const parents = new Map();
  for (const [, type, list] of source.matchAll(
    /^ {2}([a-z][a-z0-9_]*): def\(\[([^\]]*)\]/gm
  )) {
    parents.set(
      type,
      [...list.matchAll(/'([^']*)'/g)]
        .map(([, parent]) => {
          return parent;
        })
        .filter((parent) => {
          return !ROOTS.has(parent);
        })
    );
  }
  return parents;
};

const ancestorsOf = (type, parents, seen = new Set()) => {
  for (const parent of parents.get(type) ?? []) {
    if (seen.has(parent)) continue;
    seen.add(parent);
    ancestorsOf(parent, parents, seen);
  }
  return seen;
};

test('the registry places a child under each parent this test reads', () => {
  assert.deepEqual(registryParents().get('eval_run'), ['eval']);
});

test('no action is checked on a type and on an ancestor of it', () => {
  const parents = registryParents();
  const typesOf = new Map();
  for (const { op } of operations()) {
    const action = op['x-iam-action'];
    typesOf.set(
      action,
      new Set([...(typesOf.get(action) ?? []), op['x-iam-resource-type']])
    );
  }
  const shared = [];
  for (const [action, types] of typesOf) {
    for (const type of types) {
      for (const ancestor of ancestorsOf(type, parents)) {
        if (types.has(ancestor))
          shared.push(`${action}: ${type} under ${ancestor}`);
      }
    }
  }
  assert.deepEqual(shared.sort(), []);
});

test('no update or delete is checked as a create', () => {
  const writes = operations()
    .filter(({ method, op }) => {
      return (
        ['put', 'patch', 'delete'].includes(method) &&
        /^[^:]+:Create/.test(op['x-iam-action'])
      );
    })
    .map(({ method, route, op }) => {
      return `${method.toUpperCase()} ${route}: ${op['x-iam-action']}`;
    });
  assert.deepEqual(writes.sort(), []);
});
