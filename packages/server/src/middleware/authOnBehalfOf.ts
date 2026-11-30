import type { AuthUser } from '../Context';
import { issuingKeyProject, requestOnBehalfOf } from '../lib/onBehalfOf';
import { callbackToolContextLayer } from '../lib/toolContextLayer';
import type { Authority } from './authority';

/** A credential resolved before its authority is built: who it is, and its stated terms. */
export type ResolvedCredential = {
  authUser: Omit<AuthUser, keyof Authority>;
};

/**
 * A request carrying a tool call's assertion runs as its credential (a key, or
 * an IAM token held to its bound), pinned to the key's project and capped by
 * the authority of the work that call was sent for, which the assertion
 * carries sealed: a tool server calling back acts no further than that work,
 * and carries the `tool_context` layer that work pins.
 */
export const withOnBehalfOf = (args: {
  headers: Record<string, string | string[] | undefined>;
  resolved: ResolvedCredential;
}): ResolvedCredential => {
  const { authUser } = args.resolved;
  const projectPublicId = issuingKeyProject(authUser);
  const asserted = requestOnBehalfOf({
    headers: args.headers,
    keyProjectPublicId: projectPublicId,
  });
  if (!asserted || !projectPublicId) return args.resolved;
  const { principal, principalIssuedAt, caps, toolContext } =
    asserted.authority;
  // `actsForOf` prefers the token's principal: its issue time goes with it.
  const assertsActsFor = principal && !authUser.iamToken?.principal;
  const layer = callbackToolContextLayer({
    credential: authUser.toolContextLayer,
    asserted: toolContext,
  });
  return {
    authUser: {
      ...authUser,
      ...(layer ? { toolContextLayer: layer } : {}),
      onBehalfOf: asserted.onBehalfOf,
      actor: asserted.onBehalfOf.actor_id,
      ...(principal ? { onBehalfOfPrincipal: principal } : {}),
      ...(assertsActsFor ? { actsForIssuedAt: principalIssuedAt } : {}),
      terms: {
        ...authUser.terms,
        pinned: projectPublicId,
        caps: [
          ...authUser.terms.caps,
          ...caps.map(({ by, sets }) => {
            return {
              kind: 'bound' as const,
              bound: { policySets: sets },
              by,
            };
          }),
        ],
      },
    },
  };
};
