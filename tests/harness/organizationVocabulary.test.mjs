import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * The scope above the project has one name, `organization`, in code, specs
 * and docs, a phrase wrapped across lines included. Migrations and their tests
 * name the old shape they rewrite; changelogs keep history.
 */
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

const OLD_NAME = /project[\s*#/-]*groups?\b|projectGroup|project_group/i;

const WRONG_ARTICLE = /\ba[\s*#/]+organizations?\b/i;

const EXEMPT = [
  /CHANGELOG\.md$/,
  /^packages\/postgresdb\/src\/migrations\//,
  /^packages\/postgresdb\/tests\/unit\/tests\/(migration|srnRewrite)/,
  /^tests\/harness\/organizationVocabulary\.test\.mjs$/,
];

const trackedFiles = () => {
  return execFileSync('git', ['ls-files', 'packages', 'tests'], {
    cwd: repoRoot,
    encoding: 'utf8',
  })
    .split('\n')
    .filter((file) => {
      return (
        /\.(ts|tsx|mjs|js|json|ya?ml|md|mdx|sh)$/.test(file) &&
        !EXEMPT.some((pattern) => {
          return pattern.test(file);
        })
      );
    });
};

test('no file names the scope above the project anything but organization', () => {
  const offenders = trackedFiles().filter((file) => {
    const full = path.join(repoRoot, file);
    return fs.existsSync(full) && OLD_NAME.test(fs.readFileSync(full, 'utf8'));
  });
  assert.deepEqual(offenders, []);
});

test('an organization takes "an", a phrase wrapped across lines included', () => {
  const offenders = trackedFiles().filter((file) => {
    const full = path.join(repoRoot, file);
    return (
      fs.existsSync(full) && WRONG_ARTICLE.test(fs.readFileSync(full, 'utf8'))
    );
  });
  assert.deepEqual(offenders, []);
});
