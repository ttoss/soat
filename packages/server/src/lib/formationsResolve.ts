import createDebug from 'debug';

import { DomainError } from '../errors';
import {
  type FormationSrnOf,
  isRefAttr,
  parseRefAttr,
  resolveRefs,
} from './formationsHelpers';
import { normalizeDeclaredProperties } from './formationsProperties';
import { getFormationModule } from './formationsRegistry';
import { isSensitiveAttribute } from './formationsSensitive';
import type { FormationTemplate, RefAttrExpression } from './formationsTypes';

const log = createDebug('naturali-engine:formations');

type RefAttrResolution = { value: string } | { unresolved: string };

/** `X.attr` as the deploy reads it: the attribute X's module publishes now. */
const resolveRefAttr = async (args: {
  refAttr: string;
  template: FormationTemplate;
  resolvedIds: ReadonlyMap<string, string>;
  projectId: number;
}): Promise<RefAttrResolution> => {
  const parsed = parseRefAttr(args.refAttr);
  if (!parsed) return { unresolved: 'missing dot separator' };
  const { logicalId, attrName } = parsed;
  const physicalId = args.resolvedIds.get(logicalId);
  if (physicalId === undefined) {
    return { unresolved: `'${logicalId}' has no physical id` };
  }
  // `resolvedIds` holds only the template's own logical ids, so a resolved id
  // always has a declaration.
  const resourceType = args.template.resources[logicalId].type;
  // Validation refuses this shape; a template already stored can still hold it.
  if (isSensitiveAttribute({ resourceType, attrName })) {
    return { unresolved: `'${attrName}' is a credential` };
  }
  const mod = getFormationModule({ resourceType });
  if (!mod?.getAttributes) {
    return { unresolved: `${resourceType} publishes no attributes` };
  }
  const attrs = await mod.getAttributes({
    physicalResourceId: physicalId,
    projectId: args.projectId,
  });
  if (typeof attrs[attrName] !== 'string') {
    return {
      unresolved: `'${logicalId}' publishes no string attribute '${attrName}'`,
    };
  }
  return { value: attrs[attrName] };
};

// Every `ref_attr` in `value`, at any depth, replaced by what `replace` answers.
const replaceRefAttrs = async (args: {
  value: unknown;
  replace: (expression: RefAttrExpression) => Promise<unknown>;
}): Promise<unknown> => {
  const { value, replace } = args;
  if (isRefAttr(value)) return replace(value);
  if (Array.isArray(value)) {
    return Promise.all(
      value.map((item) => {
        return replaceRefAttrs({ value: item, replace });
      })
    );
  }
  if (typeof value === 'object' && value !== null) {
    const entries = await Promise.all(
      Object.entries(value).map(async ([key, item]) => {
        return [key, await replaceRefAttrs({ value: item, replace })] as const;
      })
    );
    return Object.fromEntries(entries);
  }
  return value;
};

/**
 * A resource's properties as its write receives them: every `ref_attr`, `ref`,
 * `srn` and resource `sub` resolved. The dependency graph applies each named
 * resource first, so a `ref_attr` resolving to nothing fails the resource
 * rather than writing the expression. Keys are normalized here, at the top of
 * the pipeline, so the diff and the `lastAppliedProperties` snapshot are keyed
 * the way the module's `read()` reports them.
 */
export const resolveResourceProperties = async (args: {
  properties: Record<string, unknown>;
  template: FormationTemplate;
  resolvedIds: Map<string, string>;
  srnOf: FormationSrnOf;
  projectId: number;
}): Promise<Record<string, unknown>> => {
  const withAttributes = await replaceRefAttrs({
    value: args.properties,
    replace: async ({ ref_attr: refAttr }) => {
      const resolution = await resolveRefAttr({ ...args, refAttr });
      if ('value' in resolution) return resolution.value;
      throw new DomainError(
        'VALIDATION_FAILED',
        `ref_attr '${refAttr}' resolves to nothing: ${resolution.unresolved}.`
      );
    },
  });
  return normalizeDeclaredProperties(
    resolveRefs(withAttributes, args.resolvedIds, args.srnOf) as Record<
      string,
      unknown
    >
  );
};

/**
 * What a plan previews: each `ref_attr` naming a resource that exists resolved
 * against it now, any other left as the expression.
 */
export const previewPropertyRefAttrs = async (args: {
  properties: Record<string, unknown>;
  template: FormationTemplate;
  resolvedIds: ReadonlyMap<string, string>;
  projectId: number;
}): Promise<Record<string, unknown>> => {
  return (await replaceRefAttrs({
    value: args.properties,
    replace: async (expression) => {
      const resolution = await resolveRefAttr({
        ...args,
        refAttr: expression.ref_attr,
      });
      return 'value' in resolution ? resolution.value : expression;
    },
  })) as Record<string, unknown>;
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
        const resolution = await resolveRefAttr({
          refAttr: outputValue.ref_attr,
          template,
          resolvedIds,
          projectId,
        });
        if ('value' in resolution) {
          outputs[outputName] = resolution.value;
        } else {
          log(
            'resolveFormationOutputs: skipping ref_attr "%s": %s',
            outputValue.ref_attr,
            resolution.unresolved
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
