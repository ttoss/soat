import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stripComments } from './sourceText.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const srcDir = path.join(repoRoot, 'packages/server/src');

/** The grammar and the platform's names built through it. */
const PARSER = ['lib/srn.ts', 'lib/srnNames.ts'];

/**
 * Pattern surgery the evaluator owns (project reach): it reads
 * and writes patterns, which `srn.ts` does not build. Never add to this list.
 */
const EVALUATOR_PENDING = ['lib/policyProjectIds.ts'];

const code = (file) => {
  return stripComments(fs.readFileSync(file, 'utf-8'));
};

const sourceFiles = fs
  .readdirSync(srcDir, { recursive: true })
  .filter((entry) => {
    return entry.endsWith('.ts') && !PARSER.includes(entry);
  });

const filesMatching = (pattern) => {
  return sourceFiles
    .filter((entry) => {
      return pattern.test(code(path.join(srcDir, entry)));
    })
    .sort();
};

/** `srn:${…}`, `srn:project/${…}`, `'srn:' + …`: a name assembled by hand. */
const HAND_BUILT = /srn:(?:[a-z_-]+[/:])?\$\{|['"`]srn:['"`]\s*\+/;

/** A name or pattern split, sliced or matched apart outside the grammar. */
const HAND_SPLIT =
  /\b\w*(?:[Rr]esource|[Ss]rn|[Pp]attern)\w*\??\.(?:split\(|(?:lastIndexOf|indexOf)\(['"`][:/]['"`]\))|\/\^srn:|'srn:'\.length/;

/** A `price` or `price_book` step, which only the names module places. */
const PRICE_STEP = /\btype:\s*['"`]price(?:_book)?['"`]/;

/** A `*` id: no name holds one; a create or "every resource" names the collection. */
const STAR_ID =
  /\b(?:resourceId|id)\s*(?::|\?\?)\s*['"`]\*['"`]|\?\?\s*['"`]\*['"`],|_ID\s*=\s*['"`]\*['"`]/;

/** A `*` type: a builder throws on it; the project's own name reaches every resource in it. */
const STAR_TYPE = /\btype:\s*['"`]\*['"`]/;

describe('SRN chokepoint', () => {
  test('no module assembles a name by hand', () => {
    assert.deepEqual(filesMatching(HAND_BUILT), []);
  });

  test('no module splits a name by hand', () => {
    assert.deepEqual(filesMatching(HAND_SPLIT), [...EVALUATOR_PENDING].sort());
  });

  test('only the names module places a price or a price book', () => {
    assert.deepEqual(filesMatching(PRICE_STEP), []);
  });

  test('no module names a resource by a `*` id', () => {
    assert.deepEqual(filesMatching(STAR_ID), []);
  });

  test('no module builds a name of a `*` type', () => {
    assert.deepEqual(filesMatching(STAR_TYPE), []);
  });

  test('the detectors catch the shapes they name', () => {
    assert.match("projectSrn({ projectId, type: '*' })", STAR_TYPE);
    assert.doesNotMatch("{ resource_type: '*' }", STAR_TYPE);
    assert.doesNotMatch("{ resourceType: '*' }", STAR_TYPE);
    for (const sample of [
      "{ action, resourceType, resourceId: '*' }",
      "resourceId: args.physicalResourceId ?? '*',",
      "projectSrn({ projectId, type, id: '*' })",
      "const NEW_RESOURCE_ID = '*';",
    ]) {
      assert.match(sample, STAR_ID);
    }
    assert.doesNotMatch("resource: ['*']", STAR_ID);
    for (const sample of [
      "topLevelSrn({ type: 'price_book' })",
      "projectSrn({ projectId, type: 'price', id })",
    ]) {
      assert.match(sample, PRICE_STEP);
    }
    assert.doesNotMatch("resourceType: 'price',", PRICE_STEP);
    for (const sample of [
      'const a = `srn:${p}:agent:${id}`;',
      'const b = `srn:project/${p}/agent`;',
      "const c = 'srn:' + p;",
    ]) {
      assert.match(sample, HAND_BUILT);
    }
    for (const sample of [
      "const [, p] = resource.split(':');",
      "args.srnPattern.split(':')",
      'const m = /^srn:([^:]+)/.exec(x);',
      "entry.resource.slice(entry.resource.lastIndexOf(':') + 1)",
    ]) {
      assert.match(sample, HAND_SPLIT);
    }
  });
});
