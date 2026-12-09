import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stripComments } from './sourceText.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const restDir = path.join(repoRoot, 'packages/server/src/rest/v1');
const CHOKEPOINT = 'servedActor.ts';
const ROUTE = /\b\w+\.(get|post|put|patch|delete)\(\s*'([^']+)'/g;

const code = (file) => {
  return stripComments(fs.readFileSync(path.join(restDir, file), 'utf-8'));
};

const restFiles = fs
  .readdirSync(restDir)
  .filter((file) => {
    return file.endsWith('.ts');
  })
  .sort();

/**
 * Every module whose items belong to an actor: which routes are its, and the
 * call that confines each kind of route to the actor the request serves.
 */
const MODULES = [
  {
    owns: (route) => {
      return / \/sessions(\/|$)/.test(route);
    },
    create: 'POST /sessions',
    list: ['GET /sessions'],
    item: /\bcheckSessionAccess\(/,
  },
  {
    owns: (route) => {
      return / \/conversations(\/|$)/.test(route);
    },
    create: 'POST /conversations',
    list: ['GET /conversations'],
    item: /\brequireConversationAccess\(/,
  },
  {
    owns: (route) => {
      return / \/memories(\/|$)|^GET \/memory-stores\/:memory_store_id\/(export|assertions)$/.test(
        route
      );
    },
    create: 'POST /memories',
    list: [
      'GET /memories',
      'GET /memory-stores/:memory_store_id/export',
      'GET /memory-stores/:memory_store_id/assertions',
    ],
    item: /\bresolveEntryForAction\(/,
  },
  {
    owns: (route) => {
      return / \/playbook-cases(\/|$)|^POST \/playbooks\/:playbook_id\/cases$/.test(
        route
      );
    },
    create: 'POST /playbooks/:playbook_id/cases',
    list: ['GET /playbook-cases'],
    item: /\bplaybookCaseAccess\.authorize(Read|Write)\(/,
  },
  {
    owns: (route) => {
      return route === 'POST /knowledge/search';
    },
    create: null,
    list: ['POST /knowledge/search'],
    item: null,
  },
];

const LIST_ACTOR =
  /\b(servedListActor|caseListActor|memoryListActor|knowledgeOwner)\(/;

/** Every route handler of an actor-owned module, with its source. */
const ownedRoutes = () => {
  const routes = [];
  for (const file of restFiles) {
    const source = code(file);
    const matches = [...source.matchAll(ROUTE)];
    for (const [index, match] of matches.entries()) {
      const route = `${match[1].toUpperCase()} ${match[2]}`;
      const module = MODULES.find((entry) => {
        return entry.owns(route);
      });
      if (!module) continue;
      routes.push({
        file,
        route,
        module,
        handler: source.slice(match.index, matches[index + 1]?.index),
      });
    }
  }
  return routes;
};

const confinementOf = ({ route, module }) => {
  if (route === module.create) return /\bservedCreateActor\(/;
  if (module.list.includes(route)) return LIST_ACTOR;
  return module.item;
};

/** The body of `export const <name> =` up to its closing `};`. */
const definition = (file, name) => {
  const source = code(file);
  const start = source.search(new RegExp(`(export )?const ${name} = `));
  assert.notEqual(start, -1, `${name} is not defined in ${file}`);
  return source.slice(start, source.indexOf('\n};', start));
};

/**
 * A request serving an actor reaches that actor's sessions, conversations,
 * memories and playbook cases only. Every route of those modules confines
 * through one call per kind, and each call reads the served actor only
 * through `servedActor.ts`, so no route answers the confinement its own way.
 */
describe('served actor confinement', () => {
  test('every actor-owned route confines to the served actor', () => {
    const routes = ownedRoutes();
    for (const module of MODULES) {
      assert.ok(
        routes.some((route) => {
          return route.module === module;
        }),
        `no route found for ${module.list[0]}`
      );
    }
    const unconfined = routes
      .filter((route) => {
        return !confinementOf(route).test(route.handler);
      })
      .map(({ file, route }) => {
        return `${file}: ${route}`;
      });
    assert.deepEqual(unconfined, []);
  });

  test('each item gate refuses an item outside the served actor', () => {
    for (const [file, name] of [
      ['sessions.ts', 'checkSessionAccess'],
      ['conversationHelpers.ts', 'requireConversationAccess'],
      ['memoryEntryAccess.ts', 'resolveEntryForAction'],
      ['playbookAccess.ts', 'pinnedCase'],
    ]) {
      assert.match(
        definition(file, name),
        /\bassertServedActorItem\(/,
        `${name} does not refuse an item outside the served actor`
      );
    }
  });

  test('each listing narrows through servedListActor', () => {
    for (const [file, name] of [
      ['playbookAccess.ts', 'caseListActor'],
      ['memoryPins.ts', 'memoryListActor'],
      ['knowledge.ts', 'knowledgeOwner'],
    ]) {
      assert.match(definition(file, name), /\bservedListActor\(/);
    }
  });

  test('only servedActor.ts reads the served actor', () => {
    const readers = restFiles.filter((file) => {
      return file !== CHOKEPOINT && /authUser\??\.actor\b/.test(code(file));
    });
    assert.deepEqual(readers, []);
  });

  test('no route reads an actor pin itself', () => {
    const readers = restFiles.filter((file) => {
      return (
        !['memoryPins.ts', 'playbookAccess.ts'].includes(file) &&
        /Pins\.read\(\s*ctx,\s*'actor_id'/.test(code(file))
      );
    });
    assert.deepEqual(readers, []);
  });
});
