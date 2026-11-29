import type {
  FormationActor,
  FormationModuleAuthorization,
} from '../formationsTypes';
import { assertPathWriteAllowed } from '../pathWriteAccess';
import { findProjectPublicId } from '../projects';
import { readNullableTagBag } from '../tags';

/**
 * A path-addressed create, asked on the path it writes as resolved for this
 * apply: the pre-flight could only ask on `*` for a path resolved at deploy.
 */
export const checkCreatePath = async (args: {
  authorization: FormationModuleAuthorization;
  properties: Record<string, unknown>;
  projectId: number;
  actor: FormationActor;
}): Promise<void> => {
  const { authorization, properties } = args;
  if ('operatorRegistered' in authorization) return;
  const { createPath } = authorization;
  if (!createPath) return;
  await assertPathWriteAllowed({
    pathWrite: {
      isAllowed: args.actor.isAllowed,
      action: authorization.create,
    },
    projectPublicId: await findProjectPublicId({ id: args.projectId }),
    resourceType: authorization.srnResourceType,
    key: () => {
      return createPath.key(properties);
    },
    tags: { request: readNullableTagBag(properties.tags) ?? {} },
  });
};
