import { authorizationDenied } from '../authorizationDenial';
import type {
  FormationActor,
  FormationModuleAuthorization,
} from '../formationsTypes';
import { formationTarget } from '../formationTarget';
import {
  assertPathWriteAllowed,
  type PathWriteIsAllowed,
} from '../pathWriteAccess';
import { findProjectPublicId } from '../projects';
import { projectSrn } from '../srnNames';
import { buildRequestTagContext, readNullableTagBag } from '../tags';

/**
 * A create asked again on what it writes as resolved for this apply: the
 * pre-flight asks a path or a parent resolved only at deploy on the
 * collection, which a narrower grant does not reach.
 */
export const checkCreateTarget = async (args: {
  authorization: FormationModuleAuthorization;
  properties: Record<string, unknown>;
  projectId: number;
  actor: FormationActor;
}): Promise<void> => {
  const { authorization, properties, actor } = args;
  if ('operatorRegistered' in authorization) return;
  const { createPath, parent } = authorization;
  if (!createPath && !parent) return;
  const projectPublicId = await findProjectPublicId({ id: args.projectId });
  const requestTags = readNullableTagBag(properties.tags) ?? {};
  if (createPath) {
    await assertPathWriteAllowed({
      pathWrite: { isAllowed: actor.isAllowed, action: authorization.create },
      projectPublicId,
      resourceType: authorization.srnResourceType,
      key: () => {
        return createPath.key(properties);
      },
      tags: { request: requestTags },
    });
    return;
  }
  const { path: _path, ...target } = await formationTarget({
    authorization,
    resourceId: null,
    properties,
  });
  const denied = {
    action: authorization.create,
    resource: projectSrn({ projectId: projectPublicId, ...target }),
  };
  // The deploying credential takes the request tags a REST create is judged with.
  const isAllowed: PathWriteIsAllowed = actor.isAllowed;
  const allowed = await isAllowed({
    projectPublicId,
    ...denied,
    context: buildRequestTagContext(requestTags),
  });
  if (allowed) return;
  throw authorizationDenied({
    ...(isAllowed.refusedBy?.(denied) ?? {
      principal: { type: 'caller', id: null },
      denial: null,
    }),
    denied: [denied],
  });
};
