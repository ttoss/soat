import { assertAdmitted, isAdmissionDeclared } from '../admission';
import type {
  FormationActor,
  FormationModuleAuthorization,
} from '../formationsTypes';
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
  await assertAdmitted({
    action,
    projectPublicId,
    resourceType: authorization.srnResourceType,
    chain: projectPublicId
      ? projectSteps({
          projectId: projectPublicId,
          type: authorization.srnResourceType,
          id: authorization.srnResourceId ?? args.resourceId ?? undefined,
        })
      : null,
    body: args.properties,
    principal: args.actor.author,
  });
};
