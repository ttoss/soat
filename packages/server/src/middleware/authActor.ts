import { verifyActorAccessToken } from '../lib/actorIssuer';
import { actorGrant } from '../lib/workAuthority';
import type { ResolvedCredential } from './authOnBehalfOf';

/**
 * An actor access token, or undefined when it does not verify: the actor acts
 * as itself, pinned to its project, under the project's `actor_policy_ids`
 * bound to it, and every actor-owned route serves it alone.
 */
export const resolveActorToken = async (args: {
  token: string;
}): Promise<ResolvedCredential | undefined> => {
  const verified = await verifyActorAccessToken(args);
  if (!verified) return;
  const { actorId, projectPublicId } = verified;
  return {
    authUser: {
      oauthProjectPublicId: projectPublicId,
      actor: actorId,
      terms: {
        pinned: projectPublicId,
        grant: actorGrant({ actor: actorId }),
        caps: [],
        principal: { type: 'actor', id: actorId },
      },
    },
  };
};
