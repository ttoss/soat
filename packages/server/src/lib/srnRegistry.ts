/**
 * The one registry of SRN types, serving IAM, formations and events: where
 * each type may sit, how many of it a parent holds, who owns it, whether it
 * carries tags, and what a share link of it carries.
 */
import { type ParsedSrn, PATH_TYPE } from './srn';

/**
 * `collection`: items under their type (`agent/<id>`); `singleton`: the type
 * alone names the one resource (`usage`); `collection_only`: the type alone
 * names a collection whose items are never named.
 */
export type SrnCardinality = 'collection' | 'singleton' | 'collection_only';

/** The platform owns a type unless a product qualifies it (`devanity.report`). */
export const PLATFORM = 'platform';

export type SrnTypeDefinition = {
  /** Types it may sit under; `null` is the top level. */
  parents: readonly (string | null)[];
  cardinality: SrnCardinality;
  owner: string;
  tagged: boolean;
  /** For a shareable type, the actions an accepted share link carries. */
  shareActions?: readonly string[];
  /** Built-in modules whose actions a project checks on it; on `project`, the whole project. */
  checkedBy?: readonly string[];
  /** Built-in organization actions checked on it; on `organization`, the whole group. */
  groupActions?: readonly string[];
};

type TypeExtras = Partial<Omit<SrnTypeDefinition, 'parents'>>;

const def = (
  parents: readonly (string | null)[],
  extra: TypeExtras = {}
): SrnTypeDefinition => {
  return {
    parents,
    cardinality: 'collection',
    owner: PLATFORM,
    tagged: false,
    ...extra,
  };
};

const TOP = [null] as const;
const PROJECT = ['project'] as const;
const GROUP = ['organization'] as const;

/** A project type whose actions one built-in module checks. */
const flat = (module: string, extra: TypeExtras = {}): SrnTypeDefinition => {
  return def(PROJECT, { checkedBy: [module], ...extra });
};

const groupActions = (...operations: string[]): string[] => {
  return operations.map((operation) => {
    return `organizations:${operation}`;
  });
};

export const BUILT_IN_SRN_TYPES: Readonly<Record<string, SrnTypeDefinition>> = {
  user: def(TOP),
  price_book: def([null, 'project'], { checkedBy: ['projects'] }),
  price: def(['price_book', 'ai_provider']),
  project: def(TOP, { checkedBy: ['projects'] }),
  organization: def(TOP, {
    groupActions: groupActions(
      'GetOrganization',
      'UpdateOrganization',
      'ListProjects',
      'CreateProject'
    ),
  }),
  model: def(TOP),
  audit: def([null, 'project'], { checkedBy: ['audit'] }),
  policy: def([null, 'organization', 'project'], {
    checkedBy: ['policies'],
    groupActions: groupActions(
      'ListPolicies',
      'CreatePolicy',
      'GetPolicy',
      'UpdatePolicy',
      'DeletePolicy'
    ),
  }),
  api_key: def(['organization', 'project', 'user'], {
    checkedBy: ['api-keys'],
    groupActions: groupActions(
      'ListApiKeys',
      'CreateApiKey',
      'GetApiKey',
      'UpdateApiKey',
      'RotateApiKey',
      'RevokeApiKey'
    ),
  }),
  usage: def(['organization', 'project'], {
    cardinality: 'singleton',
    checkedBy: ['usage'],
    groupActions: groupActions('GetUsage'),
  }),
  member: def(GROUP, {
    groupActions: groupActions(
      'ListMembers',
      'AddMember',
      'UpdateMember',
      'RemoveMember'
    ),
  }),
  statement: def(GROUP, {
    groupActions: groupActions('ListStatements', 'GetStatement'),
  }),
  project_transfer: def(PROJECT, { cardinality: 'singleton' }),
  activity: flat('activity', { cardinality: 'collection_only' }),
  embedding: flat('embeddings', { cardinality: 'collection_only' }),
  iam_token: flat('iam', { cardinality: 'collection_only' }),
  iam_principal: flat('iam', { cardinality: 'collection_only' }),
  actor_sign_in_code: def(PROJECT, { cardinality: 'collection_only' }),
  approval: flat('approvals'),
  chain: flat('chains'),
  chat: flat('chats'),
  collection: flat('collections'),
  dataset: flat('evaluations'),
  decider: flat('deciders'),
  decision: flat('deciders'),
  eval: flat('evaluations'),
  exception: flat('exceptions'),
  formation: flat('formations'),
  generation: flat('generations'),
  guardrail: flat('guardrails'),
  ingestion_rule: flat('ingestion-rules'),
  metadata_schema: flat('metadata-schemas'),
  model_route: flat('model-routes'),
  oauth_client: flat('oauth-clients'),
  oauth_connection: flat('oauth-connections'),
  orchestration: flat('orchestrations'),
  playbook: flat('playbooks'),
  quota: flat('quotas'),
  received_share: def(PROJECT, { checkedBy: ['shares'] }),
  secret: flat('secrets'),
  share: flat('shares'),
  trace: flat('traces'),
  trigger: flat('triggers'),
  usage_threshold: def(PROJECT),
  webhook: flat('webhooks'),
  workflow: flat('workflows'),
  actor: flat('actors', { tagged: true }),
  conversation: flat('conversations', { tagged: true }),
  document: def(PROJECT, {
    tagged: true,
    checkedBy: ['documents', 'knowledge'],
  }),
  file: flat('files', { tagged: true }),
  memory_store: def(PROJECT, {
    tagged: true,
    checkedBy: ['knowledge', 'memories'],
  }),
  memory: def(['memory_store'], {
    tagged: true,
    checkedBy: ['knowledge', 'memories'],
  }),
  memory_rule: def(['memory_store'], { checkedBy: ['memories'] }),
  collection_item: def(['collection'], {
    tagged: true,
    checkedBy: ['collections'],
  }),
  dataset_item: def(['dataset'], { checkedBy: ['evaluations'] }),
  orchestration_run: def(['orchestration'], { checkedBy: ['orchestrations'] }),
  eval_run: def(['eval'], { checkedBy: ['evaluations'] }),
  trigger_firing: def(['trigger'], { checkedBy: ['triggers'] }),
  task: def(['workflow'], { checkedBy: ['tasks'] }),
  playbook_case: def(['playbook'], { checkedBy: ['playbooks'] }),
  session: def(['agent'], { tagged: true, checkedBy: ['agents'] }),
  tool: flat('tools', { shareActions: ['tools:CallTool', 'tools:GetTool'] }),
  agent: flat('agents', {
    shareActions: [
      'agents:CreateAgentGeneration',
      'agents:GetAgent',
      'agents:CreateSession',
    ],
  }),
  ai_provider: flat('ai-providers', {
    shareActions: ['ai-providers:UseAiProvider', 'ai-providers:GetAiProvider'],
  }),
};

/** The type a check on a root name alone is answered on: the whole project or organization. */
export const WHOLE_ROOT = '*';

/**
 * Built-in modules whose actions no project name carries, and why; every
 * other built-in module is in some type's `checkedBy`.
 */
export const MODULES_CHECKED_OFF_PROJECT: Readonly<Record<string, string>> = {
  organizations:
    'checked on the organization, srn:organization/<organization_id>/..., or an admin role gate',
  users: 'an admin role gate, not a policy',
};

/** A deployment's type registration, as its configuration states it. */
export type SrnTypeRegistration = {
  type: string;
  parents: readonly (string | null)[];
  cardinality?: SrnCardinality;
  tagged?: boolean;
  shareActions?: readonly string[];
  /** Takes a built-in type over instead of colliding with it. */
  overridesBuiltin?: boolean;
};

const registered = new Map<string, SrnTypeDefinition>();

/** Per type, what deployment modules declared on it: `checkedBy` and `groupActions` entries. */
const declared = new Map<
  string,
  { checkedBy: string[]; groupActions: string[] }
>();

const ownerOf = (args: { type: string; registrant: string }): string => {
  const dot = args.type.indexOf('.');
  if (dot === -1) return PLATFORM;
  const product = args.type.slice(0, dot);
  if (product !== args.registrant) {
    throw new Error(
      `only '${product}' qualifies '${args.type}'; '${args.registrant}' may not`
    );
  }
  return product;
};

/**
 * Registers a deployment's types. A type naming an existing one is refused
 * unless it overrides a built-in explicitly; a platform registrant's types
 * are unqualified.
 */
export const registerSrnTypes = (args: {
  registrant: string;
  types: readonly SrnTypeRegistration[];
}): void => {
  const staged = new Map<string, SrnTypeDefinition>();
  for (const registration of args.types) {
    const { type } = registration;
    if (type === PATH_TYPE)
      throw new Error(`'${PATH_TYPE}' is a reserved type`);
    const builtIn = type in BUILT_IN_SRN_TYPES;
    if (builtIn !== Boolean(registration.overridesBuiltin)) {
      throw new Error(
        builtIn
          ? `type '${type}' is built in; declare actions on it or override it explicitly`
          : `type '${type}' overrides no built-in type`
      );
    }
    if (registered.has(type) || staged.has(type)) {
      throw new Error(`type '${type}' is already registered`);
    }
    staged.set(type, {
      parents: registration.parents,
      cardinality: registration.cardinality ?? 'collection',
      owner: ownerOf({ type, registrant: args.registrant }),
      tagged: registration.tagged ?? false,
      shareActions: registration.shareActions,
    });
  }
  for (const [type, definition] of staged) registered.set(type, definition);
};

export const unregisterSrnTypes = (args: { types: readonly string[] }) => {
  for (const type of args.types) registered.delete(type);
};

export const findSrnType = (type: string): SrnTypeDefinition | undefined => {
  const definition = registered.get(type) ?? BUILT_IN_SRN_TYPES[type];
  const extra = declared.get(type);
  if (!definition || !extra) return definition;
  return {
    ...definition,
    checkedBy: [...(definition.checkedBy ?? []), ...extra.checkedBy],
    groupActions: [...(definition.groupActions ?? []), ...extra.groupActions],
  };
};

const listSrnTypes = (): string[] => {
  return [
    ...new Set([...Object.keys(BUILT_IN_SRN_TYPES), ...registered.keys()]),
  ];
};

const declaredOn = (type: string) => {
  const entry = declared.get(type) ?? { checkedBy: [], groupActions: [] };
  declared.set(type, entry);
  return entry;
};

const sitsUnderOrganization = (args: {
  type: string;
  seen: Set<string>;
}): boolean => {
  if (args.type === 'organization') return true;
  if (args.seen.has(args.type)) return false;
  args.seen.add(args.type);
  return (findSrnType(args.type)?.parents ?? []).some((parent) => {
    return (
      parent !== null &&
      sitsUnderOrganization({ type: parent, seen: args.seen })
    );
  });
};

/** Why no organization SRN names `type`, so no organization action is checked on it; `null` when one does. */
export const organizationPlacementError = (type: string): string | null => {
  if (!findSrnType(type)) return `type '${type}' is not registered`;
  return sitsUnderOrganization({ type, seen: new Set() })
    ? null
    : `type '${type}' does not sit under an organization`;
};

/**
 * Declares a deployment module's actions on registry types: its project
 * actions are checked on `checkedOn`, each organization action on its types
 * (`*` the whole organization). A type the registry lacks, or an organization
 * action's type no organization SRN names, is refused.
 */
export const declareSrnTypeActions = (args: {
  module: string;
  checkedOn: Iterable<string>;
  groupActions: ReadonlyMap<string, Iterable<string>>;
}): void => {
  const checkedOn = [...args.checkedOn];
  const groupChecks = [...args.groupActions].flatMap(([action, types]) => {
    return [...types].map((type) => {
      return { action, type: type === WHOLE_ROOT ? 'organization' : type };
    });
  });
  for (const type of checkedOn) {
    if (!findSrnType(type)) throw new Error(`type '${type}' is not registered`);
  }
  for (const { type } of groupChecks) {
    const error = organizationPlacementError(type);
    if (error) throw new Error(error);
  }
  for (const type of checkedOn) declaredOn(type).checkedBy.push(args.module);
  for (const { action, type } of groupChecks) {
    declaredOn(type).groupActions.push(action);
  }
};

/** Withdraws what `declareSrnTypeActions` declared for these modules. */
export const retractSrnTypeActions = (args: { modules: readonly string[] }) => {
  const ofModule = (name: string) => {
    return args.modules.includes(name.split(':')[0]);
  };
  for (const [type, entry] of declared) {
    entry.checkedBy = entry.checkedBy.filter((module) => {
      return !ofModule(module);
    });
    entry.groupActions = entry.groupActions.filter((action) => {
      return !ofModule(action);
    });
    if (entry.checkedBy.length + entry.groupActions.length === 0) {
      declared.delete(type);
    }
  }
};

/** Every type a share may carry to another project, built in or registered. */
export const listShareableSrnTypes = (): string[] => {
  return [
    ...new Set([...Object.keys(BUILT_IN_SRN_TYPES), ...registered.keys()]),
  ].filter((type) => {
    return findSrnType(type)?.shareActions !== undefined;
  });
};

const typesWhere = (args: {
  root: string;
  holds: (definition: SrnTypeDefinition) => boolean;
}): string[] => {
  return listSrnTypes()
    .filter((type) => {
      const definition = findSrnType(type);
      return definition !== undefined && args.holds(definition);
    })
    .map((type) => {
      return type === args.root ? WHOLE_ROOT : type;
    });
};

/** The types a project checks a module's actions on, built-in or registered; empty for none. */
export const listModuleCheckedTypes = (module: string): string[] => {
  return typesWhere({
    root: 'project',
    holds: (definition) => {
      return definition.checkedBy?.includes(module) ?? false;
    },
  });
};

/** The types an organization action is checked on, built-in or registered; empty for none. */
export const listGroupActionCheckedTypes = (action: string): string[] => {
  return typesWhere({
    root: 'organization',
    holds: (definition) => {
      return definition.groupActions?.includes(action) ?? false;
    },
  });
};

/** Every built-in organization action. */
export const listBuiltInGroupActions = (): string[] => {
  return [
    ...new Set(
      Object.values(BUILT_IN_SRN_TYPES).flatMap((definition) => {
        return definition.groupActions ?? [];
      })
    ),
  ];
};

/** Every type a built-in organization action is checked on below the organization itself. */
export const listBuiltInGroupTypes = (): string[] => {
  return Object.entries(BUILT_IN_SRN_TYPES)
    .filter(([type, definition]) => {
      return (
        type !== 'organization' && (definition.groupActions?.length ?? 0) > 0
      );
    })
    .map(([type]) => {
      return type;
    });
};

const stepError = (args: {
  type: string;
  parent: string | null;
  hasId: boolean;
}): string | null => {
  const definition = findSrnType(args.type);
  if (!definition) return `type '${args.type}' is not registered`;
  if (!definition.parents.includes(args.parent)) {
    return `type '${args.type}' does not sit under ${args.parent ?? 'the top level'}`;
  }
  if (args.hasId && definition.cardinality !== 'collection') {
    return `type '${args.type}' is a ${definition.cardinality}; it takes no id`;
  }
  return null;
};

/** Checks a parsed name's placement against the registry; `null` when it holds. */
export const srnPlacementError = (parsed: ParsedSrn): string | null => {
  if (parsed.kind === 'alias') return null;
  let parent: string | null = null;
  for (const step of parsed.steps) {
    const error = stepError({
      type: step.type,
      parent,
      hasId: step.id !== undefined,
    });
    if (error) return error;
    parent = step.type;
  }
  return null;
};
