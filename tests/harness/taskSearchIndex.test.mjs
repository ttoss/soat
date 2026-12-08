import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

import { stripComments } from './sourceText.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const srcDir = path.join(repoRoot, 'packages/server/src');

const sources = () => {
  return fs
    .readdirSync(srcDir, { recursive: true })
    .filter((entry) => {
      return entry.endsWith('.ts');
    })
    .sort()
    .map((entry) => {
      return {
        entry,
        text: fs.readFileSync(path.join(srcDir, entry), 'utf-8'),
      };
    });
};

const filesMatching = (pattern) => {
  return sources()
    .filter(({ text }) => {
      return pattern.test(stripComments(text));
    })
    .map(({ entry }) => {
      return entry;
    });
};

const INDEXED_COLUMNS = new Set(['title', 'payload']);

/** Values built elsewhere, read there: each names only the columns it sets. */
const OPAQUE_VALUES = new Map([
  ['lib/tasksPause.ts', 'the pause flags `adoptProjectPause` writes'],
]);

/** Every property name a value sets, through spreads and conditionals. */
const propertyNames = (node, into = []) => {
  if (ts.isObjectLiteralExpression(node)) {
    for (const property of node.properties) {
      if (ts.isSpreadAssignment(property)) {
        propertyNames(property.expression, into);
      } else if (property.name) {
        into.push(property.name.getText());
      }
    }
  } else if (ts.isParenthesizedExpression(node)) {
    propertyNames(node.expression, into);
  } else if (ts.isConditionalExpression(node)) {
    propertyNames(node.whenTrue, into);
    propertyNames(node.whenFalse, into);
  } else {
    into.push(`<${node.getText()}>`);
  }
  return into;
};

/** `Task.update(values, …)` calls whose values may set an indexed column. */
const bulkTaskWrites = () => {
  const found = [];
  for (const { entry, text } of sources()) {
    if (!/\bTask\.update\(/.test(text)) continue;
    const file = ts.createSourceFile(entry, text, ts.ScriptTarget.Latest, true);
    const visit = (node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'update' &&
        /(^|\.)Task$/.test(node.expression.expression.getText())
      ) {
        const names = propertyNames(node.arguments[0]);
        const indexed = names.filter((name) => {
          if (INDEXED_COLUMNS.has(name)) return true;
          return name.startsWith('<') && !OPAQUE_VALUES.has(entry);
        });
        if (indexed.length > 0) found.push(`${entry}: ${indexed.join(',')}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  return found;
};

/**
 * A task's search index is written through one chokepoint: the `afterSave`
 * hook `installTaskSearchIndex` adds to the `Task` model. A write that sets a
 * title or payload without an instance save would leave the index behind.
 */
describe('task search index', () => {
  test('only the chokepoint writes a task embedding', () => {
    assert.deepEqual(filesMatching(/\bTaskEmbedding\.(?!findOne\b)\w+\(/), [
      'lib/taskSearchIndex.ts',
    ]);
  });

  test('the database installs the chokepoint on every process', () => {
    assert.deepEqual(filesMatching(/\binstallTaskSearchIndex\(\)/), ['db.ts']);
    const db = stripComments(
      fs.readFileSync(path.join(srcDir, 'db.ts'), 'utf-8')
    );
    assert.match(
      db,
      /export const initializeDatabase = [\s\S]*installTaskSearchIndex\(\);/
    );
  });

  test('no write sets a title or payload around an instance save', () => {
    assert.deepEqual(filesMatching(/\bTask\.(bulkCreate|upsert)\(/), []);
    assert.deepEqual(
      filesMatching(/\b(UPDATE|INSERT INTO)\s+"?tasks"?\b/i),
      []
    );
    assert.deepEqual(bulkTaskWrites(), []);
  });
});
