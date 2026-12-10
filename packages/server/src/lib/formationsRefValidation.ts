/**
 * Reference validation for a formation template: the `ref` / `param` / `sub`
 * tokens that may appear at any substitution site, and the `ref_attr`
 * expressions resource properties and the `outputs` block may carry.
 */

import {
  collectParamRefs,
  collectRefAttrs,
  collectRefs,
  intrinsicKind,
  parseRefAttr,
} from './formationsHelpers';
import { getFormationModule } from './formationsRegistry';
import { isSensitiveAttribute } from './formationsSensitive';
import type { ValidationError } from './formationsTypes';
import { isPlainObject } from './plainObject';

// ── Ref / Param Token Validation ──────────────────────────────────────────

// Validates `ref` and `param`/`sub` tokens anywhere within `value`, attributing
// every error to `path`. Shared by resource `properties`, the top-level
// `outputs`, and `metadata` substitution sites.
export const validateRefAndParamTokens = (
  value: unknown,
  path: string,
  logicalIds: Set<string>,
  paramNames: Set<string>
): ValidationError[] => {
  const errors: ValidationError[] = [];
  for (const ref of collectRefs(value)) {
    if (!logicalIds.has(ref)) {
      errors.push({
        path,
        message: `Referenced resource '${ref}' does not exist in template`,
      });
    }
  }
  for (const ref of collectParamRefs(value)) {
    // A sub token may also name a resource logical id (resolved to the
    // physical id at apply time).
    if (logicalIds.has(ref)) continue;
    if (!paramNames.has(ref)) {
      errors.push({
        path,
        message: `'${ref}' is neither a parameter nor a resource logical id`,
      });
    }
  }
  return errors;
};

// ── ref_attr Validation ───────────────────────────────────────────────────

// A declaration that is not an object has already been reported by
// `validateResourceDeclaration`; this asks only whether its type is readable.
const readResourceType = (decl: unknown): string | undefined => {
  if (!isPlainObject(decl)) return undefined;
  return typeof decl.type === 'string' ? decl.type : undefined;
};

const refAttrError = (args: {
  refAttr: string;
  resources: Record<string, unknown>;
  logicalIds: Set<string>;
  requirePublisher: boolean;
}): string | null => {
  const parsed = parseRefAttr(args.refAttr);
  if (!parsed) {
    return `ref_attr '${args.refAttr}' must be in the form '<ResourceName>.<attribute>'`;
  }
  const { logicalId, attrName } = parsed;
  if (!args.logicalIds.has(logicalId)) {
    return `Referenced resource '${logicalId}' does not exist in template`;
  }
  const resourceType = readResourceType(args.resources[logicalId]);
  if (!resourceType) return null;
  if (isSensitiveAttribute({ resourceType, attrName })) {
    return `Attribute '${attrName}' of resource '${logicalId}' is a credential and cannot be read by a ref_attr — a formation is readable by anyone holding formations:GetFormation. Read it from the resource's own secret route instead.`;
  }
  const mod = getFormationModule({ resourceType });
  if (args.requirePublisher && mod && !mod.getAttributes) {
    return `Resource '${logicalId}' (${resourceType}) publishes no attributes; name its id with { "ref": "${logicalId}" }`;
  }
  return null;
};

/**
 * Every `ref_attr` within `value`: well formed and naming a resource of the
 * template. `requirePublisher`: a property fails its deploy when the attribute
 * does not resolve, so it must name a type that publishes attributes; an
 * output that does not resolve is left out.
 */
export const validateRefAttrs = (args: {
  value: unknown;
  path: string;
  resources: Record<string, unknown>;
  logicalIds: Set<string>;
  requirePublisher: boolean;
}): ValidationError[] => {
  return collectRefAttrs(args.value).flatMap((refAttr) => {
    const message = refAttrError({ ...args, refAttr });
    return message ? [{ path: args.path, message }] : [];
  });
};

// ── Output Ref Validation ─────────────────────────────────────────────────

// The deploy keeps an output only when it resolves to a string, so any other
// value would be dropped without a word.
const resolvesToString = (value: unknown): boolean => {
  return typeof value === 'string' || intrinsicKind(value) !== null;
};

export const validateOutputRefs = (args: {
  outputs: Record<string, unknown>;
  resources: Record<string, unknown>;
  logicalIds: Set<string>;
  paramNames: Set<string>;
}): ValidationError[] => {
  const { outputs, resources, logicalIds, paramNames } = args;
  const errors: ValidationError[] = [];
  for (const [outputName, outputValue] of Object.entries(outputs)) {
    const path = `outputs.${outputName}`;
    if (!resolvesToString(outputValue)) {
      errors.push({
        path,
        message:
          'An output must be a string or one of { "ref" }, { "srn" }, { "param" }, { "sub" }, { "ref_attr" }; any other value resolves to nothing',
      });
      continue;
    }
    errors.push(
      ...validateRefAndParamTokens(outputValue, path, logicalIds, paramNames)
    );
    errors.push(
      ...validateRefAttrs({
        value: outputValue,
        path,
        resources,
        logicalIds,
        requirePublisher: false,
      })
    );
  }
  return errors;
};
