import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stripComments } from './sourceText.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const srcDir = path.join(repoRoot, 'packages/server/src');

/**
 * Seals a binary (deflated) payload as base64url under a key derived from the
 * JWT secret: `@ttoss/auth-core` `encryptValue` takes UTF-8 text.
 */
const OWN_SEALERS = new Set(['lib/assertionAuthority.ts']);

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
 * Every stored secret is encrypted under SECRETS_ENCRYPTION_KEY by
 * `lib/secrets.ts` through `@ttoss/auth-core`; a second AES-GCM writer is a
 * second ciphertext layout to keep readable.
 */
describe('secrets encryption', () => {
  test('no module runs AES-GCM itself', () => {
    assert.deepEqual(
      sources.filter((file) => {
        return (
          !OWN_SEALERS.has(file) &&
          /\bcreate(Cipheriv|Decipheriv)\(/.test(code(file))
        );
      }),
      []
    );
  });

  test('lib/secrets.ts encrypts through @ttoss/auth-core', () => {
    assert.match(code('lib/secrets.ts'), /from '@ttoss\/auth-core'/);
  });
});
