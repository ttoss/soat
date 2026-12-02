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
    .sort();
};

/**
 * Which actions are organization actions is answered once, built-in and
 * registered together, by `findOrganizationActionResourceTypes`; a site
 * reading the built-in ones alone would refuse or ignore registered ones.
 */
describe('organization action catalog', () => {
  test('only the lookup reads the built-in ones', () => {
    assert.deepEqual(filesMatching(/\blistGroupActionCheckedTypes\b/), [
      'lib/iamRegistrations.ts',
      'lib/srnRegistry.ts',
    ]);
  });

  test("the owner's grant names every organization action through the lookup", () => {
    assert.deepEqual(filesMatching(/'organizations:\*'/), [
      'lib/iamRegistrations.ts',
    ]);
  });
});
