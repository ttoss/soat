import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';

import * as srn from '../../packages/server/src/lib/srn.ts';

/**
 * `@soat/sdk` ships the server's `lib/srn.ts` verbatim, so a client builds,
 * parses and matches names exactly as the server does.
 */

const read = (relativePath) => {
  return fs.readFileSync(new URL(`../../${relativePath}`, import.meta.url), {
    encoding: 'utf8',
  });
};

const sdkEntry = read('packages/sdk/src/index.ts');
const sdkSrnExports = sdkEntry.match(
  /export \{([^}]*)\} from '\.\/generated\/srn\.js'/
);

describe('SDK SRN export', () => {
  test('the SDK generate step copies the server source verbatim', () => {
    const generate = read('packages/sdk/scripts/generate.ts');
    assert.match(generate, /server\/src\/lib\/srn\.ts/);
    assert.match(generate, /readFileSync\(SRN_SOURCE/);
  });

  test('the entry point exports every function of the server module', () => {
    assert.ok(sdkSrnExports);
    const exported = sdkSrnExports[1]
      .split(',')
      .map((name) => name.trim())
      .filter((name) => name && !name.startsWith('type '));
    const functions = Object.entries(srn)
      .filter(([, value]) => typeof value === 'function')
      .map(([name]) => name);
    assert.deepEqual([...exported].sort(), [...functions].sort());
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
      projectId: 'prj_a',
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
    assert.equal(srn.matchSrnPattern({ pattern: 'srn:project/**/task/*', name }), true);
    assert.equal(srn.matchSrnPattern({ pattern: 'srn:project/**/agent/*', name }), false);
  });
});
