import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { PENDING_CONTRACTIONS } from '../../packages/postgresdb/src/migrations/pendingContractions.ts';

/**
 * `.claude/rules/postgresdb.md` § Every migration keeps the previous release
 * working: an expand is registered in `PENDING_CONTRACTIONS` until its contract
 * merges, and the contract ships in the release right after the expand.
 */

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const MIGRATIONS_DIR = 'packages/postgresdb/src/migrations';
const MARKER = /expand-contract: (\d{4}-\d{2}-\d{2}-[a-z0-9-]+)/g;

const git = (args) => {
  return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
};

/** Migration `name` → its file, relative to the repository root. */
const migrationFiles = () => {
  const byName = new Map();
  for (const file of fs.readdirSync(path.join(repoRoot, MIGRATIONS_DIR))) {
    const relative = `${MIGRATIONS_DIR}/${file}`;
    const source = fs.readFileSync(path.join(repoRoot, relative), 'utf8');
    for (const match of source.matchAll(/^\s+name: '([^']+)'/gm)) {
      byName.set(match[1], relative);
    }
  }
  return byName;
};

/** Published versions, newest first; the first is `lerna.json`'s. */
const publishedVersions = () => {
  const changelog = fs.readFileSync(
    path.join(repoRoot, 'CHANGELOG.md'),
    'utf8'
  );
  return [...changelog.matchAll(/^#{1,2} \[(\d+\.\d+\.\d+)\]/gm)].map(
    (match) => {
      return match[1];
    }
  );
};

/**
 * The migration files a published release carries. A shallow checkout (CI)
 * lacks the tag, so it is fetched on a miss; anything else fails closed.
 */
const migrationFilesInRelease = (version) => {
  const tag = `v${version}`;
  try {
    git(['rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`]);
  } catch {
    const shallow =
      git(['rev-parse', '--is-shallow-repository']).trim() === 'true';
    git([
      'fetch',
      '--quiet',
      '--no-tags',
      ...(shallow ? ['--depth=1'] : []),
      'origin',
      `refs/tags/${tag}:refs/tags/${tag}`,
    ]);
  }
  return new Set(
    git(['ls-tree', '-r', '--name-only', tag, '--', MIGRATIONS_DIR])
      .split('\n')
      .filter(Boolean)
  );
};

/** Every `expand-contract: <name>` marker outside the migrations. */
const markers = () => {
  let output;
  try {
    output = git([
      'grep',
      '-n',
      '-I',
      '-E',
      'expand-contract: [0-9]{4}-',
      '--',
      'packages',
      `:!${MIGRATIONS_DIR}`,
    ]);
  } catch (error) {
    if (error.status === 1) return [];
    throw error;
  }
  return output
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      const file = line.slice(0, line.indexOf(':'));
      return [...line.matchAll(MARKER)].map((match) => {
        return { file, expand: match[1] };
      });
    });
};

/**
 * Entries whose expand shipped in a release before the latest. Migrations are
 * never deleted, so one in the previous release's tree shipped there or earlier.
 */
export const overdueContractions = (args) => {
  return args.entries.filter((entry) => {
    return args.shippedBeforeLatest.has(args.migrationFileOf.get(entry.expand));
  });
};

const REWRITE = /\bUPDATE\s+[\w"${}.]+\s+SET\b/i;
const CONTRACT_OF = /contract-of: (\d{4}-\d{2}-\d{2}-[a-z0-9-]+)/g;
const LOCAL_IMPORT = /from '\.\/([\w.-]+)'/g;

/**
 * Each migration: its name, file, own source, and that source joined with
 * every migrations-directory module it imports, transitively.
 */
const migrationSources = () => {
  const read = (file) => {
    return fs.readFileSync(path.join(repoRoot, MIGRATIONS_DIR, file), 'utf8');
  };
  const withImports = (file) => {
    const seen = new Set();
    const visit = (name) => {
      if (seen.has(name)) return '';
      seen.add(name);
      const source = read(name);
      return [...source.matchAll(LOCAL_IMPORT)].reduce((text, match) => {
        return `${text}\n${visit(`${match[1]}.ts`)}`;
      }, source);
    };
    return visit(file);
  };
  return [...migrationFiles()].map(([name, file]) => {
    const base = path.basename(file);
    return { name, file, own: read(base), text: withImports(base) };
  });
};

/**
 * Unreleased migrations that write stored rows without a contract to come.
 * The previous release keeps writing the old form while one deploys, so an
 * `UPDATE` is an expand (registered) unless it is itself a contract
 * (`contract-of: <released expand>`), which runs once that release stopped.
 */
export const unregisteredRewrites = (args) => {
  const registered = new Set(
    args.entries.map((entry) => {
      return entry.expand;
    })
  );
  const problems = [];
  for (const migration of args.migrations) {
    if (args.released.has(migration.file)) continue;
    const contracts = [...migration.own.matchAll(CONTRACT_OF)].map((match) => {
      return match[1];
    });
    for (const expand of contracts) {
      if (!args.released.has(args.migrationFileOf.get(expand))) {
        problems.push(
          `${migration.name}: contract-of ${expand}, which no release shipped`
        );
      }
    }
    if (!REWRITE.test(migration.text)) continue;
    if (registered.has(migration.name) || contracts.length > 0) continue;
    problems.push(
      `${migration.name}: writes stored rows; register it in PENDING_CONTRACTIONS, or name the expand it contracts (contract-of: <expand>)`
    );
  }
  return problems;
};

/** Where the registry and the markers in code disagree. */
export const registryMismatches = (args) => {
  const problems = [];
  const byExpand = new Map();
  for (const entry of args.entries) {
    if (byExpand.has(entry.expand)) {
      problems.push(`${entry.expand}: registered twice`);
    }
    byExpand.set(entry.expand, entry);
    if (!args.migrationFileOf.has(entry.expand)) {
      problems.push(`${entry.expand}: no migration has this name`);
    }
    for (const file of entry.shims) {
      const marked = args.markers.some((marker) => {
        return marker.file === file && marker.expand === entry.expand;
      });
      if (!marked) {
        problems.push(`${entry.expand}: ${file} carries no marker`);
      }
    }
  }
  for (const marker of args.markers) {
    const entry = byExpand.get(marker.expand);
    if (!entry || !entry.shims.includes(marker.file)) {
      problems.push(
        `${marker.file}: marker for ${marker.expand} is not in PENDING_CONTRACTIONS`
      );
    }
  }
  return problems;
};

describe('pending contractions', () => {
  test('the latest release is the one lerna.json names', () => {
    const lerna = JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'lerna.json'), 'utf8')
    );
    assert.equal(publishedVersions()[0], lerna.version);
  });

  test('no contract is overdue', () => {
    const [, previous] = publishedVersions();
    const overdue = overdueContractions({
      entries: PENDING_CONTRACTIONS,
      migrationFileOf: migrationFiles(),
      shippedBeforeLatest: migrationFilesInRelease(previous),
    });
    assert.deepEqual(
      overdue.map((entry) => {
        return entry.expand;
      }),
      [],
      'an expand shipped in a release before the latest: merge its contract (drop the old shape, delete every marked line, remove the entry)'
    );
  });

  test('the registry and the code markers agree', () => {
    assert.deepEqual(
      registryMismatches({
        entries: PENDING_CONTRACTIONS,
        migrationFileOf: migrationFiles(),
        markers: markers(),
      }),
      []
    );
  });
});

/**
 * The newest version whose tag is pushed. `main.yml` tags a release only after
 * its checks pass, so a merged release can lack its tag; its migrations then
 * count as unreleased, which checks more of them, never fewer.
 */
const newestTaggedVersion = () => {
  const [latest, previous] = publishedVersions();
  const remote = git(['ls-remote', '--tags', 'origin', `refs/tags/v${latest}`]);
  return remote.trim() ? latest : previous;
};

test('an unreleased migration writing stored rows has a contract to come', () => {
  const latest = newestTaggedVersion();
  assert.deepEqual(
    unregisteredRewrites({
      migrations: migrationSources(),
      entries: PENDING_CONTRACTIONS,
      migrationFileOf: migrationFiles(),
      released: migrationFilesInRelease(latest),
    }),
    []
  );
});

describe('unregistered rewrite checks on fixtures', () => {
  const rewrite = {
    name: '2026-12-10-fixture',
    file: 'new.ts',
    own: "import { x } from './helper';",
    text: "import { x } from './helper';\nUPDATE ${table} SET name = 'b'",
  };
  const migrationFileOf = new Map([
    ['2026-12-01-expand', 'old.ts'],
    ['2026-12-10-fixture', 'new.ts'],
  ]);

  test('an unreleased rewrite, even through a helper, fails unregistered', () => {
    assert.deepEqual(
      unregisteredRewrites({
        migrations: [rewrite],
        entries: [],
        migrationFileOf,
        released: new Set(['old.ts']),
      }),
      [
        '2026-12-10-fixture: writes stored rows; register it in PENDING_CONTRACTIONS, or name the expand it contracts (contract-of: <expand>)',
      ]
    );
  });

  test('a registered rewrite, a released one and a contract pass', () => {
    const contract = {
      ...rewrite,
      own: `// contract-of: 2026-12-01-expand\n${rewrite.own}`,
    };
    for (const args of [
      { migrations: [rewrite], entries: [{ expand: rewrite.name }] },
      { migrations: [{ ...rewrite, file: 'old.ts' }], entries: [] },
      { migrations: [contract], entries: [] },
    ]) {
      assert.deepEqual(
        unregisteredRewrites({
          ...args,
          migrationFileOf,
          released: new Set(['old.ts']),
        }),
        []
      );
    }
  });

  test('a contract of an unreleased expand fails', () => {
    assert.deepEqual(
      unregisteredRewrites({
        migrations: [
          { ...rewrite, own: '// contract-of: 2026-12-01-expand', text: '' },
        ],
        entries: [],
        migrationFileOf,
        released: new Set(),
      }),
      [
        '2026-12-10-fixture: contract-of 2026-12-01-expand, which no release shipped',
      ]
    );
  });
});

describe('pending contraction checks on fixtures', () => {
  test('an expand shipped before the latest release is overdue', () => {
    const [, previous] = publishedVersions();
    const fixture = {
      expand: '2026-09-11-memory-tags-to-jsonb',
      oldShape: 'memories.tags text[]',
      shims: [],
    };
    assert.deepEqual(
      overdueContractions({
        entries: [fixture],
        migrationFileOf: migrationFiles(),
        shippedBeforeLatest: migrationFilesInRelease(previous),
      }),
      [fixture]
    );
  });

  test('an expand not yet in a release before the latest is not overdue', () => {
    assert.deepEqual(
      overdueContractions({
        entries: [{ expand: '2026-12-01-fixture', oldShape: 'x', shims: [] }],
        migrationFileOf: new Map([
          ['2026-12-01-fixture', `${MIGRATIONS_DIR}/2026-12-01-fixture.ts`],
        ]),
        shippedBeforeLatest: new Set(),
      }),
      []
    );
  });

  test('a marker without an entry, and an entry without its marker, both fail', () => {
    const migrationFileOf = new Map([['2026-12-01-fixture', 'm.ts']]);
    assert.deepEqual(
      registryMismatches({
        entries: [],
        migrationFileOf,
        markers: [{ file: 'a.ts', expand: '2026-12-01-fixture' }],
      }),
      ['a.ts: marker for 2026-12-01-fixture is not in PENDING_CONTRACTIONS']
    );
    assert.deepEqual(
      registryMismatches({
        entries: [
          { expand: '2026-12-01-fixture', oldShape: 'x', shims: ['a.ts'] },
        ],
        migrationFileOf,
        markers: [],
      }),
      ['2026-12-01-fixture: a.ts carries no marker']
    );
  });
});

describe('schema sync never drops a column', () => {
  test('every sync in src runs with SCHEMA_SYNC_OPTIONS', () => {
    let output = '';
    try {
      output = git([
        'grep',
        '-n',
        '-E',
        'alter: ?true',
        '--',
        ':(glob)packages/*/src/**',
      ]);
    } catch (error) {
      if (error.status !== 1) throw error;
    }
    const code = output.split('\n').filter((line) => {
      const text = line.split(':').slice(2).join(':').trim();
      return text !== '' && !text.startsWith('*') && !text.startsWith('//');
    });
    assert.deepEqual(
      code,
      [],
      'sync with SCHEMA_SYNC_OPTIONS (@naturali/engine-postgresdb): a column leaves only through a contract migration'
    );
  });
});
