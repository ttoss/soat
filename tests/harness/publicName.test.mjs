import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

const PREVIOUS_NAME = /soat/i;

/**
 * Files that keep the previous name, each for a reason that outlives the
 * rename. Anything else — specs, docs, packages, CI, rules, code, tests —
 * says naturali engine.
 */
const EXEMPT_FILES = [
  // This check names what it looks for.
  /^tests\/harness\/publicName\.test\.mjs$/,
  // Release history: entries name what each release shipped.
  /(^|\/)CHANGELOG\.md$/,
  // Migrations match the values databases already hold.
  /^packages\/postgresdb\/src\/migrations\//,
  // Their tests seed those stored values.
  /^packages\/postgresdb\/tests\/unit\/tests\/(migrationHierarchicalSrns|migrationIamConditionKeys|migrationPlatformPriceRows|srnRewrite)\.test\.ts$/,
  // The stack serving the previous domain, until the docs deploy to the
  // engine site bucket and this file goes.
  /^packages\/website\/carlin\.yml$/,
  // The visual identity and its tooling carry their own names.
  /^\.claude\/skills\/soat-design\//,
  /^scripts\/buildDesignBundle\.mjs$/,
  /\/brand\//,
];

/** Names the visual identity owns: its skill, bundle, assets and tokens. */
const IDENTITY_NAMES =
  /soat-design|SOATDesignSystem|soat-symbol|soat-wordmark|soat-logo|soat-architecture|soat-\$\{master\}|--soat-/g;

const trackedFiles = () => {
  return execFileSync('git', ['ls-files', '-z'], {
    cwd: repoRoot,
    encoding: 'utf-8',
  })
    .split('\0')
    .filter(Boolean)
    .filter((file) => {
      return !EXEMPT_FILES.some((pattern) => {
        return pattern.test(file);
      });
    });
};

const carriesPreviousName = (text) => {
  return PREVIOUS_NAME.test(text.replace(IDENTITY_NAMES, ''));
};

const offendingLines = (args) => {
  return args.text.split('\n').flatMap((line, index) => {
    return carriesPreviousName(line)
      ? [`${args.file}:${index + 1}: ${line.trim().slice(0, 120)}`]
      : [];
  });
};

const isBinary = (buffer) => {
  return buffer.subarray(0, 8000).includes(0);
};

describe('public name', () => {
  test('no tracked path carries the previous name', () => {
    assert.deepEqual(trackedFiles().filter(carriesPreviousName), []);
  });

  test('no tracked file carries the previous name', () => {
    const offenders = trackedFiles().flatMap((file) => {
      const full = path.join(repoRoot, file);
      if (!fs.existsSync(full) || fs.lstatSync(full).isSymbolicLink())
        return [];
      const buffer = fs.readFileSync(full);
      if (isBinary(buffer)) return [];
      return offendingLines({ file, text: buffer.toString('utf-8') });
    });
    assert.deepEqual(offenders, []);
  });
});
