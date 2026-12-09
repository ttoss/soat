/**
 * Mutation testing over the policy, matching and file-path lib. Runs on
 * demand, never in CI: `pnpm mutation`. Only `tests/lib` runs: a REST test
 * crosses IAM on every request, so it would cover every mutant here.
 *
 * @type {import('@stryker-mutator/api/core').PartialStrykerOptions}
 */
// @ts-nocheck

export default {
  // pnpm's layout hides plugins from Stryker's own discovery.
  plugins: ['@stryker-mutator/jest-runner'],
  testRunner: 'jest',
  jest: {
    projectType: 'custom',
    configFile: 'tests/unit/jest.config.ts',
    config: {
      testMatch: ['<rootDir>/tests/lib/**/*.test.ts'],
      // The CI shard sequencer refuses a path outside `/packages/server/`.
      testSequencer: '@jest/test-sequencer',
    },
    // `roots` keeps `src/` out of Jest's module map, so it cannot relate them.
    enableFindRelatedTests: false,
  },
  mutate: [
    'src/lib/eventMatching.ts',
    'src/lib/filePathConflict.ts',
    'src/lib/filePaths.ts',
    'src/lib/iamCheck.ts',
    'src/lib/iamEngine.ts',
    'src/lib/ingestionRuleMatching.ts',
    'src/lib/policiesAllow.ts',
    'src/lib/policyCompiler.ts',
    'src/lib/policyDenial.ts',
  ],
  // Tests read sibling packages and the repository root by relative path,
  // which no sandbox copy keeps; Stryker restores the sources when it ends.
  inPlace: true,
  ignorePatterns: ['dist', 'coverage', 'reports', '.turbo'],
  coverageAnalysis: 'perTest',
  concurrency: 4,
  timeoutMS: 60_000,
  reporters: ['clear-text', 'progress', 'html', 'json'],
  incremental: true,
  incrementalFile: 'reports/stryker-incremental.json',
};
