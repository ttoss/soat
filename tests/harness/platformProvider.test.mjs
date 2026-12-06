import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stripComments } from './sourceText.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const libDir = path.join(repoRoot, 'packages/server/src/lib');
const HOME = 'platformProvider.ts';

const tsFiles = (dir) => {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return tsFiles(full);
    return entry.name.endsWith('.ts') ? [full] : [];
  });
};

/**
 * The SKU vendor every platform meter and resource price row is filed under
 * lives in `lib/platformProvider.ts`: a meter that spells it itself prices
 * against rows the others never write.
 */
describe('platform provider slug', () => {
  test('only platformProvider.ts names the platform SKU vendor', () => {
    const home = fs.readFileSync(path.join(libDir, HOME), 'utf-8');
    const slug = home.match(/PLATFORM_PROVIDER = '([^']+)'/);
    assert.ok(slug, `PLATFORM_PROVIDER not found in ${HOME}`);
    const literal = new RegExp(
      `provider:\\s*['"\`]${slug[1]}['"\`]|_PROVIDER\\s*=\\s*['"\`]${slug[1]}['"\`]`
    );
    const offenders = tsFiles(libDir)
      .filter((file) => {
        return path.basename(file) !== HOME;
      })
      .filter((file) => {
        return literal.test(stripComments(fs.readFileSync(file, 'utf-8')));
      })
      .map((file) => {
        return path.relative(repoRoot, file);
      });
    assert.deepEqual(offenders, []);
  });
});
