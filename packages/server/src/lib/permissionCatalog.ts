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

import {
  type CatalogModule as LibraryCatalogModule,
  createPermissionCatalog,
  type PermissionCatalog as LibraryCatalog,
} from '@ttoss/iam';
import createDebug from 'debug';

import { loggableError } from './loggableError';

const log = createDebug('naturali-engine:permission-catalog');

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

let builtIn: LibraryCatalog | null = null;
let builtInModules: LibraryCatalogModule[] | null = null;

/**
 * The built-in modules, each holding the actions its name prefixes whichever
 * file declares them, one entry per operation so each operation maps to its
 * action; an action's description is its first operation's.
 */
export const listBuiltInCatalogModules = (): LibraryCatalogModule[] => {
  if (builtInModules) return builtInModules;
  const modules = new Map<string, LibraryCatalogModule['actions'][number][]>();
  const described = new Set<string>();
  for (const file of readPermissionFiles()) {
    for (const op of file.operations) {
      const module = op.action.split(':')[0];
      const first = !described.has(op.action);
      described.add(op.action);
      modules.set(module, [
        ...(modules.get(module) ?? []),
        {
          action: op.action,
          operationId: op.operationId,
          ...(first ? { description: op.description ?? '' } : {}),
          conditionKeys: Object.keys(op.condition_keys ?? {}),
        },
      ]);
    }
  }
  builtInModules = [...modules].map(([module, actions]) => {
    return { module, actions };
  });
  return builtInModules;
};

/** The actions the built-in modules enforce. */
const builtInCatalog = (): LibraryCatalog => {
  if (builtIn) return builtIn;
  builtIn = createPermissionCatalog({ modules: listBuiltInCatalogModules() });
  log('builtInCatalog: modules=%d', builtIn.listModules().length);
  return builtIn;
};

export const getPermissionCatalog = (): PermissionCatalog => {
  const catalog = builtInCatalog();
  const actions = catalog.listActions();
  return {
    modules: catalog.listModules().map((module) => {
      return {
        module,
        actions: actions
          .filter((action) => {
            return action.startsWith(`${module}:`);
          })
          .map((action) => {
            return {
              action,
              description: catalog.describeAction(action)?.description ?? '',
            };
          }),
      };
    }),
  };
};

/**
 * The IAM action an operation is enforced with, keyed by its OpenAPI
 * `operationId` — the same mapping the route handlers pass to `isAllowed`, so
 * the `builtin` tool surface evaluates `policy_ids` against the action an
 * author writes (`documents:UpdateDocument`), not the tool's kebab-case name.
 * Each spec's `x-iam-action` mirrors this mapping
 * (`tests/harness/iamActionExtension.test.mjs`).
 *
 * Returns `undefined` for operations that are unauthorized by design (login,
 * bootstrap, `users/me`, token-credentialed upload, the ingestion callback).
 */
export const getActionForOperation = (
  operationId: string
): string | undefined => {
  return builtInCatalog().actionForOperation(operationId);
};

/**
 * The action keys `action` supplies to a condition (`tasks:Transition`), as its
 * permission file declares them; empty for an action declaring none.
 */
export const conditionKeysOf = (action: string): ReadonlySet<string> => {
  return builtInCatalog().conditionKeysOf(action);
};

export const listAllActions = (): Set<string> => {
  return new Set(builtInCatalog().listActions());
};

export const listModuleNames = (): Set<string> => {
  return new Set(builtInCatalog().listModules());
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
