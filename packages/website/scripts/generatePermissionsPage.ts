/**
 * Generates packages/website/docs/permissions.md from the permissions
 * JSON files in packages/server/src/permissions/.
 *
 * Run with: pnpm tsx scripts/generatePermissionsPage.ts
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as url from 'node:url';

import { escapeMdx } from './mdx';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));

const PERMISSIONS_DIR = path.resolve(__dirname, '../../server/src/permissions');
const OUTPUT_FILE = path.resolve(__dirname, '../docs/permissions.md');

// ── Types ──────────────────────────────────────────────────────────────────

interface PermissionOperation {
  operationId: string;
  action: string;
  description: string;
  condition_keys?: Record<string, string>;
}

interface SrnPattern {
  pattern: string;
  description: string;
}

interface PermissionsJson {
  module: string;
  operations: PermissionOperation[];
  srnPatterns?: SrnPattern[];
}

// ── Helpers ────────────────────────────────────────────────────────────────

const toTitleCase = (kebab: string): string => {
  return kebab
    .split('-')
    .map((w) => {
      return w.charAt(0).toUpperCase() + w.slice(1);
    })
    .join(' ');
};

/** Load all permissions JSON files, sorted by module name. */
export const loadPermissionsFiles = (): PermissionsJson[] => {
  return fs
    .readdirSync(PERMISSIONS_DIR)
    .filter((f) => {
      return f.endsWith('.json');
    })
    .sort()
    .map((f) => {
      return JSON.parse(
        fs.readFileSync(path.join(PERMISSIONS_DIR, f), 'utf-8')
      ) as PermissionsJson;
    });
};

// ── Renderer ───────────────────────────────────────────────────────────────

const renderPermissionsTable = (operations: PermissionOperation[]): string => {
  const header = [
    '| Permission | Description |',
    '| ---------- | ----------- |',
  ];

  const rows = operations.map(({ action, description }) => {
    return `| \`${action}\` | ${escapeMdx(description)} |`;
  });

  return [...header, ...rows].join('\n');
};

const renderConditionKeysTable = (
  operations: PermissionOperation[]
): string | null => {
  const rows = operations.flatMap(({ action, condition_keys: keys }) => {
    return Object.entries(keys ?? {}).map(([key, description]) => {
      return `| \`${key}\` | \`${action}\` | ${escapeMdx(description)} |`;
    });
  });
  if (rows.length === 0) return null;
  const header = [
    '| Condition key | Action | Value |',
    '| ------------- | ------ | ----- |',
  ];
  return [...header, ...rows].join('\n');
};

const renderSrnPatternsTable = (patterns: SrnPattern[]): string => {
  const header = ['| Pattern | Description |', '| ------- | ----------- |'];
  const rows = patterns.map(({ pattern, description }) => {
    return `| \`${pattern}\` | ${escapeMdx(description)} |`;
  });
  return [...header, ...rows].join('\n');
};

// ── Main ───────────────────────────────────────────────────────────────────

export const renderPermissionsPage = (): string => {
  const permissionsFiles = loadPermissionsFiles();

  const sections: string[] = [
    '---',
    'sidebar_position: 100',
    '---',
    '',
    '# Permissions Reference',
    '',
    '> This page is auto-generated. Do not edit manually — run `pnpm generate-permissions-page` to regenerate.',
    '',
    'Complete list of all IAM permission actions, grouped by module. Use these strings in the `action` field of a policy statement.',
    '',
    'See [IAM & Policies](./modules/iam) for how policies are evaluated.',
  ];

  for (const { module, operations, srnPatterns } of permissionsFiles) {
    const moduleLabel = toTitleCase(module);

    sections.push('');
    sections.push(`## ${moduleLabel}`);
    sections.push('');
    sections.push(renderPermissionsTable(operations));

    const conditionKeys = renderConditionKeysTable(operations);
    if (conditionKeys) {
      sections.push('');
      sections.push('### Condition Keys');
      sections.push('');
      sections.push(
        'Supplied only by the action naming them; see [Action keys](./modules/iam#action-keys).'
      );
      sections.push('');
      sections.push(conditionKeys);
    }

    if (srnPatterns && srnPatterns.length > 0) {
      sections.push('');
      sections.push('### Resource Identifiers');
      sections.push('');
      sections.push(renderSrnPatternsTable(srnPatterns));
    }
  }

  sections.push('');

  return sections.join('\n');
};

fs.mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
fs.writeFileSync(OUTPUT_FILE, renderPermissionsPage(), 'utf-8');
console.log(`✓ Generated ${OUTPUT_FILE}`);
