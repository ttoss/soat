import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stripComments } from './sourceText.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const srcDir = path.join(repoRoot, 'packages/server/src');

const code = (file) => {
  return stripComments(fs.readFileSync(path.join(srcDir, file), 'utf-8'));
};

const sources = fs
  .readdirSync(srcDir, { recursive: true })
  .filter((entry) => {
    return typeof entry === 'string' && entry.endsWith('.ts');
  })
  .map((entry) => {
    return entry.split(path.sep).join('/');
  });

/**
 * Single use and reuse detection of a refresh token are
 * `@ttoss/auth-core` `createRefreshRotation`'s: a store maps its spent mark to
 * `consumedAt` and spends through an atomic `consume`, and no module decides
 * reuse by reading the mark itself.
 */
describe('refresh-token rotation', () => {
  test('no module decides reuse from a spent mark', () => {
    assert.deepEqual(
      sources.filter((file) => {
        return /\bif\s*\([^)]*\.(spentAt|consumedAt)\b/.test(code(file));
      }),
      []
    );
  });

  test('lib/actorTokens.ts rotates through createRefreshRotation', () => {
    assert.match(code('lib/actorTokens.ts'), /\bcreateRefreshRotation\(/);
  });
});
