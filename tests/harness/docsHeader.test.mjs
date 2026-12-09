import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import * as url from 'node:url';

/**
 * Every naturali docs set opens with one header and one theme, owned by
 * naturali-ai/naturali.ai (`docs/shared-theme.json`): the wordmark, "docs",
 * the docs set's name opening a menu of every set, the set's links, X last.
 * This website holds byte-identical copies of the shared files and of the
 * manifest; a copy edited here, or copied without its manifest, fails.
 */

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const WEBSITE = path.resolve(__dirname, '../../packages/website');

const read = (file) => {
  return fs.readFileSync(path.join(WEBSITE, file), 'utf-8');
};

const manifest = JSON.parse(read('shared-theme.json'));

test('every shared theme file matches its digest', () => {
  assert.ok(Object.keys(manifest.files).length > 0);
  for (const [file, digest] of Object.entries(manifest.files)) {
    const actual = crypto
      .createHash('sha256')
      .update(fs.readFileSync(path.join(WEBSITE, file)))
      .digest('hex');
    assert.equal(actual, digest, `${file} differs from shared-theme.json`);
  }
});

test('the site names a docs set of the menu at its own path', () => {
  const config = read('docusaurus.config.ts');
  const product = config.match(/product: '([^']+)',/)?.[1];
  const entry = [
    ...read('src/theme/Navbar/Logo/products.ts').matchAll(
      /\{ name: '([^']+)', path: '([^']+)' \}/g
    ),
  ].find((match) => {
    return match[1] === product;
  });
  assert.ok(entry, `product '${product}' is not in products.ts`);
  assert.match(read('src/data/site.ts'), /BASE_URL = '\/engine\/'/);
  assert.equal(entry[2], '/engine/docs/');
});

test('the wordmark paths are static files', () => {
  const config = read('docusaurus.config.ts');
  for (const match of config.matchAll(/(?:light|dark): '(\/img\/[^']+)'/g)) {
    assert.ok(fs.existsSync(path.join(WEBSITE, 'static', match[1])), match[1]);
  }
});

test('the navbar ends with X', () => {
  assert.match(
    read('docusaurus.config.ts'),
    /href: 'https:\/\/x\.com\/naturali_ai',\s*label: 'X',\s*position: 'right',\s*\},\s*\],/
  );
});
