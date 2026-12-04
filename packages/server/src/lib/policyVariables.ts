import type { PolicyDocument } from './iam';
import { ACTOR_ID_VARIABLE } from './iamConditionKeys';
import { IAM_CONDITIONS } from './iamEngine';

export { ACTOR_ID_VARIABLE };

/** The `${...}` references in `value` that name no policy variable. */
export const unknownPolicyVariables = IAM_CONDITIONS.unknownVariables;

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
