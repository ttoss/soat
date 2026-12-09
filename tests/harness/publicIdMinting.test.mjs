import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stripComments } from './sourceText.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const packagesDir = path.join(repoRoot, 'packages');

const sourcesOf = (srcDir) => {
  return fs
    .readdirSync(srcDir, { recursive: true })
    .filter((entry) => {
      return typeof entry === 'string' && /\.(ts|tsx|mts)$/.test(entry);
    })
    .map((entry) => {
      return path.join(srcDir, entry);
    });
};

const packageSources = () => {
  return fs.readdirSync(packagesDir).flatMap((pkg) => {
    const srcDir = path.join(packagesDir, pkg, 'src');
    return fs.existsSync(srcDir) ? sourcesOf(srcDir) : [];
  });
};

/**
 * Public ids are minted by `@ttoss/ids` through `generatePublicId`, the one
 * place that pins their alphabet and length; a second generator drifts from it.
 */
describe('public id minting', () => {
  test('generatePublicId mints through createPublicId from @ttoss/ids', () => {
    const source = stripComments(
      fs.readFileSync(
        path.join(packagesDir, 'postgresdb/src/utils/publicId.ts'),
        'utf-8'
      )
    );

    assert.match(
      source,
      /import\s*\{[^}]*\bcreatePublicId\b[^}]*\}\s*from\s*'@ttoss\/ids'/
    );
    assert.match(source, /\bcreatePublicId\(/);
  });

  test('no package source imports nanoid', () => {
    const importers = packageSources()
      .filter((file) => {
        return /from\s*'nanoid'/.test(
          stripComments(fs.readFileSync(file, 'utf-8'))
        );
      })
      .map((file) => {
        return path.relative(repoRoot, file);
      });

    assert.deepEqual(importers, []);
  });
});
