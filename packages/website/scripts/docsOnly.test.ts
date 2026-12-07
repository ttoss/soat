import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';

/**
 * naturali.ai/engine is the landing's page (naturali-ai/naturali.ai
 * `landing/app/engine`); this site serves the docs and the agent files under
 * it. A home page here would be built and never served.
 */
const PAGES_DIR = path.resolve(__dirname, '../src/pages');
const COMPONENTS_DIR = path.resolve(__dirname, '../src/components');

test('the site has no home page of its own', () => {
  const homes = fs.readdirSync(PAGES_DIR).filter((file) => {
    return /^index\.(tsx?|jsx?|mdx?)$/.test(file);
  });

  assert.deepEqual(homes, []);
});

test('no homepage components remain', () => {
  const leftovers = fs.existsSync(COMPONENTS_DIR)
    ? fs.readdirSync(COMPONENTS_DIR).filter((entry) => {
        return entry.startsWith('Homepage');
      })
    : [];

  assert.deepEqual(leftovers, []);
});
