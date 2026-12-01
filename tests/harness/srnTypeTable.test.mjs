import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stripComments } from './sourceText.mjs';

const srcDir = fileURLToPath(
  new URL('../../packages/server/src', import.meta.url)
);

const REGISTRY = 'lib/srnRegistry.ts';

/** Lists that name types without stating a fact of the type. */
const NOT_TYPE_FACTS = {
  'lib/quotaShape.ts': 'the scopes each quota metric counts on',
};

const code = (entry) => {
  return stripComments(fs.readFileSync(path.join(srcDir, entry), 'utf-8'));
};

const registryTypes = new Set(
  [...code(REGISTRY).matchAll(/^ {2}([a-z][a-z0-9_]*): (?:def|flat)\(/gm)].map(
    (match) => {
      return match[1];
    }
  )
);

const isType = (name) => {
  return name === '*' || registryTypes.has(name);
};

/** A table: one top-level statement holding this many type rows. */
const TABLE_ROWS = 4;

/** `key: ['a', 'b']`, one entry of a table listing names. */
const LIST_ROW =
  /^\s+'?([a-z][a-z0-9_:-]*|[a-z-]+:[A-Za-z]+)'?\s*:\s*\[([^\]]*)\]/gm;

/**
 * Rows relating SRN types to lists: a type keying a list, or a list of
 * types under any key (a module, an action).
 */
const typeRows = (statement) => {
  return [...statement.matchAll(LIST_ROW)].filter(([, key, list]) => {
    const items = [...list.matchAll(/'([^']*)'/g)].map((match) => {
      return match[1];
    });
    return items.length > 0 && (isType(key) || items.every(isType));
  });
};

const isTypeTable = (text) => {
  return text.split(/\n(?=\S)/).some((statement) => {
    return typeRows(statement).length >= TABLE_ROWS;
  });
};

/**
 * Each SRN type's facts (placement, tags, share actions, the modules and
 * project group actions checked on it) live on its registry entry; a second
 * table relating types to lists drifts from it.
 */
describe('one SRN type table', () => {
  test('reads the registry', () => {
    assert.ok(registryTypes.size > 50, `${registryTypes.size} types`);
    for (const type of ['project', 'ai_provider', 'memory', 'statement']) {
      assert.ok(registryTypes.has(type), type);
    }
  });

  test('no other module relates SRN types to lists in a table', () => {
    const tables = fs
      .readdirSync(srcDir, { recursive: true })
      .filter((entry) => {
        return (
          entry.endsWith('.ts') &&
          entry !== REGISTRY &&
          !Object.hasOwn(NOT_TYPE_FACTS, entry) &&
          isTypeTable(code(entry))
        );
      })
      .sort();
    assert.deepEqual(tables, []);
  });

  test('the detector catches the shapes it names', () => {
    const typesByModule = [
      'export const CHECKED_ON = {',
      "  agents: ['agent', 'session'],",
      "  'ai-providers': ['ai_provider'],",
      "  collections: ['collection', 'collection_item'],",
      "  triggers: ['trigger', 'trigger_firing'],",
      '};',
    ].join('\n');
    const typesByAction = [
      'export const GROUP_ACTIONS = {',
      "  'project-groups:GetProjectGroup': ['*'],",
      "  'project-groups:CreateApiKey': ['api_key'],",
      "  'project-groups:ListMembers': ['member'],",
      "  'project-groups:GetUsage': ['usage'],",
      '};',
    ].join('\n');
    const modulesByType = [
      'export const MODULES = {',
      "  agent: ['agents'],",
      "  tool: ['tools'],",
      "  memory: ['knowledge', 'memories'],",
      "  secret: ['secrets'],",
      '};',
    ].join('\n');
    for (const table of [typesByModule, typesByAction, modulesByType]) {
      assert.ok(isTypeTable(table), table);
      assert.ok(!isTypeTable(table.split('\n').slice(0, 4).join('\n')));
    }
  });
});
