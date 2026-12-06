import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import url from 'node:url';

import { sdkSrnTypes } from '../../packages/sdk/scripts/srnTypes.ts';

/**
 * `@naturali/engine-sdk` ships the server's `lib/srn.ts` verbatim, so a client builds, parses and matches
 * names exactly as the server does, and types its builder on a table generated from the
 * registry's built-in types.
 */

const read = (relativePath) => {
  return fs.readFileSync(new URL(`../../${relativePath}`, import.meta.url), {
    encoding: 'utf8',
  });
};

const SRN_MODULES = ['srn.ts'];

/** The server's `@ttoss/iam`, which a copy outside the server package cannot resolve by name. */
const IAM_ENTRY = url.pathToFileURL(
  createRequire(
    new URL('../../packages/server/package.json', import.meta.url)
  ).resolve('@ttoss/iam')
).href;

/** Node resolves no extensionless specifier, so a copy names each import's file. */
const loadServerLib = async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-srn-'));
  for (const file of [...SRN_MODULES, 'srnRegistry.ts']) {
    fs.writeFileSync(
      path.join(dir, file),
      read(`packages/server/src/lib/${file}`)
        .replace("from './srn';", "from './srn.ts';")
        .replace("from '@ttoss/iam';", `from '${IAM_ENTRY}';`)
    );
  }
  const load = (file) => {
    return import(url.pathToFileURL(path.join(dir, file)).href);
  };
  return { srn: await load('srn.ts'), registry: await load('srnRegistry.ts') };
};

const { srn, registry } = await loadServerLib();

const sdkEntry = read('packages/sdk/src/index.ts');

/** The names `src/index.ts` re-exports from `from`, types aside. */
const exportsFrom = (from) => {
  const match = sdkEntry.match(
    new RegExp(`export \\{([^}]*)\\} from '${from.replaceAll('.', '\\.')}'`)
  );
  return (match?.[1] ?? '')
    .split(',')
    .map((name) => {
      return name.trim();
    })
    .filter((name) => {
      return name && !name.startsWith('type ');
    });
};

describe('SDK SRN export', () => {
  test('the SDK generate step copies the server source verbatim', () => {
    const generate = read('packages/sdk/scripts/generate.ts');
    assert.match(generate, /SRN_MODULES = \['srn\.ts'\]/);
    assert.match(generate, /readFileSync\(source/);
  });

  test('the entry point exports every function of the server module', () => {
    const exported = [
      ...exportsFrom('./generated/srn.js'),
      ...exportsFrom('./srn.js'),
    ].filter((name) => {
      return name !== 'createSrnBuilder';
    });
    const functions = Object.entries(srn)
      .filter(([, value]) => {
        return typeof value === 'function';
      })
      .map(([name]) => {
        return name;
      });
    assert.deepEqual([...exported].sort(), [...functions].sort());
  });
});

/** A hand-written SDK source naming this many registry types is a copy of the table. */
const COPIED_TABLE = 4;

const handWrittenSdkSources = () => {
  return ['src', 'scripts'].flatMap((dir) => {
    return fs
      .readdirSync(new URL(`../../packages/sdk/${dir}`, import.meta.url), {
        recursive: true,
      })
      .filter((entry) => {
        return entry.endsWith('.ts') && !entry.startsWith('generated');
      })
      .map((entry) => {
        return `packages/sdk/${dir}/${entry}`;
      });
  });
};

const namedTypes = ({ file, typeNames }) => {
  return new Set(
    [...read(file).matchAll(/'([a-z][a-z0-9_]*)'/g)]
      .map((match) => {
        return match[1];
      })
      .filter((name) => {
        return typeNames.has(name);
      })
  );
};

describe('SDK SRN type table', () => {
  test('carries every built-in type with its parents', () => {
    const expected = Object.fromEntries(
      Object.entries(registry.BUILT_IN_SRN_TYPES).map(([type, { parents }]) => {
        return [type, { parents }];
      })
    );
    assert.deepEqual(
      sdkSrnTypes({ types: registry.BUILT_IN_SRN_TYPES }),
      expected
    );
  });

  test('the SDK generate step writes it from the server registry', () => {
    const generate = read('packages/sdk/scripts/generate.ts');
    assert.match(
      generate,
      /import \{ BUILT_IN_SRN_TYPES \} from '\.\.\/\.\.\/server\/src\/lib\/srnRegistry';/
    );
    assert.match(generate, /writeSrnTypes\(\{\s*types: BUILT_IN_SRN_TYPES,/);
  });

  test('the SDK build reruns when a server source it generates from changes', () => {
    const { inputs } = JSON.parse(read('turbo.json')).tasks[
      '@naturali/engine-sdk#build'
    ];
    for (const file of [...SRN_MODULES, 'srnRegistry.ts']) {
      assert.ok(inputs.includes(`../server/src/lib/${file}`), file);
    }
  });

  test('the SDK entry point exports it and types its builder on it', () => {
    assert.match(
      sdkEntry,
      /export \{\s*BUILT_IN_SRN_TYPES,\s*type BuiltInSrnType,\s*\} from '\.\/generated\/srnTypes\.js';/
    );
    assert.deepEqual(exportsFrom('./srn.js').sort(), [
      'buildSrn',
      'createSrnBuilder',
      'parseSrn',
    ]);
  });

  test('no hand-written SDK source copies the type table', () => {
    const typeNames = new Set(Object.keys(registry.BUILT_IN_SRN_TYPES));
    const copies = handWrittenSdkSources().filter((file) => {
      return namedTypes({ file, typeNames }).size >= COPIED_TABLE;
    });
    assert.deepEqual(copies, []);
  });
});

describe('SRN round trip', () => {
  const names = [
    'srn:project',
    'srn:project/prj_a',
    'srn:project/prj_a/agent',
    'srn:project/prj_a/agent/agt_1',
    'srn:project/prj_a/memory_store/mst_1/memory/mem_1',
    'srn:project/p/devanity.report/r1',
  ];

  for (const name of names) {
    test(`${name}`, () => {
      const parsed = srn.parseSrn(name);
      assert.ok(parsed.ok);
      assert.equal(parsed.value.kind, 'name');
      assert.equal(srn.buildSrn({ steps: parsed.value.steps }), name);
    });
  }

  test('a path alias with reserved characters', () => {
    const segments = ['docs', 'a b*?%/é.md'];
    const alias = srn.buildPathAlias({ projectId: 'prj_a', segments });
    const parsed = srn.parseSrn(alias);
    assert.ok(parsed.ok);
    assert.deepEqual(parsed.value, {
      kind: 'alias',
      rootId: 'prj_a',
      segments,
    });
    assert.equal(srn.srnLeafType(parsed.value), 'path');
  });

  test('a malformed name fails to parse', () => {
    const malformed = [
      '',
      'srn:',
      'srn:project//agent',
      'srn:project/a*b',
      'srn:project/prj_a/path/a%2ab',
      'srn:project/prj_a/path/..',
    ];
    for (const bad of malformed) {
      assert.equal(srn.parseSrn(bad).ok, false, bad);
    }
  });

  test('a pattern covers its ancestor and `**` reaches nested names', () => {
    const name = 'srn:project/prj_a/workflow/wfl_1/task/tsk_1';
    assert.ok(
      srn.srnAncestors(name).includes('srn:project/prj_a/workflow/wfl_1')
    );
    assert.equal(
      srn.matchSrnPattern({ pattern: 'srn:project/**/task/*', name }),
      true
    );
    assert.equal(
      srn.matchSrnPattern({ pattern: 'srn:project/**/agent/*', name }),
      false
    );
  });
});
