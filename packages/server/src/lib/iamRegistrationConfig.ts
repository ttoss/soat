/**
 * The IAM registrations file's `types` and `modules`, parsed and validated:
 * every problem throws, which fails the boot.
 */
import { parseIamTypeRegistrations } from './iamTypeRegistrations';
import { isObjectRecord } from './openapiSchemaFields';
import { listModuleNames } from './permissionCatalog';
import { isSrnTypeName } from './srn';
import {
  findSrnType,
  listBuiltInGroupTypes,
  type SrnTypeRegistration,
  WHOLE_ROOT,
} from './srnRegistry';

const MODULE_PATTERN = /^[a-z][a-z0-9-]*$/;
const OPERATION_PATTERN = /^[A-Z][A-Za-z0-9]*$/;

export type IamProjectGroupAction = {
  /** Types on `srn:project_group/<project_group_id>/<type>/<id|*>`; `*` is the whole project group. */
  resourceTypes: ReadonlySet<string>;
  description: string;
};

/** A module as the file declares it, before the registry holds its types. */
export type IamModuleRegistration = {
  module: string;
  /** Registry types its project actions are checked on. */
  resourceTypes: ReadonlySet<string>;
  /** Action → description, each checked on a project's SRN. */
  actions: ReadonlyMap<string, string>;
  /** Action → what it is checked on, a project group's SRN. */
  projectGroupActions: ReadonlyMap<string, IamProjectGroupAction>;
};

/** The file's `types`, registered in the SRN registry, and its `modules`. */
export type IamRegistrations = {
  types: SrnTypeRegistration[];
  modules: IamModuleRegistration[];
};

const BUILT_IN_PROJECT_GROUP_TYPES: ReadonlySet<string> = new Set(
  listBuiltInGroupTypes()
);

const fail = (args: { source: string; message: string }): never => {
  throw new Error(
    `Invalid IAM registrations config (${args.source}): ${args.message}`
  );
};

/** Why `type` names no type the registry or the file's `types` holds; `null` when it does. */
const unknownTypeRefusal = (args: {
  type: unknown;
  declaredTypes: ReadonlySet<string>;
}): string | null => {
  const { type } = args;
  if (
    typeof type !== 'string' ||
    !isSrnTypeName({ value: type, qualified: true })
  ) {
    return `resource type '${String(type)}' must be an SRN type name`;
  }
  if (findSrnType(type) || args.declaredTypes.has(type)) return null;
  return `resource type '${type}' is no SRN type; declare it in \`types\``;
};

const parseResourceTypes = (args: {
  value: unknown;
  claimed: Map<string, string>;
  declaredTypes: ReadonlySet<string>;
  module: string;
  source: string;
  at: string;
}): Set<string> => {
  const { value, claimed, module, source, at } = args;
  if (!Array.isArray(value) || value.length === 0) {
    return fail({
      source,
      message: `${at}\`resource_types\` must be a non-empty array`,
    });
  }
  const parsed = new Set<string>();
  for (const type of value) {
    const refusal = unknownTypeRefusal({
      type,
      declaredTypes: args.declaredTypes,
    });
    if (refusal) return fail({ source, message: `${at}${refusal}` });
    const owner = claimed.get(type);
    if (owner !== undefined) {
      return fail({
        source,
        message: `${at}resource type '${type}' is already registered by '${owner}'`,
      });
    }
    claimed.set(type, module);
    parsed.add(type);
  }
  return parsed;
};

/** The action when it is `<module>:<Operation>`, else `undefined`. */
const readModuleAction = (args: {
  action: unknown;
  module: string;
}): string | undefined => {
  if (typeof args.action !== 'string') return undefined;
  const [prefix, operation, ...rest] = args.action.split(':');
  const valid =
    prefix === args.module &&
    rest.length === 0 &&
    OPERATION_PATTERN.test(operation ?? '');
  return valid ? args.action : undefined;
};

/** The entry's action, refused unless it is `<module>:<Operation>` declared once. */
const readDeclaredAction = (args: {
  entry: unknown;
  module: string;
  declared: Set<string>;
  source: string;
  at: string;
}): string => {
  const { entry, module, declared, source, at } = args;
  const raw = isObjectRecord(entry) ? entry.action : undefined;
  const action = readModuleAction({ action: raw, module });
  if (action === undefined) {
    return fail({
      source,
      message: `${at}action '${String(raw)}' must be ${module}:<Operation>`,
    });
  }
  if (declared.has(action)) {
    return fail({
      source,
      message: `${at}action '${action}' is declared more than once`,
    });
  }
  declared.add(action);
  return action;
};

const descriptionOf = (entry: unknown): string => {
  const description = isObjectRecord(entry) ? entry.description : undefined;
  return typeof description === 'string' ? description : '';
};

const parseActions = (args: {
  value: unknown;
  module: string;
  declared: Set<string>;
  source: string;
  at: string;
}): Map<string, string> => {
  const { value, module, declared, source, at } = args;
  if (!Array.isArray(value) || value.length === 0) {
    return fail({
      source,
      message: `${at}\`actions\` must be a non-empty array`,
    });
  }
  const parsed = new Map<string, string>();
  for (const entry of value) {
    const action = readDeclaredAction({ entry, module, declared, source, at });
    parsed.set(action, descriptionOf(entry));
  }
  return parsed;
};

/**
 * Why `type` cannot be a registered project group type: a built-in project
 * group type stays the built-in actions', and each other type belongs to one
 * module. `null` when it can.
 */
const projectGroupTypeRefusal = (args: {
  type: unknown;
  claimed: ReadonlyMap<string, string>;
  declaredTypes: ReadonlySet<string>;
  module: string;
}): string | null => {
  const { type, claimed, module } = args;
  if (type === WHOLE_ROOT) return null;
  const unknown = unknownTypeRefusal(args);
  if (unknown) return unknown;
  const name = String(type);
  if (BUILT_IN_PROJECT_GROUP_TYPES.has(name)) {
    return `resource type '${name}' is a built-in project group type`;
  }
  const owner = claimed.get(name);
  if (owner !== undefined && owner !== module) {
    return `project group resource type '${name}' is already registered by '${owner}'`;
  }
  return null;
};

const parseProjectGroupTypes = (args: {
  value: unknown;
  claimed: Map<string, string>;
  declaredTypes: ReadonlySet<string>;
  module: string;
  source: string;
  at: string;
}): Set<string> => {
  const { value, claimed, module, source, at } = args;
  if (!Array.isArray(value) || value.length === 0) {
    return fail({
      source,
      message: `${at}\`resource_types\` must be a non-empty array`,
    });
  }
  const parsed = new Set<string>();
  for (const type of value) {
    const refusal = projectGroupTypeRefusal({
      type,
      claimed,
      declaredTypes: args.declaredTypes,
      module,
    });
    if (refusal) return fail({ source, message: `${at}${refusal}` });
    claimed.set(String(type), module);
    parsed.add(String(type));
  }
  return parsed;
};

const parseProjectGroupActions = (args: {
  value: unknown;
  module: string;
  declared: Set<string>;
  declaredTypes: ReadonlySet<string>;
  claimed: Map<string, string>;
  source: string;
  at: string;
}): Map<string, IamProjectGroupAction> => {
  const { value, module, source, at } = args;
  if (!Array.isArray(value) || value.length === 0) {
    return fail({
      source,
      message: `${at}\`project_group_actions\` must be a non-empty array`,
    });
  }
  const parsed = new Map<string, IamProjectGroupAction>();
  for (const entry of value) {
    const action = readDeclaredAction({ ...args, entry });
    const resourceTypes = parseProjectGroupTypes({
      value: isObjectRecord(entry) ? entry.resource_types : undefined,
      claimed: args.claimed,
      declaredTypes: args.declaredTypes,
      module,
      source,
      at: `${at}action '${action}': `,
    });
    parsed.set(action, { resourceTypes, description: descriptionOf(entry) });
  }
  return parsed;
};

/** A module declares project actions, project group actions, or both. */
const parseModuleScopes = (args: {
  record: Record<string, unknown>;
  module: string;
  claimedTypes: Map<string, string>;
  claimedGroupTypes: Map<string, string>;
  declaredTypes: ReadonlySet<string>;
  source: string;
  at: string;
}): Omit<IamModuleRegistration, 'module'> => {
  const { record, module, declaredTypes, source, at } = args;
  const declared = new Set<string>();
  const onProject =
    record.actions !== undefined || record.resource_types !== undefined;
  const onProjectGroup = record.project_group_actions !== undefined;
  if (!onProject && !onProjectGroup) {
    return fail({
      source,
      message: `${at}module '${module}' must declare \`actions\` or \`project_group_actions\``,
    });
  }
  return {
    resourceTypes: onProject
      ? parseResourceTypes({
          value: record.resource_types,
          claimed: args.claimedTypes,
          declaredTypes,
          module,
          source,
          at,
        })
      : new Set(),
    actions: onProject
      ? parseActions({ value: record.actions, module, declared, source, at })
      : new Map(),
    projectGroupActions: onProjectGroup
      ? parseProjectGroupActions({
          value: record.project_group_actions,
          module,
          declared,
          declaredTypes,
          claimed: args.claimedGroupTypes,
          source,
          at,
        })
      : new Map(),
  };
};

const parseModules = (args: {
  modules: unknown[];
  declaredTypes: ReadonlySet<string>;
  source: string;
}): IamModuleRegistration[] => {
  const { declaredTypes, source } = args;
  const builtIn = listModuleNames();
  const claimedTypes = new Map<string, string>();
  const claimedGroupTypes = new Map<string, string>();
  const seen = new Set<string>();
  return args.modules.map((entry, index) => {
    const at = `modules[${index}]: `;
    const module = isObjectRecord(entry) ? entry.module : undefined;
    if (typeof module !== 'string' || !MODULE_PATTERN.test(module)) {
      return fail({
        source,
        message: `${at}\`module\` must match ${MODULE_PATTERN.source}`,
      });
    }
    if (builtIn.has(module) || seen.has(module)) {
      return fail({
        source,
        message: `${at}module '${module}' is already ${builtIn.has(module) ? 'a built-in module' : 'declared'}`,
      });
    }
    seen.add(module);
    return {
      module,
      ...parseModuleScopes({
        record: isObjectRecord(entry) ? entry : {},
        module,
        claimedTypes,
        claimedGroupTypes,
        declaredTypes,
        source,
        at,
      }),
    };
  });
};

/**
 * Parses and validates a registration file's contents. A module may not share
 * a built-in module's name: its `module:*` would then grant runtime actions.
 * Each type a module names is one the registry holds or `types` declares.
 */
export const parseIamRegistrationConfig = (args: {
  config: unknown;
  source: string;
}): IamRegistrations => {
  const { config, source } = args;
  if (!isObjectRecord(config) || !Array.isArray(config.modules)) {
    return fail({ source, message: '`modules` must be an array' });
  }
  const types = parseIamTypeRegistrations({ value: config.types, source });
  const declaredTypes = new Set(
    types.map(({ type }) => {
      return type;
    })
  );
  return {
    types,
    modules: parseModules({ modules: config.modules, declaredTypes, source }),
  };
};
