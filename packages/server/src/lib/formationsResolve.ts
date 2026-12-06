import createDebug from 'debug';

import {
  type FormationSrnOf,
  isRefAttr,
  parseRefAttr,
  resolveRefs,
} from './formationsHelpers';
import { getFormationModule } from './formationsRegistry';
import { isSensitiveAttribute } from './formationsSensitive';
import type { FormationTemplate } from './formationsTypes';

const log = createDebug('naturali-engine:formations');

const resolveRefAttrOutput = async (
  refAttrStr: string,
  template: FormationTemplate,
  resolvedIds: Map<string, string>,
  projectId: number
): Promise<string | undefined> => {
  const parsed = parseRefAttr(refAttrStr);
  if (!parsed) {
    log(
      'resolveFormationOutputs: skipping ref_attr "%s" — missing dot separator',
      refAttrStr
    );
    return undefined;
  }
  const { logicalId, attrName } = parsed;
  const physicalId = resolvedIds.get(logicalId);
  if (physicalId === undefined) {
    log(
      'resolveFormationOutputs: skipping ref_attr "%s" — no physical ID for "%s"',
      refAttrStr,
      logicalId
    );
    return undefined;
  }
  // `resolvedIds` holds only the template's own logical ids, so a resolved id
  // always has a declaration.
  const resourceType = template.resources[logicalId].type;
  // The write refuses this shape, so only a template stored before the rule can
  // reach here — and it reaches here on every re-deploy of that formation.
  if (isSensitiveAttribute({ resourceType, attrName })) {
    log(
      'resolveFormationOutputs: refusing ref_attr "%s" — "%s" is a credential',
      refAttrStr,
      attrName
    );
    return undefined;
  }
  const mod = getFormationModule({ resourceType });
  if (!mod?.getAttributes) {
    log(
      'resolveFormationOutputs: skipping ref_attr "%s" — resource type "%s" has no getAttributes',
      refAttrStr,
      resourceType
    );
    return undefined;
  }
  const attrs = await mod.getAttributes({
    physicalResourceId: physicalId,
    projectId,
  });
  if (typeof attrs[attrName] !== 'string') {
    log(
      'resolveFormationOutputs: skipping ref_attr "%s" — attribute "%s" not found in resource "%s"',
      refAttrStr,
      attrName,
      logicalId
    );
    return undefined;
  }
  return attrs[attrName];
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
        const value = await resolveRefAttrOutput(
          outputValue.ref_attr,
          template,
          resolvedIds,
          projectId
        );
        if (value !== undefined) outputs[outputName] = value;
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
