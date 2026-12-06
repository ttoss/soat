import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';

import { durationsFromReports } from '../../packages/server/scripts/updateTestDurations.mjs';
import {
  DURATIONS_FILE,
  partition,
} from '../../packages/server/tests/unit/durationSequencer.mjs';

const SERVER = path.resolve(import.meta.dirname, '../../packages/server');

const testFiles = () => {
  return fs
    .readdirSync(path.join(SERVER, 'tests/unit/tests'), {
      recursive: true,
    })
    .filter((file) => {
      return file.endsWith('.test.ts');
    })
    .map((file) => {
      return `tests/unit/tests/${file.split(path.sep).join('/')}`;
    });
};

const durations = JSON.parse(fs.readFileSync(DURATIONS_FILE, 'utf8'));

describe('partition', () => {
  test('puts every file in exactly one shard', () => {
    const keys = [...testFiles(), 'tests/unit/tests/rest/unrecorded.test.ts'];
    const shards = partition({ keys, durations, shardCount: 6 });
    const assigned = shards.flatMap((shard) => {
      return shard.keys;
    });
    assert.equal(assigned.length, keys.length);
    assert.deepEqual([...assigned].sort(), [...keys].sort());
  });

  test('is the same whatever order the files arrive in', () => {
    const keys = testFiles();
    const first = partition({ keys, durations, shardCount: 4 });
    const second = partition({
      keys: [...keys].reverse(),
      durations,
      shardCount: 4,
    });
    assert.deepEqual(first, second);
  });

  test('keeps the recorded shards within 10% of their mean', () => {
    const shards = partition({ keys: testFiles(), durations, shardCount: 4 });
    const totals = shards.map((shard) => {
      return shard.total;
    });
    const mean =
      totals.reduce((sum, total) => {
        return sum + total;
      }, 0) / totals.length;
    for (const total of totals) {
      assert.ok(Math.abs(total - mean) / mean < 0.1, `${total} vs ${mean}`);
    }
  });

  test('weighs an unrecorded file as the median', () => {
    const shards = partition({
      keys: ['a', 'b', 'c', 'd', 'new'],
      durations: { a: 10, b: 4, c: 1, d: 2 },
      shardCount: 2,
    });
    assert.deepEqual(
      shards.map((shard) => {
        return shard.keys;
      }),
      [['a'], ['b', 'new', 'd', 'c']]
    );
  });
});

describe('testDurations.json', () => {
  test('its keys name the test files of this checkout', () => {
    // A key that names no file weighs nothing, so a whole file of them still
    // balances shards perfectly: only the keys themselves show it.
    const files = new Set(testFiles());
    const keys = Object.keys(durations);
    const found = keys.filter((key) => {
      return files.has(key);
    });
    assert.ok(
      found.length >= keys.length * 0.9,
      `${found.length}/${keys.length}`
    );
  });
});

describe('durationsFromReports', () => {
  test('keys each file by its path from the package, in seconds', () => {
    const name = path.join(SERVER, 'tests/unit/tests/rest/agents.test.ts');
    assert.deepEqual(
      durationsFromReports({
        reports: [
          { testResults: [{ name, startTime: 1000, endTime: 13_340 }] },
        ],
      }),
      { 'tests/unit/tests/rest/agents.test.ts': 12.3 }
    );
  });

  test('keys a report from another machine by its path from the package', () => {
    assert.deepEqual(
      durationsFromReports({
        reports: [
          {
            testResults: [
              {
                name: '/home/runner/work/naturali-engine/naturali-engine/packages/server/tests/unit/tests/rest/agents.test.ts',
                startTime: 0,
                endTime: 2000,
              },
            ],
          },
        ],
      }),
      { 'tests/unit/tests/rest/agents.test.ts': 2 }
    );
  });
});
