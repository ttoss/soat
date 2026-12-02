// Jest's default `--shard` splits files by path hash, so one shard can draw
// several of the slowest files. This one balances shards by the recorded
// duration of each file (`testDurations.json`).
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

import Sequencer from '@jest/test-sequencer';

const SERVER = path.resolve(
  path.dirname(url.fileURLToPath(import.meta.url)),
  '../..'
);

export const DURATIONS_FILE = path.join(
  SERVER,
  'tests/unit/testDurations.json'
);

const PACKAGE_SEGMENT = '/packages/server/';

/**
 * The key a file has in `testDurations.json`: its path from the package, the
 * same on every machine, since the reports it is refreshed from are CI's.
 */
export const durationKey = ({ testPath }) => {
  const normalized = testPath.split(path.sep).join('/');
  const at = normalized.lastIndexOf(PACKAGE_SEGMENT);
  if (at === -1) {
    throw new Error(`${testPath} is not under packages/server`);
  }
  return normalized.slice(at + PACKAGE_SEGMENT.length);
};

const median = ({ values }) => {
  if (values.length === 0) return 1;
  const sorted = [...values].sort((a, b) => {
    return a - b;
  });
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
};

/**
 * Orders keys slowest first, path breaking ties, so every shard of one run
 * computes the same order. A file with no recorded duration weighs the median.
 */
const byDuration = ({ keys, durations }) => {
  const fallback = median({ values: Object.values(durations) });
  const weight = (key) => {
    return durations[key] ?? fallback;
  };
  return [...keys].sort((a, b) => {
    return weight(b) - weight(a) || (a < b ? -1 : a > b ? 1 : 0);
  });
};

/**
 * Splits `keys` into `shardCount` groups of near-equal total duration: each
 * file, slowest first, goes to the group with the least total so far.
 */
export const partition = ({ keys, durations, shardCount }) => {
  const fallback = median({ values: Object.values(durations) });
  const shards = Array.from({ length: shardCount }, () => {
    return { keys: [], total: 0 };
  });
  for (const key of byDuration({ keys, durations })) {
    const lightest = shards.reduce((min, shard) => {
      return shard.total < min.total ? shard : min;
    });
    lightest.keys.push(key);
    lightest.total += durations[key] ?? fallback;
  }
  return shards;
};

const readDurations = () => {
  return JSON.parse(fs.readFileSync(DURATIONS_FILE, 'utf8'));
};

export default class DurationSequencer extends Sequencer {
  shard(tests, { shardIndex, shardCount }) {
    const byKey = new Map(
      tests.map((test) => {
        return [durationKey({ testPath: test.path }), test];
      })
    );
    const shards = partition({
      keys: [...byKey.keys()],
      durations: readDurations(),
      shardCount,
    });
    return shards[shardIndex - 1].keys.map((key) => {
      return byKey.get(key);
    });
  }

  // Slowest first, so no worker starts a long file after the others drain.
  sort(tests) {
    const byKey = new Map(
      tests.map((test) => {
        return [durationKey({ testPath: test.path }), test];
      })
    );
    return byDuration({
      keys: [...byKey.keys()],
      durations: readDurations(),
    }).map((key) => {
      return byKey.get(key);
    });
  }
}
