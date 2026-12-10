import createDebug from 'debug';
import { DomainError } from 'src/errors';

import {
  type FormationSrnOf,
  isRefAttr,
  parseRefAttr,
  resolveRefs,
} from './formationsHelpers';
import { normalizeDeclaredProperties } from './formationsProperties';
import { getFormationModule } from './formationsRegistry';
import { isSensitiveAttribute } from './formationsSensitive';
import type { FormationTemplate } from './formationsTypes';
import { isPlainObject } from './plainObject';

const log = createDebug('naturali-engine:formations');

/** What a `ref_attr` reads: the attribute's string value, or why there is none. */
const readRefAttr = async (args: {
  refAttr: string;
  template: FormationTemplate;
  resolvedIds: Map<string, string>;
  projectId: number;
}): Promise<{ value: string } | { reason: string }> => {
  const parsed = parseRefAttr(args.refAttr);
  if (!parsed) return { reason: 'it has no dot separator' };
  const { logicalId, attrName } = parsed;
  const physicalId = args.resolvedIds.get(logicalId);
  if (physicalId === undefined) {
    return { reason: `'${logicalId}' has no physical id` };
  }
  // `resolvedIds` holds only the template's own logical ids, so a resolved id
  // always has a declaration.
  const resourceType = args.template.resources[logicalId].type;
  // The write refuses this shape, so only a template stored before the rule can
  // reach here — and it reaches here on every re-deploy of that formation.
  if (isSensitiveAttribute({ resourceType, attrName })) {
    return { reason: `'${attrName}' is a credential` };
  }
  const mod = getFormationModule({ resourceType });
  if (!mod?.getAttributes) {
    return {
      reason: `resource type '${resourceType}' publishes no attributes`,
    };
  }
  const attrs = await mod.getAttributes({
    physicalResourceId: physicalId,
    projectId: args.projectId,
  });
  const value = attrs[attrName];
  if (typeof value !== 'string') {
    return { reason: `'${logicalId}' publishes no string '${attrName}'` };
  }
  return { value };
};

/**
 * `value` with each `ref_attr` replaced by the attribute it names. Every named
 * resource is written first (`buildDependencyGraph`), so one that does not
 * resolve fails the write rather than reaching it as an expression.
 */
const resolveRefAttrs = async (args: {
  value: unknown;
  template: FormationTemplate;
  resolvedIds: Map<string, string>;
  projectId: number;
}): Promise<unknown> => {
  const { value } = args;
  if (isRefAttr(value)) {
    const read = await readRefAttr({ ...args, refAttr: value.ref_attr });
    if ('value' in read) return read.value;
    throw new DomainError(
      'VALIDATION_FAILED',
      `ref_attr '${value.ref_attr}' did not resolve: ${read.reason}.`,
      { ref_attr: value.ref_attr }
    );
  }
  if (Array.isArray(value)) {
    return Promise.all(
      value.map((item) => {
        return resolveRefAttrs({ ...args, value: item });
      })
    );
  }
  if (isPlainObject(value)) {
    const entries = await Promise.all(
      Object.entries(value).map(async ([key, item]) => {
        return [key, await resolveRefAttrs({ ...args, value: item })] as const;
      })
    );
    return Object.fromEntries(entries);
  }
  return value;
};

/**
 * A declaration's properties as the module writes them: `ref_attr`, then the
 * other expressions, resolved, and keyed the way its `read()` reports them, so
 * a camelCase template never compares its own keys against a snake_case read.
 */
export const resolveDeclaredProperties = async (args: {
  properties: Record<string, unknown>;
  template: FormationTemplate;
  resolvedIds: Map<string, string>;
  srnOf: FormationSrnOf;
  projectId: number;
}): Promise<Record<string, unknown>> => {
  const withAttributes = await resolveRefAttrs({
    ...args,
    value: args.properties,
  });
  return normalizeDeclaredProperties(
    resolveRefs(withAttributes, args.resolvedIds, args.srnOf) as Record<
      string,
      unknown
    >
  );
};

export const resolveFormationOutputs = async (args: {
  template: FormationTemplate;
  resolvedIds: Map<string, string>;
  srnOf: FormationSrnOf;
  projectId: number;
}): Promise<Record<string, string>> => {
  const { template, resolvedIds, projectId } = args;
  const outputs: Record<string, string> = {};
  if (!template.outputs) return outputs;
  for (const [outputName, outputValue] of Object.entries(template.outputs)) {
    try {
      if (isRefAttr(outputValue)) {
        const read = await readRefAttr({
          refAttr: outputValue.ref_attr,
          template,
          resolvedIds,
          projectId,
        });
        if ('value' in read) {
          outputs[outputName] = read.value;
        } else {
          log(
            'resolveFormationOutputs: skipping %s, ref_attr %s',
            outputName,
            outputValue.ref_attr
          );
        }
      } else {
        const resolved = resolveRefs(outputValue, resolvedIds, args.srnOf);
        if (typeof resolved === 'string') outputs[outputName] = resolved;
      }
    } catch {
      // Skip unresolvable outputs
    }
  }
  return outputs;
};

/**
 * Resolves the top-level template `metadata` block against the deploy-time
 * parameters and created resources. `workingTemplate.metadata` already has
 * `param`/`sub` parameter tokens substituted; this applies `ref` (and
 * resource-`sub`) resolution to physical ids, mirroring resource properties.
 * Returns null when the template declares no metadata.
 */
export const resolveFormationMetadata = (
  workingTemplate: FormationTemplate,
  resolvedIds: Map<string, string>,
  srnOf: FormationSrnOf
): Record<string, unknown> | null => {
  if (workingTemplate.metadata === undefined) return null;
  return resolveRefs(workingTemplate.metadata, resolvedIds, srnOf) as Record<
    string,
    unknown
  >;
};
