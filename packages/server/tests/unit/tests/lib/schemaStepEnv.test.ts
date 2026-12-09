/**
 * The schema step (`migrate.mjs`) runs in a task given only the database
 * settings, so nothing it imports may read a serving-only secret at load.
 */
describe('schema step environment', () => {
  test('its modules load without JWT_SECRET', () => {
    const previousSecret = process.env.JWT_SECRET;
    delete process.env.JWT_SECRET;

    try {
      expect(() => {
        jest.isolateModules(() => {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          require('src/db');
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          require('src/schema');
        });
      }).not.toThrow();
    } finally {
      process.env.JWT_SECRET = previousSecret;
    }
  });
});
