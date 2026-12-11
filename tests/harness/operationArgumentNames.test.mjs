import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * An operation's arguments are one namespace: the CLI turns each into a flag
 * and a tool call sends them as one object, so a name declared in two of
 * path, query and JSON body reaches only one of them.
 */

const serverRoot = fileURLToPath(
  new URL('../../packages/server', import.meta.url)
);
const { load } = createRequire(path.join(serverRoot, 'package.json'))(
  'js-yaml'
);
const specDir = path.join(serverRoot, 'src/rest/openapi/v1');

const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'patch'];

const specs = new Map();
for (const file of fs.readdirSync(specDir).sort()) {
  if (!file.endsWith('.yaml')) continue;
  specs.set(file, load(fs.readFileSync(path.join(specDir, file), 'utf8')));
}

/** Follows a `#/components/<section>/<name>` or `./file.yaml#/…` ref. */
const resolve = (file, node) => {
  if (!node || typeof node.$ref !== 'string') return { file, node };
  const [target, pointer] = node.$ref.split('#');
  const refFile = target ? path.basename(target) : file;
  let resolved = specs.get(refFile);
  for (const key of pointer.split('/').filter(Boolean)) {
    resolved = resolved?.[key];
  }
  return resolve(refFile, resolved);
};

const COMPOSITIONS = ['allOf', 'oneOf', 'anyOf'];

/** Top-level property names of a schema, through `$ref` and compositions. */
const propertyNames = (file, schema) => {
  const { file: owner, node } = resolve(file, schema);
  if (!node || typeof node !== 'object') return [];
  return [
    ...Object.keys(node.properties ?? {}),
    ...COMPOSITIONS.flatMap((keyword) => {
      return (node[keyword] ?? []).flatMap((member) => {
        return propertyNames(owner, member);
      });
    }),
  ];
};

const bodyProperties = (file, operation) => {
  const content = operation.requestBody?.content ?? {};
  return new Set(propertyNames(file, content['application/json']?.schema));
};

/** Each argument name of an operation with the locations declaring it. */
const locationsByName = (file, item, operation) => {
  const locations = new Map();
  const declare = (name, location) => {
    locations.set(name, [...(locations.get(name) ?? []), location]);
  };
  for (const parameter of [
    ...(item.parameters ?? []),
    ...(operation.parameters ?? []),
  ]) {
    const { node } = resolve(file, parameter);
    if (node?.in === 'path' || node?.in === 'query')
      declare(node.name, node.in);
  }
  for (const name of bodyProperties(file, operation)) declare(name, 'body');
  return locations;
};

const operations = [];
for (const [file, spec] of specs) {
  for (const [specPath, item] of Object.entries(spec.paths ?? {})) {
    for (const method of HTTP_METHODS) {
      if (!item[method]) continue;
      operations.push({
        file,
        specPath,
        method,
        item,
        operation: item[method],
      });
    }
  }
}

describe('operation argument names', () => {
  test('the scan reads operations with path, query and body arguments', () => {
    const seen = new Set();
    for (const op of operations) {
      const names = locationsByName(op.file, op.item, op.operation);
      for (const locations of names.values()) seen.add(locations[0]);
    }
    assert.ok(operations.length >= 300, `found ${operations.length}`);
    assert.deepEqual([...seen].sort(), ['body', 'path', 'query']);
  });

  test('no operation declares one name in two locations', () => {
    const collisions = [];
    for (const op of operations) {
      const names = locationsByName(op.file, op.item, op.operation);
      for (const [name, locations] of names) {
        if (locations.length < 2) continue;
        collisions.push(
          `${op.method.toUpperCase()} ${op.specPath} (${op.operation.operationId}): ${name} in ${locations.join(' and ')}`
        );
      }
    }
    assert.deepEqual(collisions, []);
  });
});
