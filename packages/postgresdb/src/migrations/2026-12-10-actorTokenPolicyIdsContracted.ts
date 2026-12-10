import { defineMigration } from '@ttoss/postgresdb';

import {
  actorTokenPolicyIds,
  holdsActorTokenWithoutPolicies,
} from './2026-12-10-actorTokenPolicyIds';

/**
 * contract-of: 2026-12-10-actor-token-policy-ids
 *
 * Fills again the `policy_ids` of each actor token the previous release minted
 * naming none while the expand deployed.
 */
export const actorTokenPolicyIdsContracted = defineMigration({
  name: '2026-12-10-actor-token-policy-ids-contracted',
  description:
    "Sets each actor token's policy_ids to its project's actor_policy_ids where the previous release left it empty.",
  isApplied: async (context) => {
    return !(await holdsActorTokenWithoutPolicies(context));
  },
  up: async (context) => {
    await actorTokenPolicyIds.up(context);
  },
});
