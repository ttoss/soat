import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stripComments } from './sourceText.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const srcDir = path.join(repoRoot, 'packages/server/src');

const filesMatching = (pattern) => {
  return fs
    .readdirSync(srcDir, { recursive: true })
    .filter((entry) => {
      return (
        entry.endsWith('.ts') &&
        pattern.test(
          stripComments(fs.readFileSync(path.join(srcDir, entry), 'utf-8'))
        )
      );
    })
    .sort();
};

/**
 * A conversation turn stores no copy of its input, only its
 * `conversationWindow`, so reading `inputMessages` off a stored generation
 * misses it: every reader goes through `lib/generationInput.ts`.
 */
describe('generation input chokepoint', () => {
  test('only the input reader reads a stored generation input', () => {
    assert.deepEqual(filesMatching(/\.inputMessages\b/), [
      // Each writes a new record's input from its turn context.
      'lib/agentClientToolReHandoff.ts',
      'lib/agentGeneration.ts',
      // Reads `GenerationTurn.inputMessages`, which the reader filled.
      'lib/evaluationDatasets.ts',
      // Claims the files a new record's input references.
      'lib/fileLifetime.ts',
      'lib/generationContentSuppression.ts',
      'lib/generationInput.ts',
      'lib/generations.ts',
    ]);
  });

  test('only the input reader reads a stored conversation window', () => {
    assert.deepEqual(filesMatching(/\.conversationWindow\b/), [
      'lib/generationInput.ts',
    ]);
  });
});
