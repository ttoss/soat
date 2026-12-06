import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stripComments } from './sourceText.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const srcDir = path.join(repoRoot, 'packages/server/src');

const CHOKEPOINT = 'errors/errorBody.ts';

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

/**
 * `NATURALI_ENGINE_OMIT_ERROR_HINTS` holds on every surface only while `errorBody` is the
 * one writer of `hint` and `docs_url`: a body serialised around it would carry
 * them whatever the deployment set.
 */
describe('error hint chokepoint', () => {
  test(`only ${CHOKEPOINT} resolves or writes hint and docs_url`, () => {
    const hits = tsFiles(srcDir)
      .filter((file) => {
        return /\bdocs_url\b|\bresolutionFor\(|\bdocsUrlFor\(/.test(code(file));
      })
      .map((file) => {
        return path.relative(srcDir, file);
      });
    assert.deepEqual(hits, [CHOKEPOINT]);
  });

  /**
   * A deployment renders hints under its own route prefix only while hints
   * name routes as tokens (`errors/hintRoutes.ts`); a literal path would name
   * a route the deployment does not serve.
   */
  test('no hint names a route or the OpenAPI document as a literal path', () => {
    const hints = code(path.join(srcDir, 'errors/resolutions.ts'));
    const literal = hints.split('\n').filter((line) => {
      return line.includes('/api/v1/') || line.includes('openapi.json');
    });
    assert.deepEqual(literal, []);
  });

  /**
   * `omit_meta` holds on every surface only while each writer of an error's
   * `meta` filters it through `servedErrorMeta`.
   */
  test('every writer of error meta filters it through servedErrorMeta', () => {
    const writers = ['errors/errorBody.ts', 'lib/storedError.ts'];
    const missing = writers.filter((file) => {
      return !/\bservedErrorMeta\(/.test(code(path.join(srcDir, file)));
    });
    assert.deepEqual(missing, []);
  });
});
