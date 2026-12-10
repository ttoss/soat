import type { Context } from '../Context';
import type { DeniedPrincipal } from '../lib/authorizationDenial';
import { RESOURCE_GRANT_READINGS } from '../lib/resourceGrantCarriers';
import { resourcePolicyIds } from '../lib/resourceGrants';
import type {
  AuthorityCap,
  AuthorityGrant,
  CredentialTerms,
  ResourceGrant,
  WorkAuthority,
} from '../lib/workAuthority';
import {
  type AuthorityTerms,
  type Cap,
  type Grant,
  NOTHING,
} from './authority';
import {
  capBound,
  keyBound,
  oauthScopeCap,
  ownPoliciesGrant,
  principalBoundCap,
  userGrant,
} from './authScopedBoundary';

type UserRow = { publicId: string; role: string; policyIds: string[] };
type KeyRow = {
  publicId: string;
  policyIds: string[];
  organizationId: number | null;
};

/** Rows the caller already loaded, so authenticating costs no second read. */
export type PreloadedRows = { user?: UserRow; key?: KeyRow };

const roleOf = (role: string): 'admin' | 'user' => {
  return role === 'admin' ? 'admin' : 'user';
};

const loadUser = async (args: {
  publicId: string;
  db: Context['db'];
  preloaded?: PreloadedRows;
}): Promise<UserRow | null> => {
  if (args.preloaded?.user?.publicId === args.publicId) {
    return args.preloaded.user;
  }
  const user = await args.db.User.findOne({
    where: { publicId: args.publicId },
    attributes: ['publicId', 'role', 'policyIds'],
  });
  return user
    ? {
        publicId: user.publicId as string,
        role: user.role as string,
        policyIds: user.policyIds,
      }
    : null;
};

const loadKey = async (args: {
  publicId: string;
  db: Context['db'];
  preloaded?: PreloadedRows;
}): Promise<KeyRow | null> => {
  if (args.preloaded?.key?.publicId === args.publicId) {
    return args.preloaded.key;
  }
  const key = await args.db.ApiKey.findOne({
    where: { publicId: args.publicId },
    attributes: ['publicId', 'policyIds', 'organizationId'],
  });
  return key
    ? {
        publicId: key.publicId as string,
        policyIds: key.policyIds,
        organizationId: key.organizationId,
      }
    : null;
};

const denied = (principal: CredentialTerms['principal']): DeniedPrincipal => {
  return { type: principal.type, id: principal.id };
};

type CapArgs<K extends AuthorityCap['kind']> = {
  cap: Extract<AuthorityCap, { kind: K }>;
  terms: CredentialTerms;
  replayed: boolean;
  db: Context['db'];
  preloaded?: PreloadedRows;
};

/** Whose grant it is, as a refusal names it. */
const holderOf = (grant: AuthorityGrant): DeniedPrincipal => {
  switch (grant.holder) {
    case 'user':
      return { type: 'user', id: grant.user };
    case 'resource': {
      const reading = RESOURCE_GRANT_READINGS[grant.carrier];
      return {
        type: reading.principal,
        id: reading.named === 'actor' ? (grant.actor ?? null) : grant.id,
      };
    }
  }
};

/** A resource's own `policy_ids`, read live as its carrier's reading says. */
const resourceGrantOf = (grant: ResourceGrant): Grant => {
  const reading = RESOURCE_GRANT_READINGS[grant.carrier];
  return ownPoliciesGrant({
    carrier: reading.carrier,
    principal: holderOf(grant),
    policyIds: () => {
      return resourcePolicyIds(grant);
    },
    actorId: reading.actor === 'bound' ? (grant.actor ?? null) : null,
    owner: reading.owner,
  });
};

/** A stated grant as the evaluator reads it; null for a user no longer stored. */
const grantOf = async (args: {
  grant: AuthorityGrant;
  principal: DeniedPrincipal;
  db: Context['db'];
  preloaded?: PreloadedRows;
}): Promise<Grant | null> => {
  const { grant, principal } = args;
  if (grant.holder === 'user') {
    const user = await loadUser({ ...args, publicId: grant.user });
    return user
      ? userGrant({
          principal,
          role: roleOf(user.role),
          userPublicId: user.publicId,
          policyIds: user.policyIds,
        })
      : null;
  }
  return resourceGrantOf(grant);
};

/**
 * Another holder's grant as a cap: what it allows, read live, naming the
 * holder. A user no longer stored allows nothing.
 */
const grantCap = async (args: CapArgs<'grant'>): Promise<Cap> => {
  const { grant } = args.cap;
  const principal = holderOf(grant);
  const resolved = await grantOf({ ...args, grant, principal });
  return { principal, kind: 'other', bound: resolved?.bound ?? NOTHING };
};

/**
 * Only the presenting key's own `policy_ids` on a live request narrow as
 * `key_policies`; on replayed work every cap is beyond the key.
 */
const keyCap = async (args: CapArgs<'key'>): Promise<Cap> => {
  const { cap, terms } = args;
  const key = await loadKey({ ...args, publicId: cap.key });
  const own =
    !args.replayed &&
    terms.principal.type === 'api_key' &&
    terms.principal.id === cap.key;
  return {
    principal: { type: 'api_key', id: cap.key },
    kind: own ? 'key_policies' : 'other',
    bound: key
      ? keyBound({
          policyIds: key.policyIds,
          organizationId: key.organizationId,
        })
      : NOTHING,
  };
};

/**
 * A project's `agent_policy_ids`, read live as a cap; a project no longer
 * stored allows nothing.
 */
const projectAgentsCap = async (
  args: CapArgs<'project_agents'>
): Promise<Cap> => {
  const { project } = args.cap;
  const row = await args.db.Project.findOne({
    where: { publicId: project },
    attributes: ['agentPolicyIds'],
  });
  return {
    principal: { type: 'project', id: project },
    kind: 'other',
    bound: row
      ? capBound({
          carrier: 'projectAgentPolicyIds',
          policyIds: row.agentPolicyIds,
          actorId: null,
        })
      : NOTHING,
  };
};

/**
 * A project's `actor_policy_ids` over an actor token, read live, with
 * `${iam:ActorId}` bound to the token's actor; a project no longer stored
 * allows nothing.
 */
const projectActorsCap = async (
  args: CapArgs<'project_actors'>
): Promise<Cap> => {
  const { project, actor } = args.cap;
  const row = await args.db.Project.findOne({
    where: { publicId: project },
    attributes: ['actorPolicyIds'],
  });
  return {
    principal: { type: 'project', id: project },
    kind: 'other',
    bound: row
      ? capBound({
          carrier: 'projectActorPolicyIds',
          policyIds: row.actorPolicyIds,
          actorId: actor,
        })
      : NOTHING,
  };
};

const scopeCap = (args: CapArgs<'scope'>): Cap => {
  const { terms } = args;
  const credential = denied(terms.principal);
  if (terms.pinned === null) {
    return { principal: credential, kind: 'other', bound: NOTHING };
  }
  return oauthScopeCap({
    principal: credential,
    projectPublicId: terms.pinned,
    scopeClaim: args.cap.scope ?? undefined,
  });
};

/** One stated cap as the evaluator reads it. */
const capOf = (args: CapArgs<AuthorityCap['kind']>): Promise<Cap> | Cap => {
  const { cap } = args;
  switch (cap.kind) {
    case 'grant':
      return grantCap({ ...args, cap });
    case 'key':
      return keyCap({ ...args, cap });
    case 'scope':
      return scopeCap({ ...args, cap });
    case 'project_agents':
      return projectAgentsCap({ ...args, cap });
    case 'project_actors':
      return projectActorsCap({ ...args, cap });
    case 'bound':
      return principalBoundCap({ principal: cap.by, bound: cap.bound });
  }
};

/**
 * The evaluator's terms for stated credential terms: the grant and every cap
 * read live. Null when the grant's user no longer exists: such terms hold no
 * authority.
 */
export const resolveTerms = async (args: {
  terms: CredentialTerms;
  replayed: boolean;
  db: Context['db'];
  preloaded?: PreloadedRows;
}): Promise<AuthorityTerms | null> => {
  const { terms } = args;
  const principal = denied(terms.principal);
  const grant = await grantOf({ ...args, grant: terms.grant, principal });
  if (!grant) return null;
  const caps = await Promise.all(
    terms.caps.map((cap) => {
      return capOf({ ...args, cap });
    })
  );
  return {
    credential: principal,
    pinned: terms.pinned,
    grant,
    caps,
    replayed: args.replayed,
  };
};

/** A work authority's terms: its starter's, pinned to the work's project. */
export const workTerms = (authority: WorkAuthority): CredentialTerms => {
  return {
    pinned: authority.project,
    grant: authority.grant,
    caps: authority.caps,
    principal: authority.principal,
  };
};
