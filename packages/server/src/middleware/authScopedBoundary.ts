import {
  carriedPolicyIds,
  resolveBoundSets,
  resolveCarriedPolicies,
} from '../lib/attachedPolicies';
import type { DeniedPrincipal } from '../lib/authorizationDenial';
import { ownedBy, type OwnedPolicy } from '../lib/iam';
import { buildConsentPolicyFromScopeClaim } from '../lib/oauthConsent';
import {
  loadOrganizationConfinement,
  loadOwnedOrganizationsGrant,
} from '../lib/organizationAuthority';
import type { CapCarrier, GrantCarrier } from '../lib/policyCarrierRoles';
import type { PrincipalBound } from '../lib/principalBound';
import {
  type Bound,
  type Cap,
  docsBound,
  EVERYTHING,
  type Grant,
} from './authority';

/**
 * A cap's own `policy_ids`, read by its role, `${iam:ActorId}` bound to
 * `actorId`: naming none narrows nothing. A policy that no longer resolves
 * allows nothing, as on every carrier.
 */
export const capBound = (args: {
  carrier: CapCarrier;
  policyIds: unknown;
  actorId: string | null;
}): Bound => {
  const policyIds = carriedPolicyIds(args);
  if (policyIds === null) return EVERYTHING;
  return {
    allows: 'policies',
    load: async () => {
      const policies = await resolveCarriedPolicies({
        carrier: args.carrier,
        policyIds,
        actorId: args.actorId,
      });
      return policies ? [policies] : [];
    },
  };
};

/**
 * What a user holds: everything for an `admin`, else its policies and the
 * own resources of every organization it owns. A user holding neither holds nothing.
 */
export const userBound = (args: {
  role: 'admin' | 'user';
  userPublicId: string;
  policyIds: string[];
}): Bound => {
  if (args.role === 'admin') return EVERYTHING;
  // Read once per request: owning an organization is not revoked mid-request.
  let ownedOrganizations: Promise<OwnedPolicy[]> | undefined;
  return {
    allows: 'policies',
    load: async () => {
      ownedOrganizations ??= loadOwnedOrganizationsGrant({
        userPublicId: args.userPublicId,
      });
      const [own, owned] = await Promise.all([
        resolveCarriedPolicies({
          carrier: 'user',
          policyIds: args.policyIds,
          actorId: null,
        }),
        ownedOrganizations,
      ]);
      return [[...own, ...owned]];
    },
  };
};

export const userGrant = (args: {
  principal: DeniedPrincipal;
  role: 'admin' | 'user';
  userPublicId: string;
  policyIds: string[];
}): Grant => {
  return { principal: args.principal, holder: 'user', bound: userBound(args) };
};

/**
 * A stored key's own `policy_ids`, a cap. An organization key acts only in
 * its organization.
 */
export const keyBound = (args: {
  policyIds: unknown;
  organizationId: number | null;
}): Bound => {
  const { organizationId } = args;
  const own = capBound({
    carrier: 'apiKey',
    policyIds: args.policyIds,
    actorId: null,
  });
  if (organizationId === null) return own;
  return {
    allows: 'policies',
    load: async (pinned) => {
      const confinement = [
        await loadOrganizationConfinement({ organizationId }),
      ];
      return [
        ...(own.allows === 'policies' ? await own.load(pinned) : []),
        confinement,
      ];
    },
  };
};

/** An OAuth token's consented scope, rebuilt from its `scope` claim. */
export const oauthScopeCap = (args: {
  principal: DeniedPrincipal;
  projectPublicId: string;
  scopeClaim: string | undefined;
}): Cap => {
  return {
    principal: args.principal,
    kind: 'other',
    bound: docsBound([
      buildConsentPolicyFromScopeClaim({
        projectPublicId: args.projectPublicId,
        scopeClaim: args.scopeClaim,
      }),
    ]),
  };
};

/** An IAM token bound, carried by the token or by work one started. */
export const principalBoundCap = (args: {
  principal: DeniedPrincipal;
  bound: PrincipalBound;
}): Cap => {
  const { bound } = args;
  return {
    principal: args.principal,
    kind: 'other',
    bound:
      'unbounded' in bound
        ? EVERYTHING
        : {
            allows: 'policies',
            load: (pinned) => {
              return resolveBoundSets({ bound, pinned });
            },
          },
  };
};

/**
 * A resource's own `policy_ids`, read live when checked: its firings' or its
 * work's grant, `${iam:ActorId}` bound to `actorId`, each policy owned by its
 * stored owner or by the pinned project (`owner`). A resource no longer
 * stored, or one with no policy, grants nothing.
 */
export const ownPoliciesGrant = (args: {
  carrier: GrantCarrier;
  principal: DeniedPrincipal;
  policyIds: () => Promise<readonly string[] | null>;
  actorId: string | null;
  owner: 'stored' | 'pinned';
}): Grant => {
  return {
    principal: args.principal,
    holder: 'resource',
    bound: {
      allows: 'policies',
      load: async (pinned) => {
        const policies = await resolveCarriedPolicies({
          carrier: args.carrier,
          policyIds: await args.policyIds(),
          actorId: args.actorId,
        });
        if (args.owner === 'stored') return [policies];
        return [
          ownedBy({
            owner: pinned,
            documents: policies.map(({ document }) => {
              return document;
            }),
          }),
        ];
      },
    },
  };
};
