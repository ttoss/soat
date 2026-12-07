import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';

import {
  directoryIndexViolations,
  INDEXLESS_PREFIXES,
  prefixesWithoutIndex,
} from './directoryIndexes';

const buildWith = (pages: string[]): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'directory-indexes-'));
  for (const page of pages) {
    const file = path.join(dir, page, 'index.html');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '<html></html>');
  }
  return dir;
};

test('a prefix with pages beneath it and no page of its own is reported', () => {
  const buildDir = buildWith(['docs/introduction', 'docs/guides/setup']);

  assert.deepEqual(prefixesWithoutIndex({ buildDir }), ['docs', 'docs/guides']);
});

test('a prefix that is a page itself is not reported', () => {
  const buildDir = buildWith(['docs', 'docs/introduction']);

  assert.deepEqual(prefixesWithoutIndex({ buildDir }), []);
});

test('a directory holding only files, not pages, is not a prefix', () => {
  const buildDir = buildWith(['docs']);
  fs.mkdirSync(path.join(buildDir, 'assets', 'js'), { recursive: true });
  fs.writeFileSync(path.join(buildDir, 'assets', 'js', 'main.js'), '');

  assert.deepEqual(prefixesWithoutIndex({ buildDir }), []);
});

test('an exempt prefix is not a violation', () => {
  assert.deepEqual(
    directoryIndexViolations({
      missing: ['docs/api/agents'],
      exempt: [/^docs\/api\/[^/]+$/],
    }),
    []
  );
});

test('a missing prefix no entry exempts is a violation', () => {
  assert.deepEqual(
    directoryIndexViolations({
      missing: ['docs', 'docs/api/agents'],
      exempt: [/^docs\/api\//],
    }),
    ['/docs answers 404: no page at docs/index.html']
  );
});

test('an exempt entry that matches nothing is a violation, so the list shrinks', () => {
  assert.deepEqual(
    directoryIndexViolations({ missing: [], exempt: [/^docs\/advanced$/] }),
    [
      'INDEXLESS_PREFIXES entry /^docs\\/advanced$/ matches no prefix: remove it',
    ]
  );
});

test('the docs root is never exempt', () => {
  assert.ok(
    !INDEXLESS_PREFIXES.some((pattern) => {
      return pattern.test('docs');
    })
  );
});
