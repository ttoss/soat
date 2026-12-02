import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { changedFiles, touchesSchema } from '../../scripts/schemaChanges.mjs';
import { stripComments } from './sourceText.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PR_WORKFLOW = fs.readFileSync(
  path.join(ROOT, '.github/workflows/pr.yml'),
  'utf-8'
);

/** Statements that change the schema the previous release reads. */
const DDL =
  /\b(ALTER|CREATE|DROP)\s+(TABLE|INDEX|TRIGGER|VIEW|EXTENSION|TYPE|FUNCTION)\b|\.sync\(|\bqueryInterface\./;

const sourceFiles = (dir) => {
  return fs
    .readdirSync(path.join(ROOT, dir), { recursive: true })
    .filter((file) => {
      return /\.ts$/.test(file) && !/\.d\.ts$/.test(file);
    })
    .map((file) => {
      return `${dir}/${file.split(path.sep).join('/')}`;
    });
};

describe('touchesSchema', () => {
  test('a model, a migration or the sync entry points can change the schema', () => {
    for (const file of [
      'packages/postgresdb/src/models/Agent.ts',
      'packages/postgresdb/src/migrations/20261201-add-x.ts',
      'packages/server/src/db.ts',
      'packages/server/src/schema.ts',
      'packages/server/src/migrate.ts',
      'pnpm-lock.yaml',
      'Dockerfile',
      'tests/previous-release-smoke.sh',
    ]) {
      assert.equal(touchesSchema({ files: [file] }), true, file);
    }
  });

  test('server code, docs and tests elsewhere cannot', () => {
    assert.equal(
      touchesSchema({
        files: [
          'packages/server/src/lib/agents.ts',
          'packages/website/docs/modules/agents.md',
          'packages/server/tests/unit/tests/rest/agents.test.ts',
        ],
      }),
      false
    );
  });

  test('no file list reads as a schema change', () => {
    assert.equal(touchesSchema({ files: undefined }), true);
  });
});

describe('changedFiles', () => {
  test("reads every page of a PR's files", () => {
    const pages = {
      1: Array.from({ length: 100 }, (_, index) => {
        return { filename: `a${index}` };
      }),
      2: [{ filename: 'packages/postgresdb/src/models/Agent.ts' }],
      3: [],
    };
    const files = changedFiles({
      event: { pull_request: { number: 7 } },
      repo: 'o/r',
      gh: (url) => {
        const page = Number(new URL(url, 'https://x').searchParams.get('page'));
        assert.match(url, /^repos\/o\/r\/pulls\/7\/files\?per_page=100&page=/);
        return pages[page];
      },
    });
    assert.equal(files.length, 101);
  });

  test('compares a merge-queue entry with its base', () => {
    const files = changedFiles({
      event: { merge_group: { base_sha: 'b', head_sha: 'h' } },
      repo: 'o/r',
      gh: (url) => {
        assert.equal(url, 'repos/o/r/compare/b...h');
        return { files: [{ filename: 'x' }] };
      },
    });
    assert.deepEqual(files, ['x']);
  });

  test('a comparison GitHub truncates gives no list', () => {
    const files = changedFiles({
      event: { merge_group: { base_sha: 'b', head_sha: 'h' } },
      repo: 'o/r',
      gh: () => {
        return {
          files: Array.from({ length: 300 }, () => {
            return { filename: 'x' };
          }),
        };
      },
    });
    assert.equal(files, undefined);
  });
});

describe('schema chokepoint', () => {
  test('every statement that changes the schema sits under a schema path', () => {
    const outside = [
      ...sourceFiles('packages/server/src'),
      ...sourceFiles('packages/postgresdb/src'),
    ].filter((file) => {
      const code = stripComments(
        fs.readFileSync(path.join(ROOT, file), 'utf-8')
      );
      return DDL.test(code) && !touchesSchema({ files: [file] });
    });
    assert.deepEqual(outside, []);
  });

  test('pr.yml runs the previous-release smoke only on a schema change', () => {
    const block = PR_WORKFLOW.match(
      /\n {2}previous-release-smoke:\n([\s\S]*?)(?=\n {2}[a-z-]+:\n)/
    )[1];
    assert.match(block, /needs\.changes\.outputs\.schema == 'true'/);
    assert.match(PR_WORKFLOW, /node scripts\/schemaChanges\.mjs/);
  });
});
