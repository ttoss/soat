import type { Context } from 'src/Context';
import {
  createActorToken,
  findActorTokenActorScope,
  validateActorTokenAudience,
} from 'src/lib/actorTokens';
import type { Transaction } from 'src/lib/dbTransaction';

import { requireAuth, resolveWriteProjectId } from './helpers';

/**
 * The one way a request mints an actor token: `actors:CreateActorToken` on the
 * actor, then the writer rule on `policyIds`. `POST /actor-tokens` and a
 * sign-in's verify both cross it.
 */
export const mintActorToken = async (args: {
  ctx: Context;
  actorId: string;
  audience: unknown;
  policyIds: string[] | undefined;
  beforeIssue: ((transaction: Transaction) => Promise<void>) | null;
}) => {
  const { ctx } = args;
  requireAuth(ctx);
  const audience = validateActorTokenAudience(args.audience);
  const scope = await findActorTokenActorScope({ actorId: args.actorId });
  await resolveWriteProjectId({
    ctx,
    projectPublicId: scope.projectPublicId,
    action: 'actors:CreateActorToken',
    resourceType: 'actor',
    resourceId: args.actorId,
  });
  return createActorToken({
    actorId: args.actorId,
    audience,
    policyIds: args.policyIds,
    writer: ctx.authUser,
    beforeIssue: args.beforeIssue,
  });
};
