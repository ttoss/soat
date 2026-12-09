import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const read = (file) => {
  return fs.readFileSync(`${repoRoot}/${file}`, 'utf-8');
};

/** The job's block: from its key to the next top-level job. */
const jobBlock = (workflow, job) => {
  const start = workflow.indexOf(`\n  ${job}:\n`);
  assert.notEqual(start, -1, `${job} job missing`);
  const rest = workflow.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][a-z-]*:\n/);
  return next === -1 ? rest : rest.slice(0, next + 1);
};

describe('schema step gate', () => {
  test('every pull request is held by the schema step', () => {
    const checks = jobBlock(read('.github/workflows/pr.yml'), 'all-checks');
    assert.match(checks, /- schema-step\n/);
    assert.match(checks, /needs\.schema-step\.result/);
  });

  test('the step is given only database settings', () => {
    const names = read('tests/schema-step.env')
      .split('\n')
      .filter((line) => {
        return /^[A-Z]/.test(line);
      })
      .map((line) => {
        return line.split('=')[0];
      });
    for (const name of names) {
      assert.match(name, /^(DATABASE_[A-Z]+|EMBEDDING_DIMENSIONS)$/, name);
    }
  });
});
