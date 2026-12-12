import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stripComments } from './sourceText.mjs';

/**
 * A pin is a list filter that also confines the resource's create and by-id
 * operations. Each SRN parent of the resource's type is a pin, `<parent>_id`,
 * derived from `lib/srnRegistry.ts`; any other pin is declared once, as
 * `x-naturali-engine-pin: { field, match }` on the list operation's query
 * parameter. Every other operation of the resource carries the same-named
 * parameter, and `rest/v1/resourcePins.ts` is the one place that reads and
 * enforces it.
 */

const serverRoot = fileURLToPath(
  new URL('../../packages/server', import.meta.url)
);
const { load } = createRequire(path.join(serverRoot, 'package.json'))(
  'js-yaml'
);
const specDir = path.join(serverRoot, 'src/rest/openapi/v1');
const srcDir = path.join(serverRoot, 'src');

const CHOKEPOINT = 'rest/v1/resourcePins.ts';
const MATCHES = new Set(['equals', 'path_prefix']);
const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'patch'];

/**
 * By-id query parameters that share a list filter's name without being a pin:
 * a nested listing pages by its parent's names, a project selector is scoped
 * by IAM, and an export filters what it exports.
 */
const NOT_PINS = new Set([
  'limit',
  'cursor',
  'project_id',
  'exportMemories?tags',
]);

/** Parents a caller's scope already names, as `resourcePins.ts` skips them. */
const NOT_PARENT_PINS = new Set(['null', 'project']);

/** The types `resourcePins.ts` exempts from parent pins, read from its source. */
const PARENTS_NOT_PINNED = Object.fromEntries(
  [
    ...(/const PARENTS_NOT_PINNED[^{]*\{([^}]*)\}/.exec(
      fs.readFileSync(path.join(srcDir, CHOKEPOINT), 'utf8')
    )?.[1] ?? '').matchAll(/^ {2}([a-z][a-z0-9_]*):/gm),
  ].map((match) => {
    return [match[1], true];
  })
);

const PARENT_LISTS = {
  TOP: ['null'],
  PROJECT: ['project'],
  GROUP: ['organization'],
};

/** Each registry type's `<parent>_id` pins, read from its entry as `resourcePins` derives them. */
const readParentPins = (registrySource) => {
  const pins = new Map();
  const entries = stripComments(registrySource).split(/\n(?= {2}[a-z])/);
  for (const entry of entries) {
    const match =
      /^ {2}([a-z][a-z0-9_]*): (def|flat)\(\s*(\[[^\]]*\]|[A-Z]+)?/.exec(entry);
    if (!match) continue;
    const [, type, form, list] = match;
    const parents =
      form === 'flat'
        ? ['project']
        : (PARENT_LISTS[list] ??
          [...list.matchAll(/'([a-z0-9_]+)'|\bnull\b/g)].map((m) => {
            return m[1] ?? 'null';
          }));
    const singleton = /cardinality: '(singleton|collection_only)'/.test(entry);
    pins.set(
      type,
      singleton
        ? []
        : parents
            .filter((parent) => {
              return !NOT_PARENT_PINS.has(parent);
            })
            .map((parent) => {
              return `${parent}_id`;
            })
    );
  }
  return pins;
};

const PARENT_PINS = readParentPins(
  fs.readFileSync(path.join(srcDir, 'lib/srnRegistry.ts'), 'utf8')
);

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

const operations = [];
for (const [file, spec] of specs) {
  for (const [specPath, item] of Object.entries(spec.paths ?? {})) {
    for (const method of HTTP_METHODS) {
      const operation = item[method];
      if (!operation) continue;
      const parameters = [
        ...(item.parameters ?? []),
        ...(operation.parameters ?? []),
      ].map((parameter) => {
        return resolve(file, parameter).node;
      });
      operations.push({ file, specPath, method, operation, parameters });
    }
  }
}

const queryNames = (op) => {
  const names = new Set();
  for (const parameter of op.parameters) {
    if (parameter?.in === 'query') names.add(parameter.name);
  }
  return names;
};

const jsonBodySchema = (op) => {
  return op.operation.requestBody?.content?.['application/json']?.schema;
};

/** Top-level JSON body property names, through `$ref` and `allOf`/`oneOf`/`anyOf`. */
const bodyProperties = (op) => {
  const names = new Set();
  const pending = [[op.file, jsonBodySchema(op)]];
  while (pending.length > 0) {
    const { file, node: schema } = resolve(...pending.pop());
    if (!schema || typeof schema !== 'object') continue;
    for (const name of Object.keys(schema.properties ?? {})) names.add(name);
    const members = [
      ...(schema.allOf ?? []),
      ...(schema.oneOf ?? []),
      ...(schema.anyOf ?? []),
    ];
    for (const member of members) pending.push([file, member]);
  }
  return names;
};

const label = (op) => {
  return `${op.method.toUpperCase()} ${op.specPath} (${op.operation.operationId})`;
};

const isList = (op) => {
  return op.method === 'get' && !op.specPath.includes('{');
};

const parentPinsOf = (op) => {
  const type = op.operation['x-iam-resource-type'];
  if (Object.hasOwn(PARENTS_NOT_PINNED, type)) return [];
  return PARENT_PINS.get(type) ?? [];
};

/** Every pin the spec declares, with the list operation it is declared on. */
const declarations = [];
for (const op of operations) {
  for (const parameter of op.parameters) {
    if (parameter?.['x-naturali-engine-pin'] === undefined) continue;
    declarations.push({ list: op, name: parameter.name, parameter });
  }
}

/** The operations a list's pins confine: its create and its by-id routes. */
const confinedBy = (list) => {
  return operations.filter((op) => {
    if (op.operation['x-iam-action'] === undefined) return false;
    if (op.specPath === list.specPath) return op.method === 'post';
    return op.specPath.startsWith(`${list.specPath}/{`);
  });
};

/** Every pin in force: the declared ones and each resource list's parent pins. */
const pins = [
  ...declarations,
  ...operations
    .filter((op) => {
      return isList(op) && confinedBy(op).length > 0;
    })
    .flatMap((list) => {
      return parentPinsOf(list).map((name) => {
        return { list, name };
      });
    }),
];

const isMalformed = ({ list, parameter }) => {
  const pin = parameter['x-naturali-engine-pin'];
  return (
    !isList(list) ||
    parameter.in !== 'query' ||
    typeof pin?.field !== 'string' ||
    !MATCHES.has(pin.match) ||
    Object.keys(pin).length !== 2
  );
};

const undeclaredPinsOf = (list) => {
  const declared = new Set();
  for (const d of pins) if (d.list === list) declared.add(d.name);
  const found = [];
  for (const op of confinedBy(list)) {
    for (const name of queryNames(op)) {
      if (NOT_PINS.has(name)) continue;
      if (NOT_PINS.has(`${op.operation.operationId}?${name}`)) continue;
      if (!queryNames(list).has(name) || declared.has(name)) continue;
      found.push(
        `${label(op)} ?${name} is not declared on ${list.operation.operationId}`
      );
    }
  }
  return found;
};

const sources = () => {
  return fs
    .readdirSync(srcDir, { recursive: true })
    .filter((entry) => {
      return entry.endsWith('.ts');
    })
    .map((entry) => {
      return {
        entry: entry.split(path.sep).join('/'),
        source: fs.readFileSync(path.join(srcDir, entry), 'utf8'),
      };
    });
};

describe('query pins', () => {
  test('each pin is declared on a list operation as { field, match }', () => {
    const malformed = declarations.filter(isMalformed).map(({ list, name }) => {
      return `${label(list)} ?${name}`;
    });
    assert.deepEqual(malformed, []);
  });

  test('every create and by-id operation of a pinned resource carries its pins', () => {
    const missing = [];
    for (const { list, name } of pins) {
      for (const op of confinedBy(list)) {
        if (queryNames(op).has(name) || bodyProperties(op).has(name)) continue;
        missing.push(`${label(op)} lacks ?${name}`);
      }
    }
    assert.deepEqual(missing, []);
  });

  test('a by-id query parameter named like a list filter is a declared pin', () => {
    assert.deepEqual(operations.filter(isList).flatMap(undeclaredPinsOf), []);
  });

  test('pins are read only through the chokepoint', () => {
    const readers = sources()
      .filter(({ entry, source }) => {
        return entry !== CHOKEPOINT && /\breadQueryPin\b/.test(source);
      })
      .map(({ entry }) => {
        return entry;
      });
    assert.deepEqual(readers, []);
  });

  test('each pinned resource enforces its declaration in exactly one module', () => {
    const all = sources();
    const lists = new Set(
      pins.map((d) => {
        return d.list.operation.operationId;
      })
    );
    const unenforced = [...lists].sort().filter((operationId) => {
      const pattern = new RegExp(
        `resourcePins\\(\\{\\s*listOperation:\\s*'${operationId}'`
      );
      let modules = 0;
      for (const { source } of all) if (pattern.test(source)) modules += 1;
      return modules !== 1;
    });
    assert.deepEqual(unenforced, []);
  });

  test('every operation on a type with a parent takes its <parent>_id', () => {
    const missing = [];
    for (const op of operations) {
      for (const name of parentPinsOf(op)) {
        if (
          op.parameters.some((parameter) => {
            return parameter?.name === name;
          }) ||
          bodyProperties(op).has(name)
        ) {
          continue;
        }
        missing.push(`${label(op)} lacks ${name}`);
      }
    }
    assert.deepEqual(missing, []);
  });

  test('no spec declares a parent pin by hand', () => {
    const handDeclared = declarations
      .filter(({ list, name }) => {
        return (
          PARENT_PINS.get(list.operation['x-iam-resource-type']) ?? []
        ).includes(name);
      })
      .map(({ list, name }) => {
        return `${list.operation.operationId}?${name}`;
      });
    assert.deepEqual(handDeclared, []);
  });

  test('a type exempt from parent pins has a parent', () => {
    assert.ok(Object.keys(PARENTS_NOT_PINNED).length > 0, 'exemptions read');
    const stale = Object.keys(PARENTS_NOT_PINNED).filter((type) => {
      return (PARENT_PINS.get(type) ?? []).length === 0;
    });
    assert.deepEqual(stale, []);
  });

  test('parent pins follow the registry entry', () => {
    const pinsOf = (entry) => {
      return readParentPins(`  ${entry}\n`).values().next().value;
    };
    assert.deepEqual(pinsOf("chat: flat('chats'),"), []);
    assert.deepEqual(
      pinsOf("chat: def(['agent'], { checkedBy: ['chats'] }),"),
      ['agent_id']
    );
    assert.deepEqual(
      pinsOf("policy: def([null, 'organization', 'project'], {"),
      ['organization_id']
    );
    assert.deepEqual(
      pinsOf("usage: def(['organization'], { cardinality: 'singleton' }),"),
      []
    );
  });

  test('the pins in force are the documented ones', () => {
    const declared = pins
      .map((d) => {
        return `${d.list.operation.operationId}?${d.name}`;
      })
      .sort();
    assert.deepEqual(declared, [
      'listDocuments?path_prefix',
      'listMemories?actor_id',
      'listMemories?memory_store_id',
      'listOrchestrationRuns?orchestration_id',
      'listPlaybookCases?actor_id',
      'listPlaybookCases?playbook_id',
      'listPolicies?organization_id',
      'listSessions?agent_id',
      'listTasks?workflow_id',
      'listTriggerFirings?trigger_id',
    ]);
  });
});
