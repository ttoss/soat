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
};

const def = (
  parents: readonly (string | null)[],
  extra: Partial<Omit<SrnTypeDefinition, 'parents'>> = {}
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

const FLAT_PROJECT_TYPES = [
  'approval',
  'chain',
  'chat',
  'collection',
  'dataset',
  'decider',
  'decision',
  'eval',
  'exception',
  'formation',
  'generation',
  'guardrail',
  'ingestion_rule',
  'metadata_schema',
  'model_route',
  'oauth_client',
  'oauth_connection',
  'orchestration',
  'playbook',
  'quota',
  'received_share',
  'secret',
  'share',
  'trace',
  'trigger',
  'usage_threshold',
  'webhook',
  'workflow',
] as const;

const TAGGED_PROJECT_TYPES = [
  'actor',
  'conversation',
  'document',
  'file',
  'session',
] as const;

export const BUILT_IN_SRN_TYPES: Readonly<Record<string, SrnTypeDefinition>> = {
  user: def(TOP),
  price_book: def(TOP),
  price: def(['price_book', 'ai_provider']),
  project: def(TOP),
  project_group: def(TOP),
  model: def(TOP),
  audit: def([null, 'project']),
  policy: def([null, 'project_group', 'project']),
  api_key: def(['project_group', 'project', 'user']),
  usage: def(['project_group', 'project'], { cardinality: 'singleton' }),
  project_transfer: def(PROJECT, { cardinality: 'singleton' }),
  activity: def(PROJECT, { cardinality: 'collection_only' }),
  embedding: def(PROJECT, { cardinality: 'collection_only' }),
  iam_token: def(PROJECT, { cardinality: 'collection_only' }),
  iam_principal: def(PROJECT, { cardinality: 'collection_only' }),
  actor_sign_in_code: def(PROJECT, { cardinality: 'collection_only' }),
  ...Object.fromEntries(
    FLAT_PROJECT_TYPES.map((t) => {
      return [t, def(PROJECT)];
    })
  ),
  ...Object.fromEntries(
    TAGGED_PROJECT_TYPES.map((t) => {
      return [t, def(PROJECT, { tagged: true })];
    })
  ),
  memory_store: def(PROJECT, { tagged: true }),
  memory: def(['memory_store'], { tagged: true }),
  memory_rule: def(['memory_store']),
  collection_item: def(['collection'], { tagged: true }),
  dataset_item: def(['dataset']),
  orchestration_run: def(['orchestration']),
  eval_run: def(['eval']),
  trigger_firing: def(['trigger']),
  task: def(['workflow']),
  playbook_case: def(['playbook']),
  tool: def(PROJECT, { shareActions: ['tools:CallTool', 'tools:GetTool'] }),
  agent: def(PROJECT, {
    shareActions: [
      'agents:CreateAgentGeneration',
      'agents:GetAgent',
      'agents:CreateSession',
    ],
  }),
  ai_provider: def(PROJECT, {
    shareActions: ['ai-providers:UseAiProvider', 'ai-providers:GetAiProvider'],
  }),
};

/** Stored names' old types and the type each becomes. */
export const SRN_TYPE_RENAMES: Readonly<Record<string, string>> = {
  aiProvider: 'ai_provider',
  apiKey: 'api_key',
  ingestionRule: 'ingestion_rule',
  triggerFiring: 'trigger_firing',
  account_statement: 'statement',
  project_usage: 'usage',
  account_usage: 'usage',
  naturali_ai_provider: 'ai_provider',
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
  return registered.get(type) ?? BUILT_IN_SRN_TYPES[type];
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
