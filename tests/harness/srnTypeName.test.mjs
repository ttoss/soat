import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stripComments } from './sourceText.mjs';

const srcDir = fileURLToPath(
  new URL('../../packages/server/src', import.meta.url)
);

/** The grammar's one home: `isSrnTypeName`. */
const GRAMMAR = 'lib/srn.ts';

/** Patterns spelled like a type name that name something else. */
const NOT_TYPE_NAMES = {
  'lib/policyDenial.ts': 'denial meta keys',
  'lib/ingestionRuleValidation.ts': 'MIME content types',
};

/** A regex constant named for a type: `RESOURCE_TYPE_PATTERN = /^…/`. */
const TYPE_NAMED = /\bconst\s+\w*TYPE\w*\s*=\s*\//;

/** A whole-name regex in the type grammar, either casing. */
const TYPE_GRAMMAR = /\/\^(?:\(\?:[^/]*\)\?)?\[a-z\]\[(?:A-Z)?a-z0-9_\]\*\$\//;

const code = (entry) => {
  return stripComments(fs.readFileSync(path.join(srcDir, entry), 'utf-8'));
};

const isLocalTypeNameRegex = (text) => {
  return TYPE_NAMED.test(text) || TYPE_GRAMMAR.test(text);
};

/**
 * Every registration validates a type name through `isSrnTypeName`; a local
 * pattern drifts from the grammar and lets a misspelled type in.
 */
describe('one SRN type-name check', () => {
  test('no module spells the type-name grammar itself', () => {
    const offenders = fs
      .readdirSync(srcDir, { recursive: true })
      .filter((entry) => {
        return (
          entry.endsWith('.ts') &&
          entry !== GRAMMAR &&
          !Object.hasOwn(NOT_TYPE_NAMES, entry) &&
          isLocalTypeNameRegex(code(entry))
        );
      })
      .sort();
    assert.deepEqual(offenders, []);
  });

  test('the detector catches the shapes it names', () => {
    for (const sample of [
      'const RESOURCE_TYPE_PATTERN = /^[a-z][A-Za-z0-9_]*$/;',
      'const NAME_PATTERN = /^[a-z][a-z0-9_]*$/;',
      'const KIND = /^(?:[a-z][a-z0-9_]*\\.)?[a-z][a-z0-9_]*$/;',
    ]) {
      assert.ok(isLocalTypeNameRegex(sample), sample);
    }
    assert.ok(
      !isLocalTypeNameRegex('const MODULE_PATTERN = /^[a-z][a-z0-9-]*$/;')
    );
  });
});
