/**
 * Mutation testing over the policy, matching and file-path lib. Runs on
 * demand, never in CI: `pnpm mutation`. Only lib tests run: a REST test
 * crosses IAM on every request, so it would cover every mutant here.
 *
 * @type {import('@stryker-mutator/api/core').PartialStrykerOptions}
 */
export default {
  // pnpm's layout hides plugins from Stryker's own discovery.
  plugins: ['@stryker-mutator/jest-runner'],
  testRunner: 'jest',
  jest: {
    projectType: 'custom',
    configFile: 'tests/unit/jest.config.ts',
    config: {
      // The lib tests covering `mutate`: the whole `tests/lib` outruns the
      // initial run's timeout.
      testMatch: [
        'eventMatching',
        'filePaths',
        'iam',
        'iamRegistrations',
        'ingestionRuleMatching',
        'organizationPolicies',
        'permissionCatalog',
        'policyCompiler',
        'policyCompilerChildren',
        'policyCompilerParentTags',
        'policyCompilerPatternTable',
        'policyGrantCoverage',
        'policyWhereContract',
      ].map((name) => {
        return `<rootDir>/tests/lib/${name}.test.ts`;
      }),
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
  // Babel strips types without checking them; in place, this would edit every file.
  disableTypeChecks: false,
  ignorePatterns: ['dist', 'coverage', 'reports', '.turbo'],
  coverageAnalysis: 'perTest',
  concurrency: 4,
  timeoutMS: 60_000,
  reporters: ['clear-text', 'progress', 'html', 'json'],
  incremental: true,
  incrementalFile: 'reports/stryker-incremental.json',
};
