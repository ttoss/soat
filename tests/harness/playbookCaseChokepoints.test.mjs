import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stripComments } from './sourceText.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const libDir = path.join(repoRoot, 'packages/server/src/lib');

/** Source with comments dropped, so prose naming a symbol is not a hit. */
const code = (file) => {
  return stripComments(fs.readFileSync(path.join(libDir, file), 'utf-8'));
};

const filesMatching = (pattern, prefix = '') => {
  return fs
    .readdirSync(libDir)
    .filter((entry) => {
      return (
        entry.startsWith(prefix) &&
        entry.endsWith('.ts') &&
        pattern.test(code(entry))
      );
    })
    .sort();
};

/**
 * A case answers three questions the same way for every reader and writer:
 * which values count as set (each input's schema), which lock orders writes
 * (the case's, before any of its rows), and which revision an entry takes (the
 * case's one counter). `playbookCaseStore.ts` answers each once; a new site doing
 * the work by hand is the one that would answer differently.
 */
describe('playbook case chokepoints', () => {
  test('node states are computed only by caseNodeStates', () => {
    assert.deepEqual(filesMatching(/\bplaybookNodeStates\(/), [
      'playbookCaseStore.ts',
    ]);
  });

  test('a case row is locked only by lockCase', () => {
    assert.deepEqual(filesMatching(/\bLOCK\.UPDATE\b/, 'playbook'), [
      // `lockCase` itself, and the settle's lock on the execution row it
      // takes after the case.
      'playbookCaseStore.ts',
      'playbookExecutionSettle.ts',
    ]);
    assert.doesNotMatch(
      code('playbookExecutionSettle.ts'),
      /PlaybookCase\.\w+\([^)]*LOCK/s
    );
  });

  test("an input's required is read only by playbookRequired.ts", () => {
    // `playbookWire.ts` reads it off the request body to parse it.
    assert.deepEqual(filesMatching(/\.required\b/, 'playbook'), [
      'playbookRequired.ts',
      'playbookWire.ts',
    ]);
  });

  test('an entry is written only by appendEntries', () => {
    assert.deepEqual(filesMatching(/PlaybookEntry\.(create|bulkCreate)\(/), [
      'playbookCaseStore.ts',
    ]);
  });
});

const restDir = path.join(repoRoot, 'packages/server/src/rest/v1');
const ACCESS = 'playbookAccess.ts';
const ROUTE = /\b\w+\.(get|post|put|patch|delete)\(\s*'([^']+)'/g;

/** Every route handler of a case, by method and path, with its source. */
const caseRoutes = () => {
  const routes = [];
  for (const file of fs.readdirSync(restDir).sort()) {
    if (!file.endsWith('.ts')) continue;
    const source = stripComments(
      fs.readFileSync(path.join(restDir, file), 'utf-8')
    );
    const matches = [...source.matchAll(ROUTE)];
    for (const [index, match] of matches.entries()) {
      const routePath = match[2];
      if (
        !routePath.startsWith('/playbook-cases') &&
        routePath !== '/playbooks/:playbook_id/cases'
      ) {
        continue;
      }
      routes.push({
        file,
        route: `${match[1].toUpperCase()} ${routePath}`,
        handler: source.slice(match.index, matches[index + 1]?.index),
      });
    }
  }
  return routes;
};

/** The `playbookAccess.ts` call that confines each kind of case route. */
const confinementOf = (route) => {
  if (route === 'POST /playbooks/:playbook_id/cases')
    return /\bcaseCreateActor\(/;
  if (route === 'GET /playbook-cases') return /\bcaseListActor\(/;
  return /\bplaybookCaseAccess\.authorize(Read|Write)\(/;
};

/**
 * The actor a request serves, and the `?actor_id` pin, confine a case route
 * only through `playbookAccess.ts`: a route reading either itself would
 * answer the confinement its own way.
 */
describe('playbook case actor confinement', () => {
  test('every case route confines through playbookAccess.ts', () => {
    const routes = caseRoutes();
    assert.ok(routes.length > 0);
    const unconfined = routes
      .filter(({ route, handler }) => {
        return !confinementOf(route).test(handler);
      })
      .map(({ file, route }) => {
        return `${file}: ${route}`;
      });
    assert.deepEqual(unconfined, []);
  });

  test('no case route reads the served actor or the actor pin itself', () => {
    const readers = caseRoutes()
      .filter(({ file, handler }) => {
        return (
          file !== ACCESS &&
          /authUser\??\.actor\b|\bactor_id\b|playbookCasePins/.test(
            handler.replace(/body\.actor_id/g, '')
          )
        );
      })
      .map(({ file, route }) => {
        return `${file}: ${route}`;
      });
    assert.deepEqual(readers, []);
  });
});
