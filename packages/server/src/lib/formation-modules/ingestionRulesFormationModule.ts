import { DomainError } from '../../errors';
import {
  lookupAgentInternalId,
  lookupToolInternalId,
} from '../formationLookups';
import type { FileDelivery, NativeExtraction } from '../ingestionRules';
import {
  createIngestionRule,
  deleteIngestionRule,
  getIngestionRule,
  updateIngestionRule,
  validateIngestionRule,
} from '../ingestionRules';
import {
  toNullableArray,
  toNullableNumber,
  toNullableObject,
  toNullableString,
  toOptionalString,
} from '../resource-inputs/normalizers';
import { defineFormationModule } from './defineFormationModule';
import { isFormationExpression } from './formationSpecLoader';

// Two of `validateIngestionRule`'s rules need the converter's tool, which
// is only knowable after a DB lookup — so this pure stage passes
// `tool: null` and leaves them to the lib's authoritative check.

const asRefPresence = (value: unknown): string | undefined => {
  if (value === undefined || value === null) return undefined;
  return typeof value === 'string' ? value : 'unresolved-ref';
};

// ── Ref resolution ────────────────────────────────────────────────────────

const resolveToolId = async (args: {
  value: unknown;
  projectId: number;
}): Promise<number | null | undefined> => {
  if (args.value === null) return null;
  const publicId = toNullableString(args.value);
  if (!publicId) return undefined;
  return lookupToolInternalId({
    publicId,
    projectId: args.projectId,
    reach: 'shares',
  });
};

const resolveAgentId = async (args: {
  value: unknown;
  projectId: number;
}): Promise<number | null | undefined> => {
  if (args.value === null) return null;
  const publicId = toNullableString(args.value);
  if (!publicId) return undefined;
  return lookupAgentInternalId({
    publicId,
    projectId: args.projectId,
    reach: 'shares',
  });
};

// ── Normalizers ──────────────────────────────────────────────────────────

const requireString = (args: { value: unknown; fieldName: string }): string => {
  if (typeof args.value !== 'string' || args.value.trim().length === 0) {
    throw new DomainError(
      'VALIDATION_FAILED',
      `Ingestion rule field '${args.fieldName}' must be a non-empty string`
    );
  }
  return args.value;
};

const asNativeExtraction = (value: unknown): NativeExtraction | undefined => {
  if (value === 'first' || value === 'skip') return value;
  return undefined;
};

const asFileDelivery = (value: unknown): FileDelivery | undefined => {
  if (value === 'base64' || value === 'download_url') return value;
  return undefined;
};

export const ingestionRulesFormationModule = defineFormationModule({
  resourceType: 'ingestion_rule',
  authorization: {
    srnResourceType: 'ingestion_rule',
    create: 'ingestion-rules:CreateIngestionRule',
    update: 'ingestion-rules:UpdateIngestionRule',
    delete: 'ingestion-rules:DeleteIngestionRule',
  },
  resourceLabel: 'ingestion rule',

  extraChecks: ({ properties, basePath, errors }) => {
    const rawGlob = properties.content_type_glob;

    const message = validateIngestionRule({
      toolId: asRefPresence(properties.tool_id),
      agentId: asRefPresence(properties.agent_id),
      tool: null,
      action: toNullableString(properties.action) ?? undefined,
      contentTypeGlob:
        typeof rawGlob === 'string' && !isFormationExpression(rawGlob)
          ? rawGlob
          : '*/*',
      presetParameters:
        toNullableObject(properties.preset_parameters) ?? undefined,
      chunkStrategy: toNullableString(properties.chunk_strategy) ?? undefined,
    });

    if (message) errors.push({ path: basePath, message });
  },

  create: async ({ properties, projectId, actor }) => {
    const contentTypeGlob = requireString({
      value: properties.content_type_glob,
      fieldName: 'content_type_glob',
    });

    const [toolId, agentId] = await Promise.all([
      resolveToolId({ value: properties.tool_id, projectId }),
      resolveAgentId({ value: properties.agent_id, projectId }),
    ]);

    return createIngestionRule({
      projectId,
      writer: actor,
      contentTypeGlob,
      toolId,
      agentId,
      action: toNullableString(properties.action),
      presetParameters: toNullableObject(properties.preset_parameters),
      nativeExtraction: asNativeExtraction(properties.native_extraction),
      fileDelivery: asFileDelivery(properties.file_delivery),
      chunkStrategy: toNullableString(properties.chunk_strategy),
      chunkSize: toNullableNumber(properties.chunk_size),
      chunkOverlap: toNullableNumber(properties.chunk_overlap),
      metadata: toNullableObject(properties.metadata),
      policyIds: toNullableArray<string>(properties.policy_ids),
    });
  },

  update: async ({ properties, physicalResourceId, projectId, actor }) => {
    const [toolId, agentId] = await Promise.all([
      resolveToolId({ value: properties.tool_id, projectId }),
      resolveAgentId({ value: properties.agent_id, projectId }),
    ]);

    await updateIngestionRule({
      id: physicalResourceId,
      writer: actor,
      contentTypeGlob: toOptionalString(properties.content_type_glob),
      toolId,
      agentId,
      action: toNullableString(properties.action),
      presetParameters: toNullableObject(properties.preset_parameters),
      nativeExtraction: asNativeExtraction(properties.native_extraction),
      fileDelivery: asFileDelivery(properties.file_delivery),
      chunkStrategy: toNullableString(properties.chunk_strategy),
      chunkSize: toNullableNumber(properties.chunk_size),
      chunkOverlap: toNullableNumber(properties.chunk_overlap),
      metadata: toNullableObject(properties.metadata),
      policyIds: toNullableArray<string>(properties.policy_ids) ?? undefined,
    });
  },

  remove: ({ physicalResourceId }) => {
    return deleteIngestionRule({ id: physicalResourceId });
  },

  fetch: ({ physicalResourceId }) => {
    return getIngestionRule({ id: physicalResourceId });
  },
});
