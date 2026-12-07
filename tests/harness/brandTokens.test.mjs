import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, test } from 'node:test';
import * as url from 'node:url';

import { readRules } from './cssRules.mjs';

/**
 * The naturali tokens live in naturali-ai/naturali.ai; this repository holds
 * one copy, `naturali-tokens.css`, which the website imports. The
 * `naturali-design` skill's colour table names the same values for a reader,
 * so the two are held equal: a token copied in fresh without the table, or a
 * table edited without the tokens, fails here.
 */

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));

const ROOT = path.resolve(__dirname, '../..');

const TOKENS = path.join(ROOT, 'packages/website/src/css/naturali-tokens.css');

const SKILL_README = path.join(
  ROOT,
  '.claude/skills/naturali-design/readme.md'
);

const CUSTOM_CSS = path.join(ROOT, 'packages/website/src/css/custom.css');

/** `--naturali-*` colour tokens declared on `:root`. */
const tokenColors = () => {
  return Object.fromEntries(
    readRules(TOKENS)
      .filter((rule) => {
        return rule.selectors.includes(':root');
      })
      .flatMap((rule) => {
        return Object.entries(rule.declarations);
      })
      .filter(([name, value]) => {
        return name.startsWith('--naturali-') && /^#[0-9a-f]{6}$/i.test(value);
      })
      .map(([name, value]) => {
        return [name, value.toLowerCase()];
      })
  );
};

/** Rows of the readme's colour table: `| \`--naturali-x\` | \`#hex\` | role |`. */
const tableColors = () => {
  const rows = fs
    .readFileSync(SKILL_README, 'utf-8')
    .matchAll(/^\|\s*`(--naturali-[\w-]+)`\s*\|\s*`(#[0-9a-f]{6})`\s*\|/gim);
  return Object.fromEntries(
    [...rows].map((match) => {
      return [match[1], match[2].toLowerCase()];
    })
  );
};

describe('brand tokens', () => {
  test('the skill colour table names the tokens at their values', () => {
    const tokens = tokenColors();
    const table = tableColors();
    const missing = Object.keys(tokens).filter((name) => {
      return !(name in table) && !name.includes('-on-light');
    });
    assert.deepEqual(missing, [], 'tokens the readme table does not list');
    const mismatched = Object.entries(table)
      .filter(([name, value]) => {
        return tokens[name] !== value;
      })
      .map(([name, value]) => {
        return `${name}: readme ${value}, tokens ${tokens[name]}`;
      });

    assert.deepEqual(mismatched, []);
  });

  test('the website theme imports the tokens', () => {
    assert.match(
      fs.readFileSync(CUSTOM_CSS, 'utf-8'),
      /^@import '\.\/naturali-tokens\.css';$/m
    );
  });
});
