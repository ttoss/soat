import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stripComments } from './sourceText.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const srcDir = path.join(repoRoot, 'packages/server/src');

const CHOKEPOINT = 'errors/notFound.ts';

const code = (file) => {
  return stripComments(fs.readFileSync(file, 'utf-8'));
};

const tsFiles = (dir) => {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return tsFiles(full);
    return entry.name.endsWith('.ts') ? [full] : [];
  });
};

/** The codes the registry answers `404`, read from `errors/codes.ts`. */
const notFoundCodes = () => {
  const registry = code(path.join(srcDir, 'errors/codes.ts'));
  return [
    ...registry.matchAll(/^\s{2}([A-Z_]+): \{\s*httpStatus: 404\b/gm),
  ].map((match) => {
    return match[1];
  });
};

/**
 * A `404` tells an absent id from one the caller may not see only when two
 * sites word it differently, so every one is built by `notFound`.
 */
describe('not-found chokepoint', () => {
  test('the registry declares 404 codes', () => {
    assert.ok(notFoundCodes().includes('RESOURCE_NOT_FOUND'));
  });

  test(`only ${CHOKEPOINT} constructs a 404 DomainError`, () => {
    const literal = new RegExp(
      `new DomainError\\(\\s*'(?:${notFoundCodes().join('|')})'`
    );
    const hits = tsFiles(srcDir)
      .filter((file) => {
        return path.relative(srcDir, file) !== CHOKEPOINT;
      })
      .filter((file) => {
        return literal.test(code(file));
      })
      .map((file) => {
        return path.relative(srcDir, file);
      });
    assert.deepEqual(hits, []);
  });
});
