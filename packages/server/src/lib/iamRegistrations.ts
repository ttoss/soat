/**
 * Deployment-registered IAM modules: the actions of routes a deployment
 * fronting naturali engine serves itself, on a project or on an organization, so its
 * policies name them and `POST /api/v1/iam/check` evaluates them with the
 * runtime's engine. The SRN types they act on, and which types each action is
 * checked on, live in the SRN registry (`srnRegistry.ts`).
 *
 * Loaded at boot from the JSON file `IAM_REGISTRATIONS_CONFIG` names, and
 * writable through no route: a registration widens what every policy may say,
 * which is deployment config, not a tenant's.
 */
import * as fs from 'node:fs';

import type { CatalogAction, CatalogModule } from '@ttoss/iam';
import createDebug from 'debug';

import { declareDenialCodes, parseDenialCodes } from '../errors';
import {
  type IamRegistrations,
  parseIamRegistrationConfig,
} from './iamRegistrationConfig';
import { listAllActions, listBuiltInCatalogModules } from './permissionCatalog';
import {
  declareSrnTypeActions,
  listBuiltInGroupActions,
  listGroupActionCheckedTypes,
  listModuleCheckedTypes,
  PLATFORM,
  registerSrnTypes,
  retractSrnTypeActions,
  unregisterSrnTypes,
} from './srnRegistry';

export {
  type IamModuleRegistration,
  type IamOrganizationAction,
  type IamRegistrations,
  parseIamRegistrationConfig,
} from './iamRegistrationConfig';

const log = createDebug('naturali-engine:iam:registrations');

export const IAM_REGISTRATIONS_CONFIG_ENV = 'IAM_REGISTRATIONS_CONFIG';

const NO_REGISTRATIONS: IamRegistrations = { types: [], modules: [] };

/** Per registered module, its action names; where each is checked is the registry's. */
const registered = new Map<
  string,
  { actions: ReadonlySet<string>; organizationActions: ReadonlySet<string> }
>();

let deployment: readonly CatalogModule[] | null = null;

/**
 * Every action a policy may name: the built-in modules, the built-in
 * organization actions and every registered module's actions. The same list
 * until a registration changes, so the catalog built from it is kept.
 */
export const deploymentModules = (): readonly CatalogModule[] => {
  if (deployment) return deployment;
  const modules = new Map<string, CatalogAction[]>();
  const add = (action: string): CatalogAction[] => {
    const module = action.split(':')[0];
    const actions = modules.get(module) ?? [];
    modules.set(module, actions);
    return actions;
  };
  for (const builtIn of listBuiltInCatalogModules()) {
    modules.set(builtIn.module, [...builtIn.actions]);
  }
  for (const action of listBuiltInGroupActions()) add(action).push({ action });
  for (const [module, registration] of registered) {
    if (!modules.has(module)) modules.set(module, []);
    for (const action of [
      ...registration.actions,
      ...registration.organizationActions,
    ]) {
      add(action).push({ action });
    }
  }
  deployment = [...modules].map(([module, actions]) => {
    return { module, actions };
  });
  return deployment;
};

/**
 * Registers the file's types in the SRN registry, whose collision rule refuses
 * one naming a built-in or registered type, then each module's actions on
 * registry types.
 */
export const registerIamRegistrations = (args: {
  registrations: IamRegistrations;
}): void => {
  const { types, modules } = args.registrations;
  registerSrnTypes({ registrant: PLATFORM, types });
  for (const registration of modules) {
    declareSrnTypeActions({
      module: registration.module,
      checkedOn: registration.resourceTypes,
      groupActions: new Map(
        [...registration.organizationActions].map(([action, declared]) => {
          return [action, declared.resourceTypes];
        })
      ),
    });
    registered.set(registration.module, {
      actions: new Set(registration.actions.keys()),
      organizationActions: new Set(registration.organizationActions.keys()),
    });
  }
  deployment = null;
};

/** Exists for tests, which must not leak a registry mutation into another file. */
export const unregisterIamRegistrations = (args: {
  modules: readonly string[];
  types: readonly string[];
}): void => {
  retractSrnTypeActions({ modules: args.modules });
  for (const module of args.modules) registered.delete(module);
  unregisterSrnTypes({ types: args.types });
  deployment = null;
};

/** Whether a registered module declares `action` exactly, on a project. */
export const isRegisteredIamAction = (action: string): boolean => {
  return registered.get(action.split(':')[0])?.actions.has(action) ?? false;
};

/**
 * The project types `action` is checked on, built-in or registered;
 * `undefined` when it is no action. Every reader of where a project action is
 * checked asks here.
 */
export const findActionResourceTypes = (
  action: string
): { registered: boolean; types: ReadonlySet<string> } | undefined => {
  const isRegistered = isRegisteredIamAction(action);
  if (!isRegistered && !listAllActions().has(action)) return undefined;
  return {
    registered: isRegistered,
    types: new Set(listModuleCheckedTypes(action.split(':')[0])),
  };
};

/**
 * The organization types `action` is checked on, built-in or registered;
 * `undefined` when it is no organization action. Every reader of which
 * actions are organization actions asks here.
 */
export const findOrganizationActionResourceTypes = (
  action: string
): ReadonlySet<string> | undefined => {
  const types = listGroupActionCheckedTypes(action);
  return types.length > 0 ? new Set(types) : undefined;
};

/** Every organization action, as the actions of a policy statement. */
export const listOrganizationActionPatterns = (): string[] => {
  return [
    'organizations:*',
    ...[...registered.values()].flatMap((registration) => {
      return [...registration.organizationActions];
    }),
  ];
};

/** The parsed `IAM_REGISTRATIONS_CONFIG` file, or `null` when none is named. */
export const readIamRegistrationFile = (args: {
  env: Record<string, string | undefined>;
}): { config: unknown; source: string } | null => {
  const source = args.env[IAM_REGISTRATIONS_CONFIG_ENV];
  if (!source) return null;
  try {
    return { config: JSON.parse(fs.readFileSync(source, 'utf-8')), source };
  } catch (error) {
    throw new Error(
      `Could not load IAM registrations config (${source}): ${
        error instanceof Error ? error.message : String(error)
      }`,
      { cause: error }
    );
  }
};

const registrationsIn = (file: {
  config: unknown;
  source: string;
}): IamRegistrations => {
  const registrations = parseIamRegistrationConfig(file);
  log(
    'registered %d SRN type(s) and %d IAM module(s): %s',
    registrations.types.length,
    registrations.modules.length,
    registrations.modules
      .map((registration) => {
        return registration.module;
      })
      .join(', ')
  );
  return registrations;
};

export const loadIamRegistrationConfig = (args: {
  env: Record<string, string | undefined>;
}): IamRegistrations => {
  const file = readIamRegistrationFile(args);
  return file ? registrationsIn(file) : NO_REGISTRATIONS;
};

/**
 * Called once at boot: registers the file's types and modules and declares
 * its `denial_codes`. Any problem throws, which fails the boot.
 */
export const initIamRegistrations = (): void => {
  const file = readIamRegistrationFile({ env: process.env });
  registerIamRegistrations({
    registrations: file ? registrationsIn(file) : NO_REGISTRATIONS,
  });
  declareDenialCodes({ codes: file ? parseDenialCodes(file) : new Map() });
};
