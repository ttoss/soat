import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import {
  pullNumberFromQueueRef,
  runQueueGate,
  testedTreeArtifact,
} from '../../scripts/queueTestGate.mjs';

const ROOT = new URL('../..', import.meta.url).pathname;
const PR_WORKFLOW = readFileSync(`${ROOT}.github/workflows/pr.yml`, 'utf-8');

const QUEUE_REF = 'refs/heads/gh-readonly-queue/main/pr-42-0697ec230e7d';

const fakes = (overrides = {}) => {
  const api = {
    'repos/o/r/pulls/42': { head: { sha: 'head' } },
    'repos/o/r/actions/workflows/pr.yml/runs?head_sha=head&event=pull_request&status=success&per_page=20':
      { workflow_runs: overrides.runs ?? [{ id: 1 }] },
    [`repos/o/r/actions/runs/1/artifacts?name=${testedTreeArtifact({ tree: 'queue-tree' })}`]:
      { total_count: overrides.artifacts ?? 1 },
    'repos/o/r/actions/runs/1/jobs?filter=latest&per_page=100': {
      jobs: overrides.jobs ?? [{ name: 'Tests', conclusion: 'success' }],
    },
  };
  const gh = (path) => {
    if (!(path in api)) throw new Error(`unexpected gh call: ${path}`);
    return api[path];
  };
  const git = (args) => {
    assert.deepEqual(args, ['rev-parse', 'HEAD^{tree}']);
    return overrides.tree ?? 'queue-tree';
  };
  return { git, gh, repo: 'o/r', queueRef: overrides.queueRef ?? QUEUE_REF };
};

describe('pullNumberFromQueueRef', () => {
  test('reads the PR number from a merge-queue branch', () => {
    assert.equal(pullNumberFromQueueRef({ ref: QUEUE_REF }), 42);
  });

  test('refuses a branch that is not a merge-queue entry', () => {
    assert.throws(() => {
      return pullNumberFromQueueRef({ ref: 'refs/heads/main' });
    });
  });
});

describe('runQueueGate', () => {
  test('reports tested when a green PR run tested this exact tree', () => {
    const result = runQueueGate(fakes());

    assert.equal(result.tested, true, result.reason);
  });

  test('re-tests when no PR run tested this tree', () => {
    // `main` moved since the PR run, or the queue groups several PRs.
    const result = runQueueGate(fakes({ artifacts: 0 }));

    assert.equal(result.tested, false);
  });

  test('re-tests when the PR has no successful run', () => {
    const result = runQueueGate(fakes({ runs: [] }));

    assert.equal(result.tested, false);
  });

  test('re-tests when a job of that run was skipped', () => {
    const result = runQueueGate(
      fakes({ jobs: [{ name: 'Smoke Tests', conclusion: 'skipped' }] })
    );

    assert.equal(result.tested, false);
  });

  test('re-tests instead of failing on an error', () => {
    const result = runQueueGate(fakes({ queueRef: 'refs/heads/main' }));

    assert.equal(result.tested, false);
    assert.match(result.reason, /gate error/);
  });
});

describe('pr.yml wiring', () => {
  const jobBlock = (name) => {
    const match = PR_WORKFLOW.match(
      new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-z-]+:\\n|$)`)
    );
    assert.ok(match, `job ${name} not found`);
    return match[1];
  };

  test('a PR run records the tree it tests under the name the gate reads', () => {
    const block = jobBlock('changes');
    assert.match(
      block,
      /name: tested-tree-\$\{\{ steps\.tree\.outputs\.tree \}\}/
    );
    assert.equal(testedTreeArtifact({ tree: 'abc' }), 'tested-tree-abc');
  });

  test('every heavy job is skipped when the gate proved the tree tested', () => {
    for (const job of [
      'server-tests',
      'server-test-heap',
      'server-coverage',
      'knowledge-eval',
      'smoke-test',
      'previous-release-smoke',
      'tutorials-test',
    ]) {
      assert.match(
        jobBlock(job),
        /needs\.changes\.outputs\.tested != 'true'/,
        job
      );
    }
  });

  test('the cheap jobs always run', () => {
    for (const job of [
      'docs-lint',
      'build-test-and-deploy',
      'release-lockfile',
    ]) {
      assert.doesNotMatch(jobBlock(job), /outputs\.tested/, job);
    }
  });
});
