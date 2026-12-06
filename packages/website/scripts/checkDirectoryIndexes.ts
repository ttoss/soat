import * as path from 'node:path';

import {
  directoryIndexViolations,
  INDEXLESS_PREFIXES,
  prefixesWithoutIndex,
} from './directoryIndexes';

/**
 * Post-build gate: every URL prefix with pages beneath it answers with a page
 * of its own, unless `INDEXLESS_PREFIXES` exempts it. A violation fails the
 * build.
 */
const main = () => {
  const buildDir = path.resolve(__dirname, '../build');
  const missing = prefixesWithoutIndex({ buildDir });
  const violations = directoryIndexViolations({
    missing,
    exempt: INDEXLESS_PREFIXES,
  });

  if (violations.length > 0) {
    console.error(
      `Directory indexes: ${violations.length} problem(s):\n${violations.join('\n')}`
    );
    process.exit(1);
  }

  console.log(
    `Directory indexes: ${missing.length} exempt prefix(es) without a page.`
  );
};

main();
