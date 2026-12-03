import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stripComments } from './sourceText.mjs';

const srcDir = fileURLToPath(
  new URL('../../packages/server/src', import.meta.url)
);

const filesMatching = (pattern) => {
  return fs
    .readdirSync(srcDir, { recursive: true })
    .filter((entry) => {
      return (
        entry.endsWith('.ts') &&
        pattern.test(
          stripComments(fs.readFileSync(path.join(srcDir, entry), 'utf-8'))
        )
      );
    })
    .map((entry) => {
      return entry.split(path.sep).join('/');
    })
    .sort();
};

/**
 * A task create or transition check carries the action key its action
 * declares only when `lib/taskChecks.ts` builds it; a site naming the action
 * itself builds a check a conditioned policy reads as carrying none.
 */
describe('task checks', () => {
  for (const literal of [
    'tasks:CreateTask',
    'tasks:TransitionTask',
    'tasks:State',
    'tasks:Transition',
  ]) {
    test(`only lib/taskChecks.ts names '${literal}'`, () => {
      assert.deepEqual(filesMatching(new RegExp(`'${literal}'`)), [
        'lib/taskChecks.ts',
      ]);
    });
  }
});
