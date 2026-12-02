import { assertAdmitted, isAdmissionDeclared } from '../admission';
import type {
  FormationActor,
  FormationModuleAuthorization,
} from '../formationsTypes';
import { formationTarget } from '../formationTarget';
import { findProjectPublicId } from '../projects';
import { projectSteps } from '../srnNames';

/**
 * Asks the deployment's admission service about a create or update, with the
 * properties as resolved for this apply, so a deferred value is seen resolved.
 */
export const admitWrite = async (args: {
  authorization: FormationModuleAuthorization;
  operation: 'create' | 'update';
  properties: Record<string, unknown>;
  projectId: number;
  resourceId: string | null;
  actor: FormationActor;
}): Promise<void> => {
  const { authorization } = args;
  if ('operatorRegistered' in authorization) return;
  const action = authorization[args.operation];
  if (action === undefined || !isAdmissionDeclared(action)) return;
  const projectPublicId = await findProjectPublicId({ id: args.projectId });
  // A path is asked on its alias; the admission chain names the collection.
  const { path: _path, ...target } = await formationTarget({
    authorization,
    resourceId: args.resourceId,
    properties: args.properties,
  });
  await assertAdmitted({
    action,
    projectPublicId,
    resourceType: authorization.srnResourceType,
    chain: projectPublicId
      ? projectSteps({ projectId: projectPublicId, ...target })
      : null,
    body: args.properties,
    principal: args.actor.author,
  });
};
