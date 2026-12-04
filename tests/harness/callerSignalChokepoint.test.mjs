import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stripComments } from './sourceText.mjs';

const srcDir = fileURLToPath(
  new URL('../../packages/server/src/', import.meta.url)
);

const sources = () => {
  return fs
    .readdirSync(srcDir, { recursive: true })
    .filter((file) => {
      return file.endsWith('.ts') && !file.endsWith('.test.ts');
    })
    .map((file) => {
      const relative = file.split(path.sep).join('/');
      return {
        file: relative,
        text: stripComments(fs.readFileSync(path.join(srcDir, file), 'utf8')),
      };
    });
};

const IMPORT =
  /import\s*\{([^}]*)\}\s*from\s*'(?:\.\/|\.\.\/lib\/|src\/lib\/)callerSignal'/;

const importedNames = (text) => {
  const match = IMPORT.exec(text);
  if (!match) return [];
  return match[1]
    .split(',')
    .map((name) => {
      return name.trim();
    })
    .filter(Boolean);
};

/** Who may use each export of `lib/callerSignal.ts`. */
const ALLOWED = {
  // The in-process dispatcher opens the scope; nothing else does.
  runWithCallerSignal: ['lib/inProcessApi.ts'],
  // The long-work boundaries read it.
  callerSignal: [
    'lib/embedding.ts',
    'lib/generationSegment.ts',
    'lib/knowledge.ts',
    'lib/knowledgeEmbedding.ts',
  ],
  withCallerSignal: ['lib/modelInputBoundary.ts', 'lib/modelRouteExecutor.ts'],
  // Work meant to outlive its caller leaves the scope here.
  outliveCaller: [
    'lib/acceptedTurn.ts',
    'lib/agentGeneration.ts',
    'lib/agentToolApprovalContinuation.ts',
    'lib/decisions.ts',
    'lib/documentIngestion.ts',
    'lib/evaluationWorker.ts',
    'lib/eventBus.ts',
    'lib/generationEvents.ts',
    'lib/orchestrationWorker.ts',
    'lib/playbookExecutions.ts',
  ],
};

test("no route reads or threads the caller's signal", () => {
  const offenders = sources()
    .filter(({ file, text }) => {
      return (
        file.startsWith('rest/') &&
        (importedNames(text).length > 0 ||
          /\b(?:requestSignal|attachSignal)\b/.test(text) ||
          /\babortSignal\s*:/.test(text))
      );
    })
    .map(({ file }) => {
      return file;
    });
  assert.deepEqual(offenders, []);
});

test("each use of the caller's signal is at its chokepoint", () => {
  const found = {};
  for (const { file, text } of sources()) {
    for (const name of importedNames(text)) {
      (found[name] ??= []).push(file);
    }
  }
  for (const name of Object.keys(found)) {
    found[name].sort();
  }
  assert.deepEqual(found, ALLOWED);
});

test("the scope's store is touched only by its own module", () => {
  const offenders = sources()
    .filter(({ file, text }) => {
      return file !== 'lib/callerSignal.ts' && /\bcallerStore\b/.test(text);
    })
    .map(({ file }) => {
      return file;
    });
  assert.deepEqual(offenders, []);
});
