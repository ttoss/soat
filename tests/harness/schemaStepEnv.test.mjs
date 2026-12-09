import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const compose = fs.readFileSync(
  `${repoRoot}/tests/docker-compose.smoke.yml`,
  'utf-8'
);

/** What a deployer's one-off schema task is given besides the image's own. */
const SCHEMA_STEP_ENV =
  /^(PATH|NODE_ENV|DATABASE_[A-Z]+|EMBEDDING_DIMENSIONS)$/;

/** The smoke server's command, folded scalar joined into one line. */
const serverCommand = () => {
  const server = compose.slice(compose.indexOf('\n  server:\n'));
  const match = server.match(
    /\n {4}command:\n(?: {6}- .*\n)*? {6}- >-\n((?: {8}.*\n)+)/
  );
  assert.ok(match, 'smoke server has no folded command');
  return match[1].replace(/\s+/g, ' ').trim();
};

describe('smoke schema step environment', () => {
  test('the schema step runs before the server, under env -i', () => {
    const command = serverCommand();
    const step = command.slice(0, command.indexOf(' && '));

    assert.match(step, /^env -i /);
    assert.match(step, / node packages\/server\/dist\/migrate\.mjs run$/);
    assert.match(
      command,
      /&& exec node .*packages\/server\/dist\/server\.mjs$/
    );
  });

  test('the schema step is given only database settings', () => {
    const command = serverCommand();
    const step = command.slice(0, command.indexOf(' && '));
    const names = [...step.matchAll(/ ([A-Z][A-Z0-9_]*)=/g)].map((m) => {
      return m[1];
    });

    assert.ok(names.includes('DATABASE_HOST'));
    for (const name of names) assert.match(name, SCHEMA_STEP_ENV, name);
  });
});
