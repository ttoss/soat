/**
 * Permission catalog — the source of truth for the OAuth consent screen.
 *
 * Reads the per-module permission definitions in `src/permissions/*.json` and
 * exposes them as a structured catalog of modules and their granular actions.
 * The consent screen renders this catalog as a three-tier selection:
 *
 * - all permissions    → `*`
 * - per-module          → `<module>:*`
 * - granular per-action → `<module>:<Action>`
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as url from 'node:url';

import createDebug from 'debug';

import { loggableError } from './loggableError';

const log = createDebug('soat:permission-catalog');

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));

export type CatalogAction = {
  action: string;
  description: string;
};

export type CatalogModule = {
  module: string;
  actions: CatalogAction[];
};

export type PermissionCatalog = {
  modules: CatalogModule[];
};

type PermissionFile = {
  module: string;
  operations: Array<{
    operationId: string;
    action: string;
    description?: string;
    /** The action keys the action supplies to a condition, each with what it holds. */
    condition_keys?: Record<string, string>;
  }>;
};

const resolvePermissionsDir = (): string | null => {
  // In tests (ts-jest) __dirname is src/lib → permissions live at ../permissions.
  // In the production bundle __dirname is dist → permissions are copied alongside.
  const candidates = [
    path.resolve(__dirname, '../permissions'),
    path.resolve(__dirname, 'permissions'),
  ];
  return (
    candidates.find((c) => {
      return fs.existsSync(c);
    }) ?? null
  );
};

const isPermissionFile = (value: unknown): value is PermissionFile => {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return typeof v.module === 'string' && Array.isArray(v.operations);
};

/**
 * Every well-formed permission file on disk, in filename order.
 *
 * A file that cannot be parsed is skipped rather than thrown from: the catalog
 * backs the consent screen and the policy-authoring typo check, and both are
 * documented to degrade to "no catalog" rather than take a request down. The
 * `isPermissionFile` guard below already expressed that intent for a file whose
 * *shape* is wrong; a file whose JSON is unreadable — or a `.json` that is not
 * a permission file at all — reached `JSON.parse` first and threw past it.
 */
const readPermissionFiles = (): PermissionFile[] => {
  const dir = resolvePermissionsDir();
  if (!dir) {
    log('readPermissionFiles: permissions dir not found');
    return [];
  }

  const files = fs
    .readdirSync(dir)
    .filter((f) => {
      return f.endsWith('.json');
    })
    .sort();

  const parsed: PermissionFile[] = [];
  for (const file of files) {
    let raw: unknown;
    try {
      raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf-8'));
    } catch (error) {
      log(
        'readPermissionFiles: skipping unreadable file=%s error=%o',
        file,
        loggableError(error)
      );
      continue;
    }
    if (!isPermissionFile(raw)) {
      log('readPermissionFiles: skipping malformed file=%s', file);
      continue;
    }
    parsed.push(raw);
  }
  return parsed;
};

let cached: PermissionCatalog | null = null;

export const getPermissionCatalog = (): PermissionCatalog => {
  if (cached) return cached;

  const modules: CatalogModule[] = [];

  for (const raw of readPermissionFiles()) {
    const seen = new Set<string>();
    const actions: CatalogAction[] = [];
    for (const op of raw.operations) {
      if (seen.has(op.action)) continue;
      seen.add(op.action);
      actions.push({ action: op.action, description: op.description ?? '' });
    }

    modules.push({ module: raw.module, actions });
  }

  modules.sort((a, b) => {
    return a.module.localeCompare(b.module);
  });
  log('getPermissionCatalog: loaded modules=%d', modules.length);

  cached = { modules };
  return cached;
};

let operationActions: Map<string, string> | null = null;

/**
 * The IAM action an operation is enforced with, keyed by its OpenAPI
 * `operationId` — the same mapping the route handlers pass to `isAllowed`.
 *
 * This is what lets the `builtin` tool surface evaluate `policy_ids` against
 * the action an author can actually write (`documents:UpdateDocument`) rather
 * than the tool's own kebab-case name (`update-document`), which
 * `validatePolicyActions` rejects, so a `Deny` boundary would match nothing.
 * Each spec's `x-iam-action` mirrors this mapping
 * (`tests/harness/iamActionExtension.test.mjs`).
 *
 * Returns `undefined` for operations that are unauthorized by design (login,
 * bootstrap, `users/me`, token-credentialed upload, the ingestion callback).
 */
export const getActionForOperation = (
  operationId: string
): string | undefined => {
  if (!operationActions) {
    operationActions = new Map();
    for (const file of readPermissionFiles()) {
      for (const op of file.operations) {
        operationActions.set(op.operationId, op.action);
      }
    }
    log('getActionForOperation: indexed operations=%d', operationActions.size);
  }
  return operationActions.get(operationId);
};

let actionKeys: Map<string, ReadonlySet<string>> | null = null;

/**
 * The action keys `action` supplies to a condition (`tasks:Transition`), as its
 * permission file declares them; empty for an action declaring none.
 */
export const conditionKeysOf = (action: string): ReadonlySet<string> => {
  if (!actionKeys) {
    actionKeys = new Map();
    for (const file of readPermissionFiles()) {
      for (const op of file.operations) {
        const keys = Object.keys(op.condition_keys ?? {});
        if (keys.length === 0) continue;
        actionKeys.set(
          op.action,
          new Set([...(actionKeys.get(op.action) ?? []), ...keys])
        );
      }
    }
  }
  return actionKeys.get(action) ?? new Set();
};

export const listAllActions = (): Set<string> => {
  const actions = new Set<string>();
  for (const mod of getPermissionCatalog().modules) {
    for (const action of mod.actions) {
      actions.add(action.action);
    }
  }
  return actions;
};

export const listModuleNames = (): Set<string> => {
  return new Set(
    getPermissionCatalog().modules.map((m) => {
      return m.module;
    })
  );
};

/**
 * The reads of `module` that show the caller a `noun` (`Tool`): each
 * `Get<Noun>…` and `List<Nouns>…`, so a read of what the resource holds
 * (`ListCollectionItems`) counts too. Throws when none match, so a misspelled
 * noun fails at load instead of hiding every refusal as a `404`.
 */
const readsByNoun = new Map<string, string[]>();

export const readsShowing = (args: {
  module: string;
  noun: string;
}): string[] => {
  const { noun } = args;
  const key = `${args.module}:${noun}`;
  const cachedReads = readsByNoun.get(key);
  if (cachedReads) return cachedReads;
  const forms = [noun, `${noun}s`, `${noun}es`];
  if (noun.endsWith('y')) forms.push(`${noun.slice(0, -1)}ies`);
  const pattern = new RegExp(`^(Get|List)(${forms.join('|')})([A-Z]\\w*)?$`);
  const found = getPermissionCatalog().modules.find((m) => {
    return m.module === args.module;
  });
  const reads = (found?.actions ?? [])
    .map((a) => {
      return a.action;
    })
    .filter((action) => {
      return pattern.test(action.slice(args.module.length + 1));
    })
    .sort();
  if (reads.length === 0) {
    throw new Error(`No read of '${args.module}' shows a '${noun}'.`);
  }
  readsByNoun.set(key, reads);
  return reads;
};
