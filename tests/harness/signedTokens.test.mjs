import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stripComments } from './sourceText.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const srcDir = path.join(repoRoot, 'packages/server/src');
const CHOKEPOINT = path.join(srcDir, 'lib/signedTokens.ts');
const serverPackage = path.join(repoRoot, 'packages/server/package.json');

/**
 * Signs with a Google service account's private key, for Google: not a token
 * this server accepts.
 */
const OUTBOUND_SIGNERS = new Set([path.join(srcDir, 'lib/toolAuthGcp.ts')]);

/** Source with comments dropped, so prose naming a symbol is not a hit. */
const code = (file) => {
  return stripComments(fs.readFileSync(file, 'utf-8'));
};

const tsFiles = (dir) => {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return tsFiles(full);
    return /\.ts$/.test(entry.name) ? [full] : [];
  });
};

const offendersOf = (pattern, exempt = new Set()) => {
  return tsFiles(srcDir)
    .filter((file) => {
      return file !== CHOKEPOINT && !exempt.has(file);
    })
    .filter((file) => {
      return pattern.test(code(file));
    })
    .map((file) => {
      return path.relative(repoRoot, file);
    });
};

/**
 * Every JWT the server signs states its kind in `typ`, and every verifier
 * names the kinds it accepts. Both hold only while one module signs and
 * verifies with the server's secret.
 */
describe('signed tokens', () => {
  test('signToken requires a typ and an expiry', () => {
    const source = code(CHOKEPOINT);
    assert.match(
      source,
      /export const signToken = \(args: \{\s*typ: TokenType;/
    );
    assert.match(source, /expiresInSeconds: number;/);
  });

  test('verifyToken requires the kinds it accepts', () => {
    assert.match(
      code(CHOKEPOINT),
      /export const verifyToken = <T extends TokenType>\(args: \{\s*token: string;\s*accept: readonly T\[\];/
    );
  });

  test('no other module signs a token', () => {
    assert.deepEqual(
      offendersOf(/\bsignJwt\b|\bcrypto\.sign\(/, OUTBOUND_SIGNERS),
      []
    );
  });

  test('no other module verifies a token or reads the secret', () => {
    assert.deepEqual(
      offendersOf(
        /\bverifyJwt\b|\bcrypto\.verify\(|\bJWT_SECRET\b|process\.env\.JWT_SECRET/
      ),
      []
    );
  });

  test('every JWT is signed and verified by @ttoss/auth-core, never jsonwebtoken', () => {
    const { dependencies = {}, devDependencies = {} } = JSON.parse(
      fs.readFileSync(serverPackage, 'utf-8')
    );
    assert.equal(dependencies.jsonwebtoken, undefined);
    assert.equal(devDependencies.jsonwebtoken, undefined);
    assert.equal(devDependencies['@types/jsonwebtoken'], undefined);
    assert.deepEqual(offendersOf(/['"]jsonwebtoken['"]/), []);
  });
});
