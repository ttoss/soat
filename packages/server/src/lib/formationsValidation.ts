import { load } from 'js-yaml';

import { buildDependencyGraph, dependencyCycles } from './formationsHelpers';
import { parameterDeclarationErrors } from './formationsParameters';
import { normalizeDeclaredProperties } from './formationsProperties';
import {
  validateOutputRefs,
  validateRefAndParamTokens,
  validateRefAttrs,
} from './formationsRefValidation';
import {
  getFormationModule,
  supportedResourceTypes,
} from './formationsRegistry';
import { assertNoReservedToolContextKeysIn } from './formationsToolContext';
import type {
  FormationTemplate,
  ParameterDeclaration,
  ValidationError,
  ValidationResult,
} from './formationsTypes';
import { isPlainObject } from './plainObject';

// ── Template Input Parsing ────────────────────────────────────────────────

/**
 * Parses a formation template from either a JSON/YAML string or a plain
 * object. Returns the parsed value, or the original input unchanged if it
 * is neither a string nor an object (so that validation can report the
 * appropriate error).
 */
export const parseFormationTemplateInput = (input: unknown): unknown => {
  if (typeof input !== 'string') return input;
  try {
    return load(input);
  } catch {
    // Return the raw string so validateFormationTemplate reports a useful error
    return input;
  }
};

/**
 * Why a string template does not parse, or `null` when it is not a string or
 * parses. {@link parseFormationTemplateInput} hands an unparseable string on
 * as-is, so the reason is recovered here rather than reported as a non-object.
 */
const yamlParseError = (template: unknown): string | null => {
  if (typeof template !== 'string') return null;
  try {
    load(template);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

// ── Resource Declaration Validation ──────────────────────────────────────

const singleError = (path: string, message: string): ValidationError[] => {
  return [{ path, message }];
};

const validateResourceType = (args: {
  type: unknown;
  basePath: string;
}): ValidationError[] => {
  const { type, basePath } = args;
  if (!type || typeof type !== 'string') {
    return singleError(
      `${basePath}.type`,
      '`type` is required and must be a string'
    );
  }
  const supported = supportedResourceTypes();
  if (!supported.has(type)) {
    return singleError(
      `${basePath}.type`,
      `Unsupported resource type: ${type}. Supported: ${[...supported].join(', ')}`
    );
  }
  return [];
};

const validateDependsOn = (args: {
  dependsOn: unknown;
  logicalIds: Set<string>;
  basePath: string;
}): ValidationError[] => {
  const { dependsOn, logicalIds, basePath } = args;
  const errors: ValidationError[] = [];
  if (!Array.isArray(dependsOn)) {
    return singleError(
      `${basePath}.depends_on`,
      '`depends_on` must be an array'
    );
  }
  for (const dep of dependsOn as unknown[]) {
    if (typeof dep !== 'string') {
      errors.push({
        path: `${basePath}.depends_on`,
        message: 'Each depends_on entry must be a string',
      });
    } else if (!logicalIds.has(dep)) {
      errors.push({
        path: `${basePath}.depends_on`,
        message: `depends_on references unknown resource '${dep}'`,
      });
    }
  }
  return errors;
};

const validateDeletionPolicy = (args: {
  deletionPolicy: unknown;
  basePath: string;
}): ValidationError[] => {
  const { deletionPolicy, basePath } = args;
  if (['delete', 'retain'].includes(deletionPolicy as string)) {
    return [];
  }
  return singleError(
    `${basePath}.deletion_policy`,
    '`deletion_policy` must be one of: delete, retain'
  );
};

// ── Resource Properties Validation ───────────────────────────────────────

const validateResourceProperties = (args: {
  properties: unknown;
  resources: Record<string, unknown>;
  logicalIds: Set<string>;
  paramNames: Set<string>;
  basePath: string;
}): ValidationError[] => {
  const { properties, resources, logicalIds, paramNames, basePath } = args;

  if (
    !properties ||
    typeof properties !== 'object' ||
    Array.isArray(properties)
  ) {
    return singleError(
      `${basePath}.properties`,
      '`properties` is required and must be an object'
    );
  }

  return [
    ...validateRefAndParamTokens(
      properties,
      `${basePath}.properties`,
      logicalIds,
      paramNames
    ),
    ...validateRefAttrs({
      value: properties,
      path: `${basePath}.properties`,
      resources,
      logicalIds,
      requirePublisher: true,
    }),
  ];
};

/**
 * The single seam where a template's property bag reaches a formation module's
 * validation hooks — and therefore the only place the camelCase→snake_case
 * normalization has to be applied. A module calling `normalizePropertyKeys`
 * for itself is a module that can forget to; doing it here makes the step
 * unskippable. Shallow by design: the nested value bags a module owns are left
 * verbatim.
 */
const runFormationModuleHooks = (args: {
  type: string;
  properties: unknown;
  basePath: string;
  projectPublicId: string | null;
}): { errors: ValidationError[]; warnings: ValidationError[] } => {
  // Thrown rather than joined to the errors, so a reserved key answers with
  // the code every other carrier refuses it with.
  assertNoReservedToolContextKeysIn({
    value: args.properties,
    path: `${args.basePath}.properties`,
  });
  const formationModule = getFormationModule({ resourceType: args.type });
  const hookArgs = {
    properties: isPlainObject(args.properties)
      ? normalizeDeclaredProperties(args.properties)
      : args.properties,
    basePath: `${args.basePath}.properties`,
  };
  return {
    errors:
      formationModule?.validateProperties?.({
        ...hookArgs,
        projectPublicId: args.projectPublicId,
      }) ?? [],
    warnings: formationModule?.warnProperties?.(hookArgs) ?? [],
  };
};

const validateResourceDeclaration = (args: {
  logicalId: string;
  declRaw: unknown;
  resources: Record<string, unknown>;
  logicalIds: Set<string>;
  paramNames: Set<string>;
  projectPublicId: string | null;
}): { errors: ValidationError[]; warnings: ValidationError[] } => {
  const { logicalId, declRaw, logicalIds, paramNames } = args;
  const errors: ValidationError[] = [];
  const warnings: ValidationError[] = [];
  const basePath = `resources.${logicalId}`;

  if (
    typeof declRaw !== 'object' ||
    declRaw === null ||
    Array.isArray(declRaw)
  ) {
    return {
      errors: [
        { path: basePath, message: 'Resource declaration must be an object' },
      ],
      warnings,
    };
  }

  const decl = declRaw as Record<string, unknown>;

  errors.push(...validateResourceType({ type: decl.type, basePath }));
  errors.push(
    ...validateResourceProperties({
      properties: decl.properties,
      resources: args.resources,
      logicalIds,
      paramNames,
      basePath,
    })
  );

  if (typeof decl.type === 'string') {
    const hookResult = runFormationModuleHooks({
      type: decl.type,
      properties: decl.properties,
      basePath,
      projectPublicId: args.projectPublicId,
    });
    errors.push(...hookResult.errors);
    warnings.push(...hookResult.warnings);
  }

  if (decl.depends_on !== undefined) {
    errors.push(
      ...validateDependsOn({ dependsOn: decl.depends_on, logicalIds, basePath })
    );
  }

  if (decl.deletion_policy !== undefined) {
    errors.push(
      ...validateDeletionPolicy({
        deletionPolicy: decl.deletion_policy,
        basePath,
      })
    );
  }

  return { errors, warnings };
};

// ── Parameters Section Validation ─────────────────────────────────────────

const validateParametersSection = (
  parameters: Record<string, unknown>
): ValidationError[] => {
  const errors: ValidationError[] = [];
  for (const [name, decl] of Object.entries(parameters)) {
    if (typeof decl !== 'object' || decl === null || Array.isArray(decl)) {
      errors.push({
        path: `parameters.${name}`,
        message: 'Parameter declaration must be an object',
      });
      continue;
    }
    errors.push(
      ...parameterDeclarationErrors({
        name,
        decl: decl as Record<string, unknown>,
      })
    );
  }
  return errors;
};

// ── Public API ────────────────────────────────────────────────────────────

const parseTemplateObject = (
  template: unknown
): Record<string, unknown> | null => {
  if (
    typeof template !== 'object' ||
    template === null ||
    Array.isArray(template)
  )
    return null;
  return template as Record<string, unknown>;
};

// Returns `tmpl[key]` when it is a non-null, non-array plain object; else null.
const getPlainObjectField = (
  tmpl: Record<string, unknown>,
  key: string
): Record<string, unknown> | null => {
  const value = tmpl[key];
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
};

type ResolvedParams = {
  errors: ValidationError[];
  warnings: ValidationError[];
  paramNames: Set<string>;
};

const resolveTemplateParams = (
  tmpl: Record<string, unknown>
): ResolvedParams => {
  const errors: ValidationError[] = [];
  const warnings: ValidationError[] = [];
  const paramNames = new Set<string>();

  if (tmpl.parameters === undefined) {
    return { errors, warnings, paramNames };
  }

  if (
    typeof tmpl.parameters !== 'object' ||
    Array.isArray(tmpl.parameters) ||
    tmpl.parameters === null
  ) {
    errors.push({
      path: 'parameters',
      message: '`parameters` must be an object',
    });
    return { errors, warnings, paramNames };
  }

  const params = tmpl.parameters as Record<string, unknown>;
  errors.push(...validateParametersSection(params));

  for (const [name, decl] of Object.entries(params)) {
    paramNames.add(name);
    const declObj =
      typeof decl === 'object' && decl !== null
        ? (decl as ParameterDeclaration)
        : null;
    if (declObj?.default === undefined) {
      warnings.push({
        path: `parameters.${name}`,
        message: `Parameter '${name}' has no default value and must be provided at deploy time`,
      });
    }
  }

  return { errors, warnings, paramNames };
};

const notAnObjectResult = (template: unknown): ValidationResult => {
  const parseError = yamlParseError(template);
  return {
    valid: false,
    errors: [
      {
        path: '',
        message: parseError
          ? `Template is not valid YAML or JSON: ${parseError}`
          : 'Template must be an object',
      },
    ],
    warnings: [],
  };
};

/**
 * Without `projectPublicId` the checks that need the formation's project
 * (a policy naming another project's resources) are left to the apply.
 */
export const validateFormationTemplate = (
  template: unknown,
  scope: { projectPublicId: string | null } = { projectPublicId: null }
): ValidationResult => {
  const tmpl = parseTemplateObject(template);
  if (!tmpl) return notAnObjectResult(template);

  const resources = getPlainObjectField(tmpl, 'resources');
  if (!resources) {
    return {
      valid: false,
      errors: [{ path: 'resources', message: '`resources` must be an object' }],
      warnings: [],
    };
  }

  const {
    errors: paramErrors,
    warnings,
    paramNames,
  } = resolveTemplateParams(tmpl);
  const errors: ValidationError[] = [...paramErrors];
  const logicalIds = new Set(Object.keys(resources));

  for (const [logicalId, declRaw] of Object.entries(resources)) {
    const declResult = validateResourceDeclaration({
      logicalId,
      declRaw,
      resources,
      logicalIds,
      paramNames,
      projectPublicId: scope.projectPublicId,
    });
    errors.push(...declResult.errors);
    warnings.push(...declResult.warnings);
  }

  const outputs = getPlainObjectField(tmpl, 'outputs');
  if (outputs) {
    errors.push(
      ...validateOutputRefs({ outputs, resources, logicalIds, paramNames })
    );
  }

  const metadata = getPlainObjectField(tmpl, 'metadata');
  if (metadata) {
    errors.push(
      ...validateRefAndParamTokens(metadata, 'metadata', logicalIds, paramNames)
    );
  }

  // Check for circular dependencies only when all declarations are valid
  // objects (otherwise buildDependencyGraph would crash on null/array entries).
  const allDeclsAreObjects = Object.values(resources).every((decl) => {
    return typeof decl === 'object' && decl !== null && !Array.isArray(decl);
  });
  if (allDeclsAreObjects) {
    const castTemplate = template as FormationTemplate;
    const graph = buildDependencyGraph(castTemplate);
    for (const cycle of dependencyCycles(graph)) {
      errors.push({
        path: 'resources',
        message: `Circular dependency detected in resources: ${cycle.join(', ')}`,
      });
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, warnings };
  }

  return { valid: true, errors, warnings };
};
