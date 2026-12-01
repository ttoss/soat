// Rewrites `tests/unit/testDurations.json`, which `durationSequencer.mjs`
// balances the CI shards by, from Jest `--json` reports of a full run:
//   gh run download <run_id> -p 'coverage-shard-*' -D <dir>
//   node scripts/updateTestDurations.mjs <dir>/*/test-report.json
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  durationKey,
  DURATIONS_FILE,
} from '../tests/unit/durationSequencer.mjs';

export const durationsFromReports = ({ reports }) => {
  const durations = {};
  for (const report of reports) {
    for (const result of report.testResults) {
      const seconds = (result.endTime - result.startTime) / 1000;
      durations[durationKey({ testPath: result.name })] =
        Math.round(seconds * 10) / 10;
    }
  }
  return Object.fromEntries(
    Object.entries(durations).sort(([a], [b]) => {
      return a < b ? -1 : 1;
    })
  );
};

const main = () => {
  const files = process.argv.slice(2);
  if (files.length === 0) {
    console.error('usage: updateTestDurations.mjs <test-report.json>...');
    process.exit(1);
  }
  const durations = durationsFromReports({
    reports: files.map((file) => {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    }),
  });
  fs.writeFileSync(DURATIONS_FILE, `${JSON.stringify(durations, null, 2)}\n`);
  console.log(`${Object.keys(durations).length} files -> ${DURATIONS_FILE}`);
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
