import { db } from '../db';
import type { Transaction } from './dbTransaction';

/**
 * Where a carrier acting in every project its owner reaches acts. A project
 * policy reaches only its own project, so there it narrows to that project.
 */
export const EVERY_PROJECT = '*';

/**
 * How attaching a policy to the carrier is checked. `writer_holds_grants`: the
 * writer must hold every grant it adds. `bounded_by_owner`: the carrier acts
 * under its owner's policies intersected with its own, so an attach narrows
 * it; a narrowed writer is held to its own boundary (`boundKeyPolicyIds`).
 */
export type PolicyAttachCheck = 'writer_holds_grants' | 'bounded_by_owner';

/**
 * A carrier naming policies by public id acts under them, so deleting a policy
 * it names is refused, or, for a carrier whose `onDelete` is `revoke`, deletes
 * the rows naming it. `table` holds its `policy_ids`, a jsonb list or a
 * `varchar[]` (`column`); `noun` and `meta` name it in the refusal.
 */
type PolicyDependents = {
  table: string;
  onDelete: 'refuse' | 'revoke';
  column: 'jsonb' | 'array';
  /** The column's name, when it is not `policy_ids`. */
  name?: string;
  /** Further columns of the row naming policies the same way. */
  also?: string[];
  noun: string;
  meta: { count: string; sample: string };
};

const namingPolicy = (dependents: PolicyDependents): string => {
  const names = [dependents.name ?? 'policy_ids', ...(dependents.also ?? [])];
  return names
    .map((name) => {
      return dependents.column === 'jsonb'
        ? `${name} @> :ids::jsonb`
        : `:id = ANY(${name})`;
    })
    .join(' OR ');
};

export type PolicyCarrier = {
  /** The models whose rows name the policies, by `@naturali/engine-postgresdb` name. */
  models: string[];
  attach: PolicyAttachCheck;
  dependents?: PolicyDependents;
  /**
   * The project public id of every row naming the policy, or `EVERY_PROJECT`
   * for one acting in every project. An edit to the policy is checked in each.
   */
  actsIn: (policy: { id: number; publicId: string }) => Promise<string[]>;
};

const publicIdsOf = async (args: {
  sql: string;
  replacements: Record<string, unknown>;
}): Promise<string[]> => {
  const [rows] = await db.sequelize.query(args.sql, {
    replacements: args.replacements,
  });
  return (rows as { public_id: string }[]).map((row) => {
    return row.public_id;
  });
};

/** A carrier naming policies by public id in a jsonb `policy_ids` column. */
const projectJsonbCarrier = (args: {
  model: string;
  table: string;
  noun: string;
  meta: PolicyDependents['meta'];
}): PolicyCarrier => {
  return {
    models: [args.model],
    attach: 'writer_holds_grants',
    dependents: {
      table: args.table,
      onDelete: 'refuse',
      column: 'jsonb',
      noun: args.noun,
      meta: args.meta,
    },
    actsIn: (policy) => {
      return publicIdsOf({
        sql: `SELECT DISTINCT p.public_id
                FROM ${args.table} c
                JOIN projects p ON p.id = c.project_id
               WHERE c.policy_ids @> :ids::jsonb`,
        replacements: { ids: JSON.stringify([policy.publicId]) },
      });
    },
  };
};

/**
 * Every resource whose attached policies grant what it may do. A model gaining
 * a policy attachment joins here (`tests/harness/policyCarriers.test.mjs`).
 */
export const POLICY_CARRIERS = {
  // An archived version is served again by a release or a restore.
  agents: {
    models: ['Agent', 'AgentVersion'],
    attach: 'writer_holds_grants',
    dependents: {
      table: 'agents',
      onDelete: 'refuse',
      column: 'jsonb',
      noun: 'agent',
      meta: { count: 'agents', sample: 'agent_sample' },
    },
    actsIn: (policy) => {
      return publicIdsOf({
        sql: `SELECT DISTINCT p.public_id
                FROM agents a
                JOIN projects p ON p.id = a.project_id
               WHERE a.policy_ids @> :ids::jsonb
                  OR EXISTS (
                       SELECT 1 FROM agent_versions v
                        WHERE v.agent_id = a.id
                          AND (v.config::jsonb -> 'policy_ids') @> :ids::jsonb)`,
        replacements: { ids: JSON.stringify([policy.publicId]) },
      });
    },
  },
  triggers: projectJsonbCarrier({
    model: 'Trigger',
    table: 'triggers',
    noun: 'trigger',
    meta: { count: 'triggers', sample: 'sample' },
  }),
  webhooks: projectJsonbCarrier({
    model: 'Webhook',
    table: 'webhooks',
    noun: 'webhook',
    meta: { count: 'webhooks', sample: 'webhook_sample' },
  }),
  evals: projectJsonbCarrier({
    model: 'Eval',
    table: 'evals',
    noun: 'eval',
    meta: { count: 'evals', sample: 'eval_sample' },
  }),
  deciders: projectJsonbCarrier({
    model: 'Decider',
    table: 'deciders',
    noun: 'decider',
    meta: { count: 'deciders', sample: 'decider_sample' },
  }),
  ingestionRules: projectJsonbCarrier({
    model: 'IngestionRule',
    table: 'ingestion_rules',
    noun: 'ingestion rule',
    meta: { count: 'ingestion_rules', sample: 'ingestion_rule_sample' },
  }),
  memoryRules: {
    models: ['MemoryRule'],
    attach: 'writer_holds_grants',
    dependents: {
      table: 'memory_rules',
      onDelete: 'refuse',
      column: 'jsonb',
      noun: 'memory rule',
      meta: { count: 'memory_rules', sample: 'memory_rule_sample' },
    },
    actsIn: (policy) => {
      return publicIdsOf({
        sql: `SELECT DISTINCT p.public_id
                FROM memory_rules r
                JOIN memory_stores s ON s.id = r.memory_store_id
                JOIN projects p ON p.id = s.project_id
               WHERE r.policy_ids @> :ids::jsonb`,
        replacements: { ids: JSON.stringify([policy.publicId]) },
      });
    },
  },
  // A case runs on the version it pinned, so an archived version still acts.
  playbookVersions: {
    models: ['Playbook', 'PlaybookVersion'],
    attach: 'writer_holds_grants',
    dependents: {
      table: 'playbooks',
      onDelete: 'refuse',
      column: 'jsonb',
      noun: 'playbook',
      meta: { count: 'playbooks', sample: 'playbook_sample' },
    },
    actsIn: (policy) => {
      return publicIdsOf({
        sql: `SELECT DISTINCT p.public_id
                FROM playbooks b
                JOIN projects p ON p.id = b.project_id
               WHERE b.policy_ids @> :ids::jsonb
                  OR EXISTS (
                       SELECT 1 FROM playbook_versions v
                        WHERE v.playbook_id = b.id
                          AND (v.config::jsonb -> 'policy_ids') @> :ids::jsonb)`,
        replacements: { ids: JSON.stringify([policy.publicId]) },
      });
    },
  },
  // `agent_policy_ids` caps every agent turn in the project;
  // `actor_policy_ids` caps every actor token it issues.
  projects: {
    models: ['Project'],
    attach: 'writer_holds_grants',
    dependents: {
      table: 'projects',
      onDelete: 'refuse',
      column: 'jsonb',
      name: 'agent_policy_ids',
      also: ['actor_policy_ids'],
      noun: 'project',
      meta: { count: 'projects', sample: 'project_sample' },
    },
    actsIn: (policy) => {
      return publicIdsOf({
        sql: `SELECT public_id FROM projects
               WHERE agent_policy_ids @> :ids::jsonb
                  OR actor_policy_ids @> :ids::jsonb`,
        replacements: { ids: JSON.stringify([policy.publicId]) },
      });
    },
  },
  // A grant the minter names for one sign-in: deleting a policy revokes it.
  actorTokens: {
    models: ['ActorToken'],
    attach: 'writer_holds_grants',
    dependents: {
      table: 'actor_tokens',
      onDelete: 'revoke',
      column: 'jsonb',
      noun: 'actor token',
      meta: { count: 'actor_tokens', sample: 'actor_token_sample' },
    },
    actsIn: (policy) => {
      return publicIdsOf({
        sql: `SELECT DISTINCT p.public_id
                FROM actor_tokens t
                JOIN projects p ON p.id = t.project_id
               WHERE t.policy_ids @> :ids::jsonb`,
        replacements: { ids: JSON.stringify([policy.publicId]) },
      });
    },
  },
  apiKeys: {
    models: ['ApiKey'],
    attach: 'bounded_by_owner',
    dependents: {
      table: 'api_keys',
      onDelete: 'refuse',
      column: 'array',
      noun: 'API key',
      meta: { count: 'api_keys', sample: 'api_key_sample' },
    },
    actsIn: (policy) => {
      return publicIdsOf({
        sql: `SELECT DISTINCT COALESCE(p.public_id, :every) AS public_id
                FROM api_keys k
                LEFT JOIN projects p ON p.id = k.project_id
               WHERE :id = ANY(k.policy_ids)`,
        replacements: { id: policy.publicId, every: EVERY_PROJECT },
      });
    },
  },
  // A cap on every check in the organization: its projects and its own resources.
  organizations: {
    models: ['Organization'],
    attach: 'writer_holds_grants',
    dependents: {
      table: 'organizations',
      onDelete: 'refuse',
      column: 'array',
      also: ['control_policy_ids'],
      noun: 'organization',
      meta: { count: 'organizations', sample: 'organization_sample' },
    },
    actsIn: (policy) => {
      return publicIdsOf({
        sql: `SELECT DISTINCT :every AS public_id
                FROM organizations g
               WHERE :id = ANY(g.policy_ids)
                  OR :id = ANY(g.control_policy_ids)`,
        replacements: { id: policy.publicId, every: EVERY_PROJECT },
      });
    },
  },
  users: {
    models: ['User'],
    attach: 'writer_holds_grants',
    dependents: {
      table: 'users',
      onDelete: 'refuse',
      column: 'array',
      noun: 'user',
      meta: { count: 'users', sample: 'user_sample' },
    },
    actsIn: (policy) => {
      return publicIdsOf({
        sql: `SELECT DISTINCT :every AS public_id
                FROM users u
               WHERE :id = ANY(u.policy_ids)`,
        replacements: { id: policy.publicId, every: EVERY_PROJECT },
      });
    },
  },
} satisfies Record<string, PolicyCarrier>;

export type PolicyCarrierName = keyof typeof POLICY_CARRIERS;

export type PolicyDependentCount = PolicyDependents & {
  count: number;
  sample: string[];
};

const dependentsOn = (
  onDelete: PolicyDependents['onDelete']
): PolicyDependents[] => {
  const carriers: PolicyCarrier[] = Object.values(POLICY_CARRIERS);
  return carriers.flatMap(({ dependents }) => {
    return dependents?.onDelete === onDelete ? [dependents] : [];
  });
};

const namingReplacements = (policyPublicId: string) => {
  return { id: policyPublicId, ids: JSON.stringify([policyPublicId]) };
};

/** Each carrier refusing the delete of the policy, with its live rows naming it. */
export const findPolicyDependents = async (args: {
  policyPublicId: string;
  limit: number;
}): Promise<PolicyDependentCount[]> => {
  const replacements = namingReplacements(args.policyPublicId);
  return Promise.all(
    dependentsOn('refuse').map(async (dependents) => {
      const where = `FROM ${dependents.table} WHERE (${namingPolicy(dependents)})`;
      const [sample, [rows]] = await Promise.all([
        publicIdsOf({
          sql: `SELECT public_id ${where} ORDER BY id LIMIT ${Number(args.limit)}`,
          replacements,
        }),
        db.sequelize.query(`SELECT count(*)::int AS count ${where}`, {
          replacements,
        }),
      ]);
      const [counted] = rows as { count: number }[];
      return { ...dependents, count: counted.count, sample };
    })
  );
};

/** Deletes every row of a carrier the policy's delete revokes. */
export const revokePolicyDependents = async (args: {
  policyPublicId: string;
  transaction: Transaction;
}): Promise<void> => {
  for (const dependents of dependentsOn('revoke')) {
    await db.sequelize.query(
      `DELETE FROM ${dependents.table} WHERE (${namingPolicy(dependents)})`,
      {
        replacements: namingReplacements(args.policyPublicId),
        transaction: args.transaction,
      }
    );
  }
};
