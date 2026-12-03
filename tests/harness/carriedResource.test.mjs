import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stripComments } from './sourceText.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const srcDir = path.join(repoRoot, 'packages/server/src');

const CHOKEPOINT = 'lib/carriedResource.ts';

/** Source with comments dropped, so prose naming a symbol is not a hit. */
const code = (file) => {
  return stripComments(fs.readFileSync(path.join(srcDir, file), 'utf-8'));
};

const sourceFiles = fs
  .readdirSync(srcDir, { recursive: true })
  .filter((entry) => {
    return entry.endsWith('.ts');
  })
  .map((entry) => {
    return entry.split(path.sep).join('/');
  });

const filesMatching = (pattern) => {
  return sourceFiles
    .filter((entry) => {
      return pattern.test(code(entry));
    })
    .sort();
};

/** The body of `const <name> = ...` up to the next top-level const. */
const bodyOf = (file, name) => {
  const source = code(file);
  const start = source.indexOf(`const ${name} = `);
  assert.notEqual(start, -1, `${file} declares ${name}`);
  const ends = ['\nconst ', '\nexport const ']
    .map((marker) => {
      return source.indexOf(marker, start + 1);
    })
    .filter((index) => {
      return index !== -1;
    });
  return source.slice(start, ends.length ? Math.min(...ends) : undefined);
};

/**
 * Every check of an action a project carries, or a start it makes, judges the
 * name `carriedResource` gives: the resource under its own project, the
 * publisher's for one reached through an accepted share. A site naming it
 * under the carrier's project instead refuses a policy that names a shared
 * resource by its one name.
 */
describe('carried resource names', () => {
  const CHECKERS = [
    { file: 'lib/writerRule.ts', name: 'assertActionsHeld' },
    { file: 'lib/resourceWork.ts', name: 'assertGrantStarts' },
    { file: 'lib/startActions.ts', name: 'startCheck' },
  ];

  for (const { file, name } of CHECKERS) {
    test(`${name} names what it checks through carriedResource`, () => {
      const body = bodyOf(file, name);
      assert.match(body, /\bcarriedResource\(/);
      assert.doesNotMatch(body, /\bprojectSrn\(/);
    });
  }

  test('no module builds a name from a carried action outside the chokepoint', () => {
    const offenders = filesMatching(
      /\bprojectSrn\([^;]*?\b(start|carried|action|step)\.(resourceType|resourceId)\b/
    ).filter((file) => {
      return file !== CHOKEPOINT;
    });

    assert.deepEqual(offenders, []);
  });

  test('a start target is read only where a start is named or checked', () => {
    assert.deepEqual(filesMatching(/\bstartTarget\(/), [
      'lib/startActions.ts',
      // reads only the started type, for its tag context
      'lib/startGate.ts',
      'lib/writerRule.ts',
    ]);
  });
});
