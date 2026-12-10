/**
 * A secret value a test asserts never reaches a response. The `*` is outside
 * the base62 alphabet of ids and the characters of timestamps, so no generated
 * value in a body contains it (`tests/harness/secretLeakAssertions.test.mjs`).
 */
export const secretSentinel = (args: { label: string }): string => {
  return `${args.label}*secret*`;
};
