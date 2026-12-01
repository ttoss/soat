import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stripComments } from './sourceText.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const srcDir = path.join(repoRoot, 'packages/server/src');

const CHOKEPOINT = 'rest/v1/pathWriteAccess.ts';

/**
 * Every lib source that stores a new `path` on a path-addressed row, and where
 * that path is judged. A writer moving a resource takes a required `pathWrite`
 * and asks `assertPathWriteAllowed` itself; ingest stores the path the route
 * resolved through `resolvePathWriteProjectId`.
 */
const PATH_WRITERS = {
  'lib/documentUpdateWrite.ts': {
    judgedIn: 'lib/documentWriteGuard.ts',
    writer: 'assertDocumentUpdatable',
  },
  'lib/files.ts': { judgedIn: 'lib/files.ts', writer: 'updateFileMetadata' },
  'lib/documentIngestionCore.ts': {
    judgedIn: 'rest/v1/documentIngestRoute.ts',
    writer: null,
  },
};

/** Whether `source` stores a `path` on a row it updates. */
const writesPath = (source) => {
  return (
    /\.update\(\s*\{[^}]*\bpath\s*:/.test(source) ||
    /\bupdates\.path\s*=/.test(source)
  );
};

const declaresPathAddressedType = (source) => {
  return pathAddressedTypes.some((type) => {
    return new RegExp(`srnResourceType:\\s*'${type}'`).test(source);
  });
};

const sourceOf = (entry) => {
  return sources.find((candidate) => {
    return candidate.entry === entry;
  }).source;
};

/** The text of the declaration `export const <name> = ...` up to its body. */
const signatureOf = (source, name) => {
  const start = source.indexOf(`export const ${name} = `);
  assert.ok(start >= 0, `no export named ${name}`);
  return source.slice(start, source.indexOf('=> {', start));
};

const sources = fs
  .readdirSync(srcDir, { recursive: true })
  .filter((entry) => {
    return entry.endsWith('.ts');
  })
  .map((entry) => {
    return {
      entry,
      source: stripComments(fs.readFileSync(path.join(srcDir, entry), 'utf-8')),
    };
  });

/** The argument text of every `<callee>(...)` call in `source`. */
const callArguments = (source, callee) => {
  const calls = [];
  for (const match of source.matchAll(new RegExp(`\\b${callee}\\(`, 'g'))) {
    let depth = 1;
    let end = match.index + match[0].length;
    while (depth > 0 && end < source.length) {
      if (source[end] === '(') depth += 1;
      if (source[end] === ')') depth -= 1;
      end += 1;
    }
    calls.push(source.slice(match.index + match[0].length, end - 1));
  }
  return calls;
};

/**
 * The path-addressed types: every `registerResourceFieldMap` call declaring a
 * `pathColumn`.
 */
const pathAddressedTypes = sources.flatMap(({ source }) => {
  return callArguments(source, 'registerResourceFieldMap')
    .filter((args) => {
      return /\bpathColumn\s*:/.test(args);
    })
    .map((args) => {
      return /resourceType:\s*'([^']+)'/.exec(args)?.[1];
    })
    .filter(Boolean);
});

/** The literal `resourceType` of every path write call. */
const namedPathWriteTypes = () => {
  return sources.flatMap(({ source }) => {
    return [
      ...callArguments(source, 'resolvePathWriteProjectId'),
      ...callArguments(source, 'assertPathWriteAllowed'),
    ]
      .map((args) => {
        return /resourceType:\s*'([^']+)'/.exec(args)?.[1];
      })
      .filter(Boolean);
  });
};

/** A type's IAM module is its plural (`file` → `files:`). */
const isPathAddressedWrite = (args) => {
  return pathAddressedTypes.some((type) => {
    return (
      new RegExp(`resourceType:\\s*'${type}'`).test(args) ||
      new RegExp(`'${type}s:`).test(args)
    );
  });
};

/**
 * A write to a path-addressed type is authorized on the SRN of the path it
 * writes, which only `resolvePathWriteProjectId` computes; a route resolving
 * its project on the type directly would ask on `<type>:*` and refuse a
 * path-scoped grant.
 */
describe('path write access', () => {
  test('the path-addressed types are found', () => {
    assert.ok(pathAddressedTypes.includes('file'));
    assert.ok(pathAddressedTypes.includes('document'));
  });

  test('only the chokepoint resolves a path-addressed write project', () => {
    const offenders = sources
      .filter(({ entry, source }) => {
        return (
          entry !== CHOKEPOINT &&
          callArguments(source, 'resolveWriteProjectId').some(
            isPathAddressedWrite
          )
        );
      })
      .map(({ entry }) => {
        return entry;
      });
    assert.deepEqual(offenders, []);
  });

  test('the chokepoint asks on the written path', () => {
    const { source } = sources.find(({ entry }) => {
      return entry === CHOKEPOINT;
    });
    const [call] = callArguments(source, 'resolveWriteProjectId');
    assert.match(call, /resourceType:\s*args\.resourceType/);
    assert.match(call, /resourcePath:[^,]*key\.path/);
  });

  test('a path write names a path-addressed type', () => {
    const named = namedPathWriteTypes();
    assert.ok(named.includes('file') && named.includes('document'));
    assert.deepEqual(
      named.filter((type) => {
        return !pathAddressedTypes.includes(type);
      }),
      []
    );
  });
});

/**
 * A write that stores a new path, a move or a formation's create, is asked on
 * that path where it is stored, so a new route or formation module cannot
 * reach the store without it.
 */
describe('path moves and formation writes', () => {
  test('every source storing a path is judged at a chokepoint', () => {
    const writers = sources
      .filter(({ source }) => {
        return writesPath(source);
      })
      .map(({ entry }) => {
        return entry;
      })
      .sort();
    assert.deepEqual(writers, Object.keys(PATH_WRITERS).sort());
  });

  test('a move asks on its destination in the writer itself', () => {
    for (const { judgedIn, writer } of Object.values(PATH_WRITERS)) {
      const source = sourceOf(judgedIn);
      if (writer === null) {
        assert.match(source, /resolvePathWriteProjectId\(/, judgedIn);
        continue;
      }
      assert.match(
        signatureOf(source, writer),
        /\bpathWrite: PathWrite;/,
        `${writer} takes a required pathWrite`
      );
      assert.match(
        source,
        /assertPathWriteAllowed\(\{\s*pathWrite: args\.pathWrite,/,
        `${writer} asks on the destination`
      );
    }
  });

  test('a formation module of a path-addressed type declares its createPath', () => {
    const offenders = sources
      .filter(({ entry, source }) => {
        return (
          entry.startsWith('lib/formation-modules/') &&
          declaresPathAddressedType(source) &&
          !/\bcreatePath:\s*\{/.test(source)
        );
      })
      .map(({ entry }) => {
        return entry;
      });
    assert.deepEqual(offenders, []);
  });

  test('a formation create of a declared path asks on that path', () => {
    assert.match(
      sourceOf('lib/formation-modules/formationCreatePath.ts'),
      /assertPathWriteAllowed\(/
    );
    assert.match(
      sourceOf('lib/formation-modules/defineFormationModule.ts'),
      /await checkCreatePath\(/
    );
    assert.match(
      sourceOf('lib/formationsAuthorization.ts'),
      /createPath: authorization\.createPath/
    );
  });
});
