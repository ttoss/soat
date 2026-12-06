import type { PolicyDocument } from './iam';
import { ACTOR_ID_VARIABLE } from './iamConditionKeys';
import { IAM_CONDITIONS } from './iamEngine';

export { ACTOR_ID_VARIABLE };

/** `document` with `${iam:ActorId}` replaced by the caller's actor id. */
export const bindPolicyVariables = (args: {
  document: PolicyDocument;
  actorId: string | null | undefined;
}): PolicyDocument => {
  return IAM_CONDITIONS.bindVariables({
    document: args.document,
    values: { [ACTOR_ID_VARIABLE]: args.actorId },
  });
};
