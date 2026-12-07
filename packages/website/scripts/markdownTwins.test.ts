import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import * as url from 'node:url';

import { HTML_ONLY_PAGES } from './advertiseMarkdownTwins';
import { markdownPageNames } from './generatePageTwins';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const PAGES_DIR = path.resolve(__dirname, '..', 'src', 'pages');

/** The homepage's Markdown representation, which it advertises as `rel="alternate"`. */
const HOME_TWIN = '/agents.md';

const twinOf = (page: string): string => {
  return page === '/' ? HOME_TWIN : `${page}.md`;
};

test('every React page under src/pages is HTML-only, every Markdown page has a twin', () => {
  for (const entry of fs.readdirSync(PAGES_DIR)) {
    const page = `/${path.basename(entry, path.extname(entry))}`;
    if (entry.endsWith('.tsx') && page !== '/index') {
      assert.ok(
        HTML_ONLY_PAGES.includes(page),
        `${page} has no Markdown twin: add it to HTML_ONLY_PAGES or generate a twin for it`
      );
    }
    if (entry.endsWith('.md') || entry.endsWith('.mdx')) {
      assert.ok(!HTML_ONLY_PAGES.includes(page), `${page} has a twin`);
      assert.ok(
        markdownPageNames().includes(page.slice(1)),
        `${page} has no generated Markdown twin (see scripts/generatePageTwins.ts)`
      );
    }
  }
});

test('every built page outside HTML_ONLY_PAGES has its Markdown twin', () => {
  // `turbo run test` depends on `build`, so the output is there in CI.
  const outDir = path.resolve(__dirname, '..', 'build');

  const pagesIn = (current: string): string[] => {
    return fs.readdirSync(current, { withFileTypes: true }).flatMap((entry) => {
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) return pagesIn(absolute);
      if (entry.name !== 'index.html') return [];
      const uri = `/${path.relative(outDir, path.dirname(absolute))}`;
      return [uri === '/.' ? '/' : uri.split(path.sep).join('/')];
    });
  };

  const pages = pagesIn(outDir);
  assert.ok(
    pages.length > 100,
    `only ${pages.length} pages found in ${outDir}`
  );

  const missing = pages.filter((page) => {
    return (
      !HTML_ONLY_PAGES.includes(page) &&
      !fs.existsSync(path.join(outDir, twinOf(page)))
    );
  });
  assert.deepEqual(missing, []);

  for (const page of HTML_ONLY_PAGES) {
    assert.ok(
      pages.includes(page),
      `HTML_ONLY_PAGES names ${page}, which the build does not emit`
    );
  }
});
