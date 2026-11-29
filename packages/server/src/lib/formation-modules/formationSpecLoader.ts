import * as fs from 'node:fs';
import * as path from 'node:path';
import * as url from 'node:url';

import createDebug from 'debug';
import { load } from 'js-yaml';

import type { ValidationError } from '../formationsTypes';
import type {
  FieldSpec,
  SchemaFields,
  SchemaRefResolver,
  SchemaWithProperties,
} from '../openapiSchemaFields';
import {
  deriveSchemaFields,
  fieldTypeError,
  hasProperties,
  isObjectRecord,
} from '../openapiSchemaFields';
import { resolveSchemaRef } from '../openapiSpec';
import {
  collectEnumViolations,
  collectMissingRequiredFields,
  collectUnknownFields,
} from '../openapiUnknownFields';

const log = createDebug('soat:formations:specLoader');

// Re-exported so the formation modules keep importing these from here.
export { isObjectRecord };
export type { FieldSpec };

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));

// ── OpenAPI types ────────────────────────────────────────────────────────

type OpenApiSpec = {
  components?: {
    schemas?: Record<string, unknown>;
  };
};

// ── Module spec ──────────────────────────────────────────────────────────

export type ModuleOpenApiSpec = SchemaFields;

// ── Spec path resolution ─────────────────────────────────────────────────

const resolveFormationSpecPath = (): string => {
  const candidates = [
    // Tests (ts-jest): __dirname = src/lib/formation-modules/
    path.resolve(__dirname, '../../rest/openapi/v1/formations.yaml'),
    // Production bundle (tsdown): __dirname = dist/, yamls copied there by onSuccess
    path.resolve(__dirname, 'rest/openapi/v1/formations.yaml'),
    path.resolve(__dirname, '../../../src/rest/openapi/v1/formations.yaml'),
    path.resolve(process.cwd(), 'src/rest/openapi/v1/formations.yaml'),
    path.resolve(
      process.cwd(),
      'packages/server/src/rest/openapi/v1/formations.yaml'
    ),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  /* istanbul ignore next */
  throw new Error(
    'Could not locate formations OpenAPI spec file to load formation fields'
  );
};

// ── Spec loading ─────────────────────────────────────────────────────────

let documentCache: OpenApiSpec | null = null;

const loadFormationDocument = (): OpenApiSpec => {
  if (documentCache) return documentCache;

  const specPath = resolveFormationSpecPath();
  log('loading formation spec from %s', specPath);
  documentCache = load(fs.readFileSync(specPath, 'utf-8')) as OpenApiSpec;
  return documentCache;
};

/**
 * The `<Type>ResourceProperties` schema as written, so a caller can read it
 * below its top level. {@link loadModuleSpec} flattens the top level; the
 * nested walk needs the schema itself.
 */
export const loadModuleSchema = (args: {
  schemaName: string;
}): SchemaWithProperties => {
  const schema = loadFormationDocument().components?.schemas?.[args.schemaName];

  /* istanbul ignore next */
  if (!hasProperties(schema)) {
    throw new Error(
      `${args.schemaName} schema is missing in formations OpenAPI spec`
    );
  }

  return schema;
};

const specCache: Record<string, ModuleOpenApiSpec> = {};

export const loadModuleSpec = (args: {
  schemaName: string;
}): ModuleOpenApiSpec => {
  const cached = specCache[args.schemaName];
  if (cached) return cached;

  // Identity key transform: formation templates use the spec's snake_case
  // property names verbatim.
  const result = deriveSchemaFields({
    schema: loadModuleSchema({ schemaName: args.schemaName }),
    resolveRef: resolveSchemaRef,
  });

  specCache[args.schemaName] = result;
  return result;
};

// ── Field selection ──────────────────────────────────────────────────────

/**
 * Selects a schema's declared fields out of an already-snake_case source — the
 * default `read()` view for a resource whose template shape is exactly its
 * declared fields.
 *
 * It **selects**, it does not transform: every key it emits comes from
 * `spec.allowedFields`, which is the spec's own property name verbatim, and a
 * key the source does not carry is omitted rather than invented. No field name
 * is derived from another, so this is not a key-rewriting walk
 * (`.claude/rules/case-convention.md`). Values are copied as values — a
 * `metadata`/`tags`/`document` bag is never inspected.
 */
export const pickSpecFields = (args: {
  spec: ModuleOpenApiSpec;
  resource: Record<string, unknown>;
}): Record<string, unknown> => {
  const picked: Record<string, unknown> = {};
  for (const field of args.spec.allowedFields) {
    if (field in args.resource) {
      picked[field] = args.resource[field];
    }
  }
  return picked;
};

// ── Guard helpers ────────────────────────────────────────────────────────

export const isFormationExpression = (value: unknown): boolean => {
  if (!isObjectRecord(value)) return false;
  const keys = Object.keys(value);
  if (keys.length !== 1) return false;
  const key = keys[0];
  if (!['ref', 'param', 'sub'].includes(key)) return false;
  return typeof value[key] === 'string';
};

/** Whether an expression sits anywhere in the value, itself included. */
export const holdsFormationExpression = (value: unknown): boolean => {
  if (isFormationExpression(value)) return true;
  if (Array.isArray(value)) return value.some(holdsFormationExpression);
  if (isObjectRecord(value)) {
    return Object.values(value).some(holdsFormationExpression);
  }
  return false;
};

/**
 * The module rules' errors a template is shown: none on a field that resolves
 * only at apply, and none on a path the schema checks (`errors`) already
 * refused, so each path carries one error.
 */
export const moduleRuleErrors = (args: {
  errors: ValidationError[];
  extraErrors: ValidationError[];
  properties: Record<string, unknown>;
  basePath: string;
}): ValidationError[] => {
  const unresolved = Object.keys(args.properties).filter((field) => {
    return holdsFormationExpression(args.properties[field]);
  });
  const reported = new Set(
    args.errors.map((error) => {
      return error.path;
    })
  );
  return args.extraErrors.filter((error) => {
    if (reported.has(error.path)) return false;
    return !unresolved.some((field) => {
      const fieldPath = `${args.basePath}.${field}`;
      return (
        error.path === fieldPath ||
        error.path.startsWith(`${fieldPath}.`) ||
        error.path.startsWith(`${fieldPath}[`)
      );
    });
  });
};

// ── Generic validation push helpers ─────────────────────────────────────

/**
 * Reports every declared key the schema does not name, at every depth the
 * schema describes — so a template is refused for the same nested key the
 * resource's own route refuses. A `ref`/`param`/`sub` expression stands for a
 * whole value that resolves at deploy time, so it is never read as an object.
 *
 * The walk reads; it never rewrites a key (`.claude/rules/case-convention.md`).
 * Nested keys are compared against the spec's own snake_case names — only the
 * declaration's top level is normalized, by `normalizeDeclaredProperties`.
 */
export const pushUnknownFieldErrors = (args: {
  schema: SchemaWithProperties;
  resourceLabel: string;
  properties: Record<string, unknown>;
  basePath: string;
  errors: ValidationError[];
  /**
   * How a nested `$ref` is followed. Defaults to the merged OpenAPI document,
   * which is where a `<Type>ResourceProperties` schema's refs live.
   */
  resolveRef?: SchemaRefResolver;
}): void => {
  const unknownFields = collectUnknownFields(
    { schema: args.schema, value: args.properties },
    {
      resolveRef: args.resolveRef ?? resolveSchemaRef,
      isOpaque: isFormationExpression,
    }
  );

  for (const field of unknownFields) {
    args.errors.push({
      path: `${args.basePath}.${field.path}`,
      message: `Unknown ${args.resourceLabel} field '${field.path}'. Allowed: ${field.allowedFields.join(
        ', '
      )}`,
    });
  }
};

/**
 * Reports every field a schema level `required`s and the template lacks, at
 * every depth {@link pushUnknownFieldErrors} reads, so a nested object missing
 * its required field is refused at validate time rather than mid-apply. A
 * `ref`/`param`/`sub` resolves at deploy time and is never judged.
 */
export const pushRequiredFieldErrors = (args: {
  schema: SchemaWithProperties;
  properties: Record<string, unknown>;
  basePath: string;
  errors: ValidationError[];
  /**
   * Whether the top level's `required` applies: a template update is a patch,
   * so it may omit a top-level field; a nested object it sends is whole.
   */
  topLevel: boolean;
  /** How a nested `$ref` is followed, as for {@link pushUnknownFieldErrors}. */
  resolveRef?: SchemaRefResolver;
}): void => {
  const missing = collectMissingRequiredFields(
    { schema: args.schema, value: args.properties },
    {
      resolveRef: args.resolveRef ?? resolveSchemaRef,
      isOpaque: isFormationExpression,
    }
  );

  for (const field of missing) {
    if (field.topLevel && !args.topLevel) continue;
    args.errors.push({
      path: `${args.basePath}.${field.path}`,
      message: `\`${field.path}\` is required`,
    });
  }
};

/**
 * Refuses a value the schema's `enum` does not list, at every depth
 * {@link pushUnknownFieldErrors} reads, so a bad value is reported at validate
 * time rather than by the lib or the Postgres enum mid-apply. A
 * `ref`/`param`/`sub` resolves at deploy time and is never judged.
 */
export const pushFieldEnumErrors = (args: {
  schema: SchemaWithProperties;
  properties: Record<string, unknown>;
  basePath: string;
  errors: ValidationError[];
  /**
   * Top-level fields `pushFieldTypeErrors` already flagged: a `scope: 7` is one
   * mistake, and at apply time only `errors[0]` is ever thrown.
   */
  skipFields: Set<string>;
}): void => {
  const violations = collectEnumViolations(
    { schema: args.schema, value: args.properties },
    { resolveRef: resolveSchemaRef, isOpaque: isFormationExpression }
  );

  for (const violation of violations) {
    if (args.skipFields.has(violation.path)) continue;
    args.errors.push({
      path: `${args.basePath}.${violation.path}`,
      message: `\`${violation.path}\` must be one of: ${violation.allowed
        .map((member) => {
          return String(member);
        })
        .join(', ')}`,
    });
  }
};

/** Returns the fields it flagged, so the enum check can leave them alone. */
export const pushFieldTypeErrors = (args: {
  spec: ModuleOpenApiSpec;
  properties: Record<string, unknown>;
  basePath: string;
  errors: ValidationError[];
}): Set<string> => {
  const flagged = new Set<string>();

  for (const [fieldName, fieldSpec] of Object.entries(args.spec.fieldSpecs)) {
    const value = args.properties[fieldName];
    if (value === undefined || isFormationExpression(value)) continue;

    const message = fieldTypeError({ fieldName, fieldSpec, value });
    if (message) {
      args.errors.push({ path: `${args.basePath}.${fieldName}`, message });
      flagged.add(fieldName);
    }
  }

  return flagged;
};

/**
 * Refuses a declared bag value that is not a string, the rule
 * `readStringBag` applies to a request body, reported at validate time with
 * its path instead of failing the apply. An expression passes: it resolves to
 * a string at deploy.
 */
export const pushStringBagValueErrors = (args: {
  field: string;
  properties: Record<string, unknown>;
  basePath: string;
  errors: ValidationError[];
}): void => {
  const bag = args.properties[args.field];
  if (!isObjectRecord(bag) || isFormationExpression(bag)) return;
  for (const [key, value] of Object.entries(bag)) {
    if (typeof value === 'string' || isFormationExpression(value)) continue;
    args.errors.push({
      path: `${args.basePath}.${args.field}.${key}`,
      message: `\`${args.field}\` values must be strings`,
    });
  }
};
