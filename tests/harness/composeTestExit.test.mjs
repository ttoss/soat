import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const script = path.join(repoRoot, 'tests/compose-test.sh');

/** Runs the script against a `docker` stub answering `up` and `ps`. */
const run = ({ upCode, container }) => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'compose-test-'));
  fs.writeFileSync(
    path.join(bin, 'docker'),
    `#!/bin/sh\ncase " $* " in *" up "*) exit ${upCode};; *" ps "*) printf '%s' '${container}';; esac\n`,
    { mode: 0o755 }
  );
  return spawnSync('bash', [script, 'stack.yml', 'smoke-test'], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    encoding: 'utf-8',
  }).status;
};

describe('compose-test.sh', () => {
  test('passes when the test service exited 0', () => {
    assert.equal(run({ upCode: 0, container: 'exited 0' }), 0);
  });

  test('fails when a dependency failed and the test service never started', () => {
    assert.equal(run({ upCode: 0, container: 'created 0' }), 1);
  });

  test('fails when the test service has no container', () => {
    assert.equal(run({ upCode: 0, container: '' }), 1);
  });

  test('fails when the test service failed', () => {
    assert.notEqual(run({ upCode: 1, container: 'exited 1' }), 0);
  });

  test('every compose test run goes through it', () => {
    const files = [
      'package.json',
      ...fs
        .readdirSync(path.join(repoRoot, '.github/workflows'))
        .map((file) => {
          return `.github/workflows/${file}`;
        }),
    ];
    const bypasses = files.filter((file) => {
      return fs
        .readFileSync(path.join(repoRoot, file), 'utf-8')
        .includes('--exit-code-from');
    });
    assert.deepEqual(bypasses, []);
  });
});
