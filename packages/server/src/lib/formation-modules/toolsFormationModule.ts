import { DomainError } from '../../errors';
import { builtinPresetProblems } from '../builtinPresetValidation';
import { intrinsicKind, isRef } from '../formationsHelpers';
import type { ValidationError } from '../formationsTypes';
import { validateHttpExecute } from '../httpToolResponse';
import { validateNaturaliEngineActions } from '../naturaliEngineActionValidation';
import {
  findUnreferencedPipelineParams,
  validatePipelineConfig,
} from '../pipelineTools';
import {
  toNullableArray,
  toNullableObject,
  toNullableString,
  toOptionalBoolean,
  toOptionalString,
} from '../resource-inputs/normalizers';
import { SECRET_USE_ACTION, toolSecretIds } from '../secretUse';
import { assertValidToolContextAllowlist } from '../toolContext';
import { deleteTool, findToolDeletionBlocker } from '../toolDelete';
import { createTool, getTool, updateTool } from '../tools';
import {
  literalCredentialPaths,
  redactToolSecrets,
} from '../toolSecretRedaction';
import {
  describeToolTemplateTokenProblems,
  findInvalidTemplateTokens,
  findToolTemplateTokenProblems,
} from '../toolTemplates';
import { defineFormationModule } from './defineFormationModule';
import { isObjectRecord } from './formationSpecLoader';

// The lib `createTool` args are `undefined`-absent, while the normalizers yield
// `null`-absent — bridge the two without a `??` at every call site (keeps
// `create` under the per-function complexity budget).
const optional = <T>(value: T | null): T | undefined => {
  return value ?? undefined;
};

// A step's `tool_id` may be a `{ ref }` resolved only at deploy time, but
// `validatePipelineConfig` requires a string — so ref-shaped ids are swapped
// for a placeholder, checking the rest of the shape without rejecting a
// legitimate reference. The ref's target is validated template-wide elsewhere.
const REF_TOOL_ID_PLACEHOLDER = '__formation_ref__';

const normalizePipelineRefs = (pipeline: unknown): unknown => {
  if (!isObjectRecord(pipeline) || !Array.isArray(pipeline.steps)) {
    return pipeline;
  }
  return {
    ...pipeline,
    steps: pipeline.steps.map((step) => {
      if (!isObjectRecord(step)) return step;
      const rawToolId = step.tool_id ?? step.toolId;
      if (!isRef(rawToolId)) return step;
      const { toolId: _toolId, ...rest } = step;
      void _toolId;
      return { ...rest, tool_id: REF_TOOL_ID_PLACEHOLDER };
    }),
  };
};

// Every check of a template pipeline parses through here, so a `{ ref }`
// `tool_id` never makes one check see a pipeline another accepts.
const validateTemplatePipeline = (pipeline: unknown) => {
  return validatePipelineConfig(normalizePipelineRefs(pipeline));
};

/**
 * A value written as an intrinsic (`param`, `sub`, `ref`, `srn`, `ref_attr`) is a
 * string only after deploy, where the create path checks it again; here it
 * counts as present.
 */
const withDeployTimeValues = (value: unknown): unknown => {
  if (intrinsicKind(value) !== null) return 'resolved-at-deploy';
  if (Array.isArray(value)) return value.map(withDeployTimeValues);
  if (!isObjectRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => {
      return [key, withDeployTimeValues(entry)];
    })
  );
};

/**
 * Applies the same `execute` rules the REST create/update paths enforce, so a
 * malformed config fails at `validate-formation` rather than part-way through
 * an apply.
 */
const pushExecuteErrors = (args: {
  properties: Record<string, unknown>;
  basePath: string;
  errors: ValidationError[];
}): void => {
  const { type = 'http', execute } = args.properties;
  try {
    validateHttpExecute({
      type,
      execute: withDeployTimeValues(execute),
    });
  } catch (error) {
    args.errors.push({
      path: `${args.basePath}.execute`,
      message: error instanceof DomainError ? error.message : String(error),
    });
  }
};

/**
 * A parameter resolves to whatever the deployer passes, so in a credential slot
 * it is a literal; a `sub` is one unless its text carries the reference. Read
 * as the strings they become, the template meets the REST rule at validate time
 * rather than part-way through an apply.
 */
const asResolvedText = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(asResolvedText);
  if (!isObjectRecord(value)) return value;
  if (typeof value.param === 'string') return 'parameter-value';
  if (typeof value.sub === 'string') {
    return value.sub.replace(/\$\{[^}]*\}/g, 'value');
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => {
      return [key, asResolvedText(entry)];
    })
  );
};

const pushLiteralCredentialErrors = (args: {
  properties: Record<string, unknown>;
  basePath: string;
  errors: ValidationError[];
}): void => {
  const { execute, mcp, pipeline } = args.properties;
  const resolved = {
    execute: asResolvedText(execute),
    mcp: asResolvedText(mcp),
    pipeline: asResolvedText(pipeline),
  };
  for (const path of literalCredentialPaths(resolved)) {
    args.errors.push({
      path: `${args.basePath}.${path}`,
      message:
        'A credential cannot be written as a literal; declare a secret resource and reference it as {{secret:...}}.',
    });
  }
};

/** A `builtin` tool names only what the deployment's catalog offers, as on the REST write path. */
const pushBuiltinActionErrors = (args: {
  properties: Record<string, unknown>;
  basePath: string;
  errors: ValidationError[];
}): void => {
  const { properties } = args;
  if (properties.type !== 'builtin' || !Array.isArray(properties.actions)) {
    return;
  }
  try {
    validateNaturaliEngineActions(
      properties.actions.filter((action): action is string => {
        return typeof action === 'string';
      })
    );
  } catch (error) {
    args.errors.push({
      path: `${args.basePath}.actions`,
      message: error instanceof DomainError ? error.message : String(error),
    });
  }
};

const isLiteral = (value: unknown): boolean => {
  return intrinsicKind(value) === null;
};

/** `value` when it is an array of strings, else `null`. */
const stringsOf = (value: unknown): string[] | null => {
  if (!Array.isArray(value)) return null;
  const strings = value.filter((entry): entry is string => {
    return typeof entry === 'string';
  });
  return strings.length === value.length ? strings : null;
};

/** The preset fields as literals, or `null` while an expression awaits the apply. */
const literalPresetFields = (properties: Record<string, unknown>) => {
  const {
    type = 'http',
    actions = [],
    denied_actions: denied,
    preset_parameters: presets,
    preset_parameters_by_action: byAction,
  } = properties;
  const names = stringsOf(actions);
  const entries = isObjectRecord(byAction) ? Object.values(byAction) : [];
  const literal = [presets, byAction, ...entries].every(isLiteral);
  if (typeof type !== 'string' || !names || !literal) return null;
  return {
    type,
    actions: names,
    deniedActions: stringsOf(denied),
    presetParameters: isObjectRecord(presets) ? presets : null,
    presetParametersByAction: isObjectRecord(byAction) ? byAction : null,
  };
};

/**
 * The REST write path's preset rule (`builtinPresetProblems`), per field. It
 * judges keys, which a template names literally even when a value is an
 * expression, so it runs as a template check and is never deferred.
 */
const pushBuiltinPresetErrors = (args: {
  properties: Record<string, unknown>;
  basePath: string;
  errors: ValidationError[];
}): void => {
  const fields = literalPresetFields(args.properties);
  if (!fields) return;
  for (const problem of builtinPresetProblems(fields)) {
    args.errors.push({
      path: `${args.basePath}.${problem.path}`,
      message: problem.message,
    });
  }
};

export const toolsFormationModule = defineFormationModule({
  resourceType: 'tool',
  authorization: {
    srnResourceType: 'tool',
    create: 'tools:CreateTool',
    update: 'tools:UpdateTool',
    delete: 'tools:DeleteTool',
    references: (properties) => {
      if (!isObjectRecord(properties)) return [];
      return toolSecretIds(properties).map((resourceId) => {
        return {
          action: SECRET_USE_ACTION,
          srnResourceType: 'secret',
          resourceId,
        };
      });
    },
  },

  templateChecks: (args) => {
    pushLiteralCredentialErrors(args);
    pushBuiltinPresetErrors(args);
  },

  extraChecks: ({ properties, basePath, errors }) => {
    if (properties.type === 'pipeline' && properties.pipeline !== undefined) {
      try {
        validateTemplatePipeline(properties.pipeline);
      } catch (error) {
        const message =
          error instanceof DomainError ? error.message : String(error);
        errors.push({ path: `${basePath}.pipeline`, message });
      }
    }

    pushExecuteErrors({ properties, basePath, errors });
    pushBuiltinActionErrors({ properties, basePath, errors });

    // The same rule the REST write path enforces, from the same function, so a
    // template cannot author a tool the API would reject — and so the error
    // arrives at `validate-formation` rather than part-way through an apply.
    try {
      assertValidToolContextAllowlist(properties.context_keys);
    } catch (error) {
      errors.push({
        path: `${basePath}.context_keys`,
        message: error instanceof DomainError ? error.message : String(error),
      });
    }

    // Separately, so each error points at the field carrying the offending
    // token. The rule comes from `toolTemplates`, as on the REST write path.
    for (const field of ['execute', 'mcp'] as const) {
      const message = describeToolTemplateTokenProblems(
        findToolTemplateTokenProblems(properties[field])
      );
      if (message) {
        errors.push({ path: `${basePath}.${field}`, message });
      }
    }

    // `preset_parameters` takes the shape rule only: a `{{context:...}}` token
    // is legitimate there, so it is not run through the headers/elsewhere
    // split that decides "misplaced".
    const presetMessage = describeToolTemplateTokenProblems({
      invalid: findInvalidTemplateTokens(properties.preset_parameters),
      misplacedContext: [],
    });
    if (presetMessage) {
      errors.push({
        path: `${basePath}.preset_parameters`,
        message: presetMessage,
      });
    }
  },

  /**
   * Warns when a pipeline tool declares a `parameters` property that no step's
   * `input` mapping (nor the pipeline's `output` mapping) ever reads via
   * `{ var: 'input.<name>' }`. Such a caller-supplied value never reaches any
   * step — it is silently dropped rather than causing a runtime error — so
   * this is a warning, not a validation error.
   */
  warnChecks: ({ properties, basePath }) => {
    if (properties.type !== 'pipeline' || properties.pipeline === undefined) {
      return [];
    }

    let config;
    try {
      config = validateTemplatePipeline(properties.pipeline);
    } catch {
      // Already reported by the validation checks; nothing more to warn about.
      return [];
    }

    const unreferenced = findUnreferencedPipelineParams({
      config,
      parameters: properties.parameters,
    });

    return unreferenced.map((name) => {
      return {
        path: `${basePath}.pipeline`,
        message: `Pipeline parameter '${name}' is declared but never referenced by any step's \`input\` (or the pipeline \`output\`) as \`{ "var": "input.${name}" }\` — it will never reach a step.`,
      };
    });
  },

  create: ({ properties, projectId, actor }) => {
    return createTool({
      writer: actor,
      projectId,
      name: properties.name as string,
      type: toOptionalString(properties.type),
      description: optional(toNullableString(properties.description)),
      parameters: optional(toNullableObject(properties.parameters)),
      execute: optional(toNullableObject(properties.execute)),
      mcp: optional(toNullableObject(properties.mcp)),
      actions: optional(toNullableArray<string>(properties.actions)),
      deniedActions: optional(
        toNullableArray<string>(properties.denied_actions)
      ),
      contextKeys: toNullableArray<string>(properties.context_keys),
      presetParameters: optional(
        toNullableObject(properties.preset_parameters)
      ),
      presetParametersByAction: optional(
        toNullableObject(properties.preset_parameters_by_action)
      ),
      pipeline: optional(toNullableObject(properties.pipeline)),
      outputMapping: optional(toNullableObject(properties.output_mapping)),
      guardrailIds: optional(toNullableArray<string>(properties.guardrail_ids)),
      trustedOutput: toOptionalBoolean(properties.trusted_output),
    });
  },

  update: async ({ properties, physicalResourceId, actor }) => {
    await updateTool({
      writer: actor,
      id: physicalResourceId,
      name: toOptionalString(properties.name),
      type: toOptionalString(properties.type),
      description: toNullableString(properties.description),
      parameters: toNullableObject(properties.parameters),
      execute: toNullableObject(properties.execute),
      mcp: toNullableObject(properties.mcp),
      actions: toNullableArray<string>(properties.actions),
      deniedActions: toNullableArray<string>(properties.denied_actions),
      contextKeys: toNullableArray<string>(properties.context_keys),
      presetParameters: toNullableObject(properties.preset_parameters),
      presetParametersByAction: toNullableObject(
        properties.preset_parameters_by_action
      ),
      pipeline: toNullableObject(properties.pipeline),
      outputMapping: toNullableObject(properties.output_mapping),
      guardrailIds: toNullableArray<string>(properties.guardrail_ids),
      trustedOutput: toOptionalBoolean(properties.trusted_output),
    });
  },

  remove: ({ physicalResourceId }) => {
    return deleteTool({ id: physicalResourceId });
  },

  deletionBlocker: ({ physicalResourceId, alsoDeleting }) => {
    return findToolDeletionBlocker({ id: physicalResourceId, alsoDeleting });
  },

  maskCredentials: redactToolSecrets,

  fetch: ({ physicalResourceId }) => {
    return getTool({ id: physicalResourceId });
  },
});
