/**
 * How a share of each shareable type loads what it carries. A type is
 * shareable iff its registry entry (`srnRegistry.ts`) has `shareActions`;
 * adding one is that entry, a loader here, and `countAcceptedShares` /
 * `revokeResourceShares` (`shareLifecycle.ts`) in its module's delete.
 */
import { db } from '../db';
import { type ErrorCode, notFound } from '../errors';
import { inlineBindingSecretIds, toolSecretIds } from './secretUse';
import { findSrnType, listShareableSrnTypes } from './srnRegistry';
import { assertWriterHolds, type Writer } from './writerRule';

/** The fields of a shared resource a grantee may see — never its internals. */
export type ShareProjection = Record<string, unknown>;

type ShareableType = {
  /** The actions a share of this type may grant, within its `shareActions`. */
  actions: readonly string[];
  /** The `400` a missing resource answers at create. */
  notFoundCode: ErrorCode;
  /** The secrets a grantee's call sends, `[]` when the resource is gone. */
  secretIds: (args: { projectId: number; id: string }) => Promise<string[]>;
  /** Loads the resource in its own project, or `null` when it is gone. */
  findProjection: (args: {
    projectId: number;
    id: string;
  }) => Promise<ShareProjection | null>;
};

const SHARE_LOADERS: Readonly<Record<string, ShareableType>> = {
  // Never `execute`, `auth`, headers or `output_mapping`: they carry the
  // publisher's endpoint and credentials.
  tool: {
    actions: ['tools:CallTool'],
    notFoundCode: 'TOOL_NOT_FOUND',
    secretIds: async ({ projectId, id }) => {
      const tool = await db.Tool.findOne({
        where: { publicId: id, projectId },
        attributes: ['execute', 'mcp', 'pipeline'],
      });
      return tool ? toolSecretIds(tool) : [];
    },
    findProjection: async ({ projectId, id }) => {
      const tool = await db.Tool.findOne({
        where: { publicId: id, projectId },
        attributes: ['publicId', 'name', 'description', 'parameters'],
      });
      if (!tool) return null;
      return {
        id: tool.publicId,
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      };
    },
  },
  // Never the instructions, provider or tools.
  agent: {
    actions: ['agents:CreateAgentGeneration'],
    notFoundCode: 'AGENT_NOT_FOUND',
    secretIds: async ({ projectId, id }) => {
      const agent = await db.Agent.findOne({
        where: { publicId: id, projectId },
        attributes: ['toolBindings'],
      });
      return agent ? inlineBindingSecretIds(agent.toolBindings) : [];
    },
    findProjection: async ({ projectId, id }) => {
      const agent = await db.Agent.findOne({
        where: { publicId: id, projectId },
        attributes: ['publicId', 'name'],
      });
      if (!agent) return null;
      return { id: agent.publicId, name: agent.name };
    },
  },
  // Never the credential, `base_url`, `config` or prices: a grantee only
  // generates through it.
  ai_provider: {
    actions: ['ai-providers:UseAiProvider'],
    notFoundCode: 'AI_PROVIDER_NOT_FOUND',
    secretIds: async ({ projectId, id }) => {
      const provider = await db.AiProvider.findOne({
        where: { publicId: id, projectId },
        attributes: ['secretId'],
        include: [{ model: db.Secret, as: 'secret', attributes: ['publicId'] }],
      });
      return provider?.secret ? [provider.secret.publicId] : [];
    },
    findProjection: async ({ projectId, id }) => {
      const provider = await db.AiProvider.findOne({
        where: { publicId: id, projectId },
        attributes: [
          'publicId',
          'name',
          'provider',
          'defaultModel',
          'modelAliases',
          'modelInputModalities',
          'modelInputLimits',
        ],
      });
      if (!provider) return null;
      return {
        id: provider.publicId,
        name: provider.name,
        provider: provider.provider,
        default_model: provider.defaultModel,
        model_alias_names: Object.keys(provider.modelAliases ?? {}),
        // What a grantee may send each model.
        model_input_modalities: provider.modelInputModalities ?? {},
        model_input_limits: provider.modelInputLimits ?? {},
      };
    },
  },
};

/**
 * At load only built-in types are registered: each shareable one has a
 * loader, and each loader grants within its type's `shareActions`.
 */
const assertLoadersMatchRegistry = (): void => {
  const shareable = listShareableSrnTypes();
  const types = new Set([...shareable, ...Object.keys(SHARE_LOADERS)]);
  for (const type of types) {
    const loader = Object.hasOwn(SHARE_LOADERS, type)
      ? SHARE_LOADERS[type]
      : undefined;
    if (!loader || !shareable.includes(type)) {
      throw new Error(`share type '${type}' needs shareActions and a loader`);
    }
    const shareActions = findSrnType(type)?.shareActions ?? [];
    const beyond = loader.actions.filter((action) => {
      return !shareActions.includes(action);
    });
    if (beyond.length > 0) {
      throw new Error(
        `a ${type} share grants beyond its shareActions: ${beyond}`
      );
    }
  }
};

assertLoadersMatchRegistry();

/** `undefined` for a type the registry does not share, or one with no loader. */
export const findShareableType = (
  resourceType: string
): ShareableType | undefined => {
  if (findSrnType(resourceType)?.shareActions === undefined) return undefined;
  return Object.hasOwn(SHARE_LOADERS, resourceType)
    ? SHARE_LOADERS[resourceType]
    : undefined;
};

/** A share lets the grantee perform `actions` on the resource, as its writer could. */
export const assertShareWriterHolds = async (args: {
  writer: Writer;
  projectId: number;
  resourceType: string;
  resourceId: string;
  actions: string[];
}): Promise<void> => {
  const shareable = findShareableType(args.resourceType);
  await assertWriterHolds({
    carrier: 'shares',
    writer: args.writer,
    projectId: args.projectId,
    carried: {
      actions: args.actions.map((action) => {
        return {
          action,
          resourceType: args.resourceType,
          resourceId: args.resourceId,
        };
      }),
      secretIds: shareable
        ? await shareable.secretIds({
            projectId: args.projectId,
            id: args.resourceId,
          })
        : [],
    },
  });
};

/** What a grantee reads of a resource shared with it. */
export const getShareProjection = async (args: {
  resourceType: string;
  id: string;
  ownerProjectId: number;
}): Promise<ShareProjection> => {
  const projection = await findShareableType(args.resourceType)?.findProjection(
    { projectId: args.ownerProjectId, id: args.id }
  );
  if (!projection) {
    throw notFound({ noun: 'Resource', id: args.id });
  }
  return projection;
};
