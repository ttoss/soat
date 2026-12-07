import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';

import { loadModules, loadOperations } from './openapiReferenceHelpers';
import { SECTION_LANDINGS, sectionRedirects } from './sectionRedirects';

const DOCS_DIR = path.resolve(__dirname, '../docs');

test('every section landing opens on a doc that exists', () => {
  for (const { to } of SECTION_LANDINGS) {
    const doc = path.join(DOCS_DIR, `${to.replace(/^\/docs\//, '')}.md`);
    assert.ok(fs.existsSync(doc), `${to}: no ${doc}`);
  }
});

test('every reference spec answers at its section root', () => {
  const froms = new Set(
    sectionRedirects().map(({ from }) => {
      return from;
    })
  );
  const sections = loadModules().filter(({ spec }) => {
    return loadOperations(spec).length > 0;
  });
  assert.ok(sections.length > 0);
  for (const { file } of sections) {
    assert.ok(froms.has(`/docs/api/${file}`), `/docs/api/${file}`);
  }
});

test('the memory-entry routes and their roots land on the memories pages', () => {
  const redirects = sectionRedirects();
  for (const spec of ['memoryEntries', 'memory-entries']) {
    const root = redirects.find(({ from }) => {
      return from === `/docs/api/${spec}`;
    });
    assert.match(root?.to ?? '', /^\/docs\/api\/memories\/[a-z0-9-]+$/);
    assert.ok(
      redirects.some(({ from, to }) => {
        return (
          from === `/docs/api/${spec}/get-memory-entry` &&
          to === '/docs/api/memories/get-memory'
        );
      })
    );
  }
});

test('no route is redirected twice', () => {
  const froms = sectionRedirects().map(({ from }) => {
    return from;
  });
  assert.equal(new Set(froms).size, froms.length);
});
