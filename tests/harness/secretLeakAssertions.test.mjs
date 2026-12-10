import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const unitDir = path.join(repoRoot, 'packages/server/tests/unit');

const SENTINEL = 'fixtures/secretSentinel.ts';

/**
 * Public ids end in 16 base62 characters and timestamps, counters and UUIDs
 * are runs of the same alphabet, so a literal made only of it can occur inside
 * any serialized body by chance.
 */
const GENERATED_RUN = /^[A-Za-z0-9]+$/;

export const couldOccurInGeneratedText = (value) => {
  return GENERATED_RUN.test(value);
};

/** `JSON.stringify(x)` or a response's `.text`: a whole body, ids and timestamps included. */
const isSerializedBody = (node) => {
  if (ts.isPropertyAccessExpression(node)) return node.name.text === 'text';
  return (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.getText() === 'JSON.stringify'
  );
};

/** `expect(subject).not.<matcher>(arg)` → `{ subject, matcher, arg }`. */
const negativeAssertion = (node) => {
  if (!ts.isCallExpression(node) || node.arguments.length !== 1) return null;
  const callee = node.expression;
  if (!ts.isPropertyAccessExpression(callee)) return null;
  const not = callee.expression;
  if (!ts.isPropertyAccessExpression(not) || not.name.text !== 'not') {
    return null;
  }
  const expectCall = not.expression;
  if (
    !ts.isCallExpression(expectCall) ||
    !ts.isIdentifier(expectCall.expression) ||
    expectCall.expression.text !== 'expect' ||
    expectCall.arguments.length !== 1
  ) {
    return null;
  }
  return {
    subject: expectCall.arguments[0],
    matcher: callee.name.text,
    arg: node.arguments[0],
  };
};

/** The string literals a file binds to `name` with `const` or `let`. */
const boundLiterals = (sourceFile, name) => {
  const values = [];
  const visit = (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === name &&
      node.initializer &&
      ts.isStringLiteralLike(node.initializer)
    ) {
      values.push(node.initializer.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return values;
};

/** The literal text `arg` asserts absent; a regex counts only when it is a bare run. */
const assertedTexts = (sourceFile, matcher, arg) => {
  if (matcher === 'toContain') {
    if (ts.isStringLiteralLike(arg)) return [arg.text];
    if (ts.isIdentifier(arg)) return boundLiterals(sourceFile, arg.text);
    return [];
  }
  if (matcher === 'toMatch' && ts.isRegularExpressionLiteral(arg)) {
    const [, source, flags] = /^\/(.*)\/([a-z]*)$/s.exec(arg.text);
    return flags === '' ? [source] : [];
  }
  return [];
};

/** `file:line [text]` for each negative body assertion a generated value could trip. */
export const chanceMatchedAssertions = (args) => {
  const sourceFile = ts.createSourceFile(
    args.file,
    args.source,
    ts.ScriptTarget.Latest,
    true
  );
  const sites = [];
  const visit = (node) => {
    const assertion = negativeAssertion(node);
    if (assertion && isSerializedBody(assertion.subject)) {
      for (const text of assertedTexts(
        sourceFile,
        assertion.matcher,
        assertion.arg
      )) {
        if (couldOccurInGeneratedText(text)) {
          const line =
            sourceFile.getLineAndCharacterOfPosition(node.getStart()).line + 1;
          sites.push(`${args.file}:${line} [${text}]`);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sites;
};

const testSources = () => {
  return fs
    .readdirSync(unitDir, { recursive: true })
    .map((file) => {
      return file.split(path.sep).join('/');
    })
    .filter((file) => {
      return file.endsWith('.ts');
    })
    .sort();
};

/** The sentinel `secretSentinel` mints for `label`, read off its template. */
const mintedSentinel = (label) => {
  const source = fs.readFileSync(path.join(unitDir, SENTINEL), 'utf-8');
  const template = /return\s+`([^`]*)`;/.exec(source);
  assert.ok(template, `${SENTINEL} returns one template literal`);
  return template[1].replace(/\$\{args\.label\}/g, label);
};

describe('a secret-leak assertion cannot match a generated value', () => {
  test('a generated id can carry a short literal secret', () => {
    const id = 'oauc_8pshha0RTWUoBNf8';
    assert.equal(couldOccurInGeneratedText('shh'), true);
    assert.equal(JSON.stringify({ id }).includes('shh'), true);
  });

  test('the sentinel carries a character no generated value carries', () => {
    const sentinel = mintedSentinel('shh');
    assert.ok(sentinel.includes('shh'));
    assert.equal(couldOccurInGeneratedText(sentinel), false);
  });

  test('the detector flags a bare run asserted absent from a serialized body', () => {
    const flagged = (source) => {
      return chanceMatchedAssertions({ file: 'x.ts', source });
    };
    assert.deepEqual(
      flagged("expect(JSON.stringify(res.body)).not.toContain('shh');"),
      ['x.ts:1 [shh]']
    );
    assert.deepEqual(
      flagged("const SECRET = 'shh';\nexpect(res.text).not.toContain(SECRET);"),
      ['x.ts:2 [shh]']
    );
    assert.deepEqual(
      flagged('expect(JSON.stringify(body)).not.toMatch(/ollama/);'),
      ['x.ts:1 [ollama]']
    );
    assert.deepEqual(
      flagged("expect(JSON.stringify(res.body)).not.toContain('shh-secret');"),
      []
    );
    assert.deepEqual(
      flagged('expect(JSON.stringify(body)).not.toMatch(/\\bollama\\b/);'),
      []
    );
    assert.deepEqual(
      flagged('expect(JSON.stringify(body)).not.toContain(created.body.id);'),
      []
    );
    assert.deepEqual(flagged("expect(names).not.toContain('chat');"), []);
  });

  test('no server test asserts a bare run absent from a serialized body', () => {
    const offenders = testSources().flatMap((file) => {
      return chanceMatchedAssertions({
        file,
        source: fs.readFileSync(path.join(unitDir, file), 'utf-8'),
      });
    });
    assert.deepEqual(
      offenders,
      [],
      `assert a secret through \`${SENTINEL}\`, or a non-secret with a word boundary or its JSON quotes`
    );
  });
});
