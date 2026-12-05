import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * `compilePolicy` keys its clause with Sequelize operator symbols, which
 * `Object.keys` does not report, so a guard of the shape
 * `Object.keys(policyWhere).length > 0` drops a correct access filter. A
 * static check, because a missing restriction typechecks and passes the
 * compiler's own tests. `hasPolicyConstraints` (`@ttoss/iam-postgresdb`)
 * counts symbol keys and is the supported reader.
 */

const SRC = join(__dirname, '../../../../src');

const collectTsFiles = (dir: string): string[] => {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return collectTsFiles(full);
    return entry.name.endsWith('.ts') ? [full] : [];
  });
};

test('no source file measures a compiled policy clause with Object.keys', () => {
  const offenders: string[] = [];

  for (const file of collectTsFiles(SRC)) {
    const lines = readFileSync(file, 'utf8').split('\n');
    for (const [index, line] of lines.entries()) {
      if (/Object\.(keys|entries)\([^)]*policyWhere/i.test(line)) {
        offenders.push(`${file.slice(SRC.length + 1)}:${index + 1}`);
      }
    }
  }

  expect(offenders).toEqual([]);
});
