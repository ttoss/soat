import { verifyActorAccessToken } from '../lib/actorIssuer';
import { actorGrant } from '../lib/workAuthority';
import type { ResolvedCredential } from './authOnBehalfOf';

/**
 * An actor access token, or undefined when it does not verify: the actor acts
 * as itself, pinned to its project, under its actor token's `policy_ids`
 * capped by the project's `actor_policy_ids`, both bound to the actor, and
 * every actor-owned route serves it alone.
 */
export const resolveActorToken = async (args: {
  token: string;
}): Promise<ResolvedCredential | undefined> => {
  const verified = await verifyActorAccessToken(args);
  if (!verified) return;
  const { actorId, actorTokenId, projectPublicId } = verified;
  return {
    authUser: {
      oauthProjectPublicId: projectPublicId,
      actor: actorId,
      terms: {
        pinned: projectPublicId,
        grant: actorGrant({ actorToken: actorTokenId, actor: actorId }),
        caps: [
          { kind: 'project_actors', project: projectPublicId, actor: actorId },
        ],
        principal: { type: 'actor', id: actorId },
      },
    },
  };
};
