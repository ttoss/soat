import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const testsDir = path.join(repoRoot, 'tests');
const { load } = createRequire(
  path.join(repoRoot, 'packages/server/package.json')
)('js-yaml');

/**
 * Compose waits `stop_grace_period` (10s by default) for each service that
 * ignores SIGTERM, one dependency wave after another, before it kills it.
 * A test stack is thrown away, so nothing in it is worth that wait.
 */
const MAX_GRACE_MS = 2000;

const UNITS_MS = { ms: 1, s: 1000, m: 60_000 };

/** A Compose duration (`2s`, `500ms`, `1m30s`) in ms; `undefined` if it is not one. */
const durationMs = (value) => {
  const text = String(value);
  const parts = [...text.matchAll(/(\d+(?:\.\d+)?)(ms|s|m)/g)];
  if (
    parts.length === 0 ||
    parts
      .map((part) => {
        return part[0];
      })
      .join('') !== text
  ) {
    return undefined;
  }
  return parts.reduce((total, [, amount, unit]) => {
    return total + Number(amount) * UNITS_MS[unit];
  }, 0);
};

const stackFiles = () => {
  return fs.readdirSync(testsDir).filter((file) => {
    return /^docker-compose\..+\.ya?ml$/.test(file);
  });
};

/** The services of `file` that may outlast `MAX_GRACE_MS` on teardown. */
const slowServices = ({ file }) => {
  const { services } = load(
    fs.readFileSync(path.join(testsDir, file), 'utf-8')
  );
  return Object.entries(services)
    .filter(([, service]) => {
      const grace = durationMs(service.stop_grace_period);
      return grace === undefined || grace > MAX_GRACE_MS;
    })
    .map(([name, service]) => {
      return `${file}: ${name} (stop_grace_period: ${service.stop_grace_period ?? 'unset, 10s'})`;
    });
};

describe('durationMs', () => {
  test('reads the units Compose writes', () => {
    assert.equal(durationMs('2s'), 2000);
    assert.equal(durationMs('500ms'), 500);
    assert.equal(durationMs('1m30s'), 90_000);
  });

  test('refuses what is not a duration', () => {
    assert.equal(durationMs('soon'), undefined);
    assert.equal(durationMs('2 s'), undefined);
  });
});

describe('test stack teardown', () => {
  test('the stacks are found', () => {
    assert.ok(stackFiles().length >= 2, stackFiles().join(', '));
  });

  test(`every service of a test stack stops within ${MAX_GRACE_MS}ms`, () => {
    const slow = stackFiles().flatMap((file) => {
      return slowServices({ file });
    });
    assert.deepEqual(slow, []);
  });
});
