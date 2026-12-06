import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

/**
 * The docs deploy holds no AWS credentials: the `release` job assumes the
 * engine site role through GitHub OIDC, whose trust policy admits only `main`
 * of this repository (naturali-ai/naturali.ai `infra/engine-site.yaml`). The
 * role may write only under `engine/` in the bucket and invalidate the landing
 * distribution, which serves that prefix at https://naturali.ai/engine/.
 */

const ROOT = new URL('../..', import.meta.url).pathname;
const WORKFLOWS_DIR = `${ROOT}.github/workflows`;
const MAIN_WORKFLOW = readFileSync(`${WORKFLOWS_DIR}/main.yml`, 'utf-8');

const DEPLOY_ROLE_ARN = 'arn:aws:iam::286273777423:role/gha-engine-site-deploy';
const SITE_BUCKET = 'naturali-engine-site-286273777423';
const DISTRIBUTION_ID = 'E2YQXAL53TBNE6';

/** The text of one top-level job, from its key to the next job's. */
const jobBlock = (name) => {
  const start = MAIN_WORKFLOW.indexOf(`\n  ${name}:\n`);
  assert.notEqual(start, -1, `main.yml has no \`${name}\` job`);
  const rest = MAIN_WORKFLOW.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z-]+:\n/);
  return next === -1 ? rest : rest.slice(0, next + 1);
};

describe('docs deploy', () => {
  test('no workflow reads a stored AWS credential', () => {
    for (const file of readdirSync(WORKFLOWS_DIR)) {
      const source = readFileSync(`${WORKFLOWS_DIR}/${file}`, 'utf-8');
      assert.doesNotMatch(
        source,
        /AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY|AWS_ACM|aws-access-key-id|aws-secret-access-key/,
        `${file} reads a stored AWS credential; assume a role through OIDC`
      );
    }
  });

  test('the release job assumes the deploy role through OIDC', () => {
    const job = jobBlock('release');
    assert.match(job, /id-token: write/);
    assert.match(
      job,
      new RegExp(
        `role-to-assume: ${DEPLOY_ROLE_ARN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n`
      )
    );
    assert.match(job, /aws-region: us-east-1\n/);
  });

  test('the release job syncs the build under engine/ and invalidates /engine/* only', () => {
    const job = jobBlock('release');
    assert.match(
      job,
      new RegExp(
        `aws s3 sync packages/website/build/ s3://${SITE_BUCKET}/engine/ --delete`
      )
    );
    const invalidations = job.match(/create-invalidation[^\n]*/g) ?? [];
    assert.equal(invalidations.length, 1);
    assert.match(
      invalidations[0],
      new RegExp(`--distribution-id ${DISTRIBUTION_ID}`)
    );
    assert.match(invalidations[0], /--paths '\/engine\/\*'$/);
  });

  test('the website is built for naturali.ai/engine/', () => {
    const site = readFileSync(
      `${ROOT}packages/website/src/data/site.ts`,
      'utf-8'
    );
    assert.match(site, /SITE_ORIGIN = 'https:\/\/naturali\.ai';/);
    assert.match(site, /BASE_URL = '\/engine\/';/);
  });
});
