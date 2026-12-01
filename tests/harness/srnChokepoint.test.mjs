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
 * Pattern surgery the evaluator owns (project reach, list compile): it reads
 * and writes patterns, which `srn.ts` does not build. Never add to this list.
 */
const EVALUATOR_PENDING = ['lib/policyProjectIds.ts', 'lib/srnRowPattern.ts'];

/** The retired `soat:` spelling it reads goes once stored rows are rewritten. */
const MIGRATION_PENDING = ['lib/auditLog.ts'];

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
  /\b\w*(?:[Rr]esource|[Ss]rn|[Pp]attern)\w*\??\.split\(|\/\^srn:|'srn:'\.length/;

describe('SRN chokepoint', () => {
  test('no module assembles a name by hand', () => {
    assert.deepEqual(filesMatching(HAND_BUILT), ['lib/srnRowPattern.ts']);
  });

  test('no module splits a name by hand', () => {
    assert.deepEqual(
      filesMatching(HAND_SPLIT),
      [...MIGRATION_PENDING, ...EVALUATOR_PENDING].sort()
    );
  });

  test('the detectors catch the shapes they name', () => {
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
    ]) {
      assert.match(sample, HAND_SPLIT);
    }
  });
});
