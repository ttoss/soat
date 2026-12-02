/**
 * Decide whether a change can alter the schema the previous release reads,
 * which is all `previous-release-smoke` in `pr.yml` tests: the previous
 * release runs its own code, so only a schema change can break it.
 *
 * Fails closed: no file list (an API error, a truncated comparison) reads as a
 * schema change. `tests/harness/schemaChanges.test.mjs` pins the paths and
 * fails on schema-changing code outside them.
 *
 * Usage (in CI, with GH_TOKEN set):
 *   node scripts/schemaChanges.mjs
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Where the schema is declared, migrated or synced, and what builds and runs that. */
const SCHEMA_PATHS = [
  /^packages\/postgresdb\//,
  /^packages\/server\/src\/(db|schema|migrate)\.ts$/,
  /^pnpm-lock\.yaml$/,
  /^Dockerfile$/,
  /^tests\/(previous-release-smoke\.sh|docker-compose\.smoke\.yml)$/,
  /^scripts\/(previousRelease|schemaChanges)\.mjs$/,
];

/** GitHub's compare API lists at most this many files. */
const COMPARE_FILE_LIMIT = 300;

export const touchesSchema = ({ files }) => {
  if (!files) return true;
  return files.some((file) => {
    return SCHEMA_PATHS.some((pattern) => {
      return pattern.test(file);
    });
  });
};

/** The files a `pull_request` or `merge_group` event changes; `undefined` when unknown. */
export const changedFiles = ({ event, repo, gh }) => {
  if (event.pull_request) {
    const files = [];
    for (let page = 1; ; page += 1) {
      const batch = gh(
        `repos/${repo}/pulls/${event.pull_request.number}/files?per_page=100&page=${page}`
      );
      files.push(
        ...batch.map((file) => {
          return file.filename;
        })
      );
      if (batch.length < 100) return files;
    }
  }
  if (event.merge_group) {
    const { base_sha: base, head_sha: head } = event.merge_group;
    const { files } = gh(`repos/${repo}/compare/${base}...${head}`);
    if (files.length >= COMPARE_FILE_LIMIT) return undefined;
    return files.map((file) => {
      return file.filename;
    });
  }
  return undefined;
};

const main = () => {
  let files;
  try {
    files = changedFiles({
      event: JSON.parse(
        fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf-8')
      ),
      repo: process.env.GITHUB_REPOSITORY,
      gh: (path) => {
        return JSON.parse(
          execFileSync('gh', ['api', path], { encoding: 'utf-8' })
        );
      },
    });
  } catch (error) {
    process.stdout.write(`could not list changed files: ${error.message}\n`);
  }
  const schema = touchesSchema({ files });
  process.stdout.write(
    `schema=${schema} (${files ? `${files.length} files` : 'no file list'})\n`
  );
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `schema=${schema}\n`);
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
