import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import * as url from 'node:url';

/**
 * Every naturali docs set opens with one header: the naturali wordmark linking
 * to the site's home, then "docs" linking to the docs hub, then the set's own
 * links, with X on the right. Both targets are naturali.ai's landing, not this
 * site, so the links are absolute.
 */

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const WEBSITE = path.resolve(__dirname, '../../packages/website');

const read = (file) => {
  return fs.readFileSync(path.join(WEBSITE, file), 'utf-8');
};

const logo = read('src/theme/Navbar/Logo/index.tsx');

test('the wordmark links to the naturali home', () => {
  assert.match(logo, /href=\{`\$\{SITE_ORIGIN\}\/`\}/);
  assert.match(logo, /naturali-wordmark-dark\.svg/);
  assert.match(logo, /naturali-wordmark-light\.svg/);
});

test('"docs" links to the docs hub', () => {
  assert.match(logo, /href=\{`\$\{SITE_ORIGIN\}\/docs\/`\}/);
  assert.match(logo, />\s*docs\s*</);
});

test('the navbar ends with X', () => {
  assert.match(
    read('docusaurus.config.ts'),
    /href: 'https:\/\/x\.com\/naturali_ai',\s*label: 'X',\s*position: 'right'/
  );
});
