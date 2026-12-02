/**
 * Decide whether a merge-queue run needs the heavy test jobs.
 *
 * Each `pull_request` run of `pr.yml` records the tree it tested as an
 * artifact named `tested-tree-<tree>`. A queue entry whose tree equals one a
 * green run of the same PR recorded is the same code: the heavy jobs skip.
 * The tree differs whenever `main` moved since that run or the queue groups
 * several PRs, and then they run. So does any error: the gate can only skip.
 *
 * `tests/harness/queueTestGate.test.mjs` pins these rules.
 *
 * Usage (in CI, on `merge_group`, with GH_TOKEN set):
 *   node scripts/queueTestGate.mjs
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

import { evaluatePrRunJobs } from './releaseTestGate.mjs';

/** The artifact a PR run uploads to record the tree it tested. */
export const testedTreeArtifact = ({ tree }) => {
  return `tested-tree-${tree}`;
};

/** The PR a merge-queue branch (`gh-readonly-queue/<base>/pr-<n>-<sha>`) holds. */
export const pullNumberFromQueueRef = ({ ref }) => {
  const match = ref.match(/gh-readonly-queue\/.+\/pr-(\d+)-[0-9a-f]+$/);
  if (!match) throw new Error(`${ref} is not a merge-queue branch`);
  return Number(match[1]);
};

const decide = ({ git, gh, repo, queueRef }) => {
  const number = pullNumberFromQueueRef({ ref: queueRef });
  const tree = git(['rev-parse', 'HEAD^{tree}']);
  const pull = gh(`repos/${repo}/pulls/${number}`);
  const { workflow_runs: runs } = gh(
    `repos/${repo}/actions/workflows/pr.yml/runs?head_sha=${pull.head.sha}&event=pull_request&status=success&per_page=20`
  );

  for (const run of runs) {
    const { total_count: count } = gh(
      `repos/${repo}/actions/runs/${run.id}/artifacts?name=${testedTreeArtifact({ tree })}`
    );
    if (count === 0) continue;

    const { jobs } = gh(
      `repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`
    );
    const verdict = evaluatePrRunJobs({ jobs });
    if (!verdict.ok) return { tested: false, reason: verdict.reason };

    return {
      tested: true,
      reason: `#${number} tested this exact tree (run ${run.id}): ${verdict.reason}`,
    };
  }

  return {
    tested: false,
    reason: `no green run of #${number} tested tree ${tree}`,
  };
};

/** The gate's verdict. Never throws: an error means "run the tests". */
export const runQueueGate = (args) => {
  try {
    return decide(args);
  } catch (error) {
    return {
      tested: false,
      reason: `gate error, running tests: ${error.message}`,
    };
  }
};

const main = () => {
  const run = (command, commandArgs) => {
    return execFileSync(command, commandArgs, { encoding: 'utf-8' }).trim();
  };

  const result = runQueueGate({
    git: (gitArgs) => {
      return run('git', gitArgs);
    },
    gh: (path) => {
      return JSON.parse(run('gh', ['api', path]));
    },
    repo: process.env.GITHUB_REPOSITORY,
    queueRef: process.env.GITHUB_REF,
  });

  process.stdout.write(`tested=${result.tested}: ${result.reason}\n`);

  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `tested=${result.tested}\n`);
  }

  if (process.env.GITHUB_STEP_SUMMARY) {
    const verdict = result.tested
      ? 'Skipping the heavy test jobs'
      : 'Running the heavy test jobs';
    fs.appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### Queue test gate\n\n${verdict}: ${result.reason}\n`
    );
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
