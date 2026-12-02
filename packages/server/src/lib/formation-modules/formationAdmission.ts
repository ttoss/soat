import { assertAdmitted, isAdmissionDeclared } from '../admission';
import type {
  FormationActor,
  FormationModuleAuthorization,
} from '../formationsTypes';
import { findProjectPublicId } from '../projects';
import { projectSteps, type SrnParent } from '../srnNames';

type SrnAuthorization = Exclude<
  FormationModuleAuthorization,
  { operatorRegistered: true }
>;

/** The steps below the project the write targets, its parent's included. */
const admittedTarget = async (args: {
  authorization: SrnAuthorization;
  properties: Record<string, unknown>;
  resourceId: string | null;
}): Promise<{ parent?: SrnParent; type: string; id?: string }> => {
  const { parent, srnResourceType, srnResourceId } = args.authorization;
  const id = args.resourceId ?? undefined;
  if (!parent) return { type: srnResourceType, id: srnResourceId ?? id };
  const parentId = args.resourceId
    ? await parent.stored(args.resourceId)
    : parent.declared(args.properties);
  if (!parentId) return { type: parent.type };
  return {
    parent: { type: parent.type, id: parentId },
    type: srnResourceType,
    id,
  };
};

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
  const target = await admittedTarget({ ...args, authorization });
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
