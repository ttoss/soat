import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stripComments } from './sourceText.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const srcDir = path.join(repoRoot, 'packages/server/src');

/** Source with comments dropped, so prose naming a symbol is not a hit. */
const code = (file) => {
  return stripComments(fs.readFileSync(file, 'utf-8'));
};

const sourceFiles = fs
  .readdirSync(srcDir, { recursive: true })
  .filter((entry) => {
    return entry.endsWith('.ts');
  });

const filesMatching = (pattern) => {
  return sourceFiles
    .filter((entry) => {
      return pattern.test(code(path.join(srcDir, entry)));
    })
    .sort();
};

/**
 * A stored JSON Schema (a payload, input, output or parameters schema an
 * author wrote) is checked only by `lib/jsonSchemaValidator.ts`: a second
 * validator answers the same question with fewer keywords, and refuses or
 * passes values the author's schema says otherwise about.
 */
describe('json schema validator chokepoint', () => {
  test('only the validator and the spec compiler instantiate ajv', () => {
    assert.deepEqual(
      filesMatching(/import\s*\{[^}]*\bAjv\b[^}]*\}\s*from\s*'ajv'/),
      [
        'lib/jsonSchemaValidator.ts',
        // Compiles the server's own OpenAPI spec, not an author's stored schema.
        'lib/openapiJsonSchema.ts',
      ]
    );
  });

  test('no module derives a value’s JSON Schema type name by hand', () => {
    assert.deepEqual(
      filesMatching(/Array\.isArray\([^)]*\)\s*\?\s*'array'\s*:\s*typeof\b/),
      []
    );
  });
});
