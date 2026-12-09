import { db } from '../db';
import { isPlainObject } from './plainObject';
import type { ResourceGrantCarrier } from './resourceGrantCarriers';

const ownPolicyIds = async (
  row: Promise<{ policyIds: string[] | null } | null>
): Promise<string[] | null> => {
  return (await row)?.policyIds ?? null;
};

/** The `policy_ids` an archived config names. */
const configPolicyIds = (config: unknown): string[] | null => {
  const ids = isPlainObject(config) ? config.policy_ids : null;
  return Array.isArray(ids) ? ids.map(String) : null;
};

/**
 * The `policy_ids` each carrier's row named by public id holds now, `null`
 * for a row that is gone or names none: such a grant allows nothing.
 */
const POLICY_IDS_OF: Record<
  ResourceGrantCarrier,
  (publicId: string, version?: number) => Promise<string[] | null>
> = {
  // A turn serving an archived version holds that version's grant; one
  // serving the live row holds the agent's as it stands.
  agents: async (publicId, version) => {
    if (version === undefined) {
      return ownPolicyIds(
        db.Agent.findOne({ where: { publicId }, attributes: ['policyIds'] })
      );
    }
    const archived = await db.AgentVersion.findOne({
      where: { version },
      attributes: ['config'],
      include: [
        {
          model: db.Agent,
          as: 'agent',
          where: { publicId },
          attributes: [],
          required: true,
        },
      ],
    });
    return configPolicyIds(archived?.config);
  },
  // An actor's grant is its project's `actor_policy_ids` as they stand.
  actors: async (publicId) => {
    const actor = await db.Actor.findOne({
      where: { publicId },
      attributes: ['id'],
      include: [
        { model: db.Project, as: 'project', attributes: ['actorPolicyIds'] },
      ],
    });
    return actor?.project?.actorPolicyIds ?? null;
  },
  evals: (publicId) => {
    return ownPolicyIds(
      db.Eval.findOne({ where: { publicId }, attributes: ['policyIds'] })
    );
  },
  deciders: (publicId) => {
    return ownPolicyIds(
      db.Decider.findOne({ where: { publicId }, attributes: ['policyIds'] })
    );
  },
  ingestionRules: (publicId) => {
    return ownPolicyIds(
      db.IngestionRule.findOne({
        where: { publicId },
        attributes: ['policyIds'],
      })
    );
  },
  memoryRules: (publicId) => {
    return ownPolicyIds(
      db.MemoryRule.findOne({ where: { publicId }, attributes: ['policyIds'] })
    );
  },
  triggers: (publicId) => {
    return ownPolicyIds(
      db.Trigger.findOne({ where: { publicId }, attributes: ['policyIds'] })
    );
  },
  // A version's grant is the one it archived, so it never moves under a case
  // pinned to it.
  playbookVersions: async (publicId) => {
    const version = await db.PlaybookVersion.findOne({
      where: { publicId },
      attributes: ['config'],
    });
    return configPolicyIds(version?.config);
  },
};

/** What the resource's grant names now. */
export const resourcePolicyIds = (args: {
  carrier: ResourceGrantCarrier;
  id: string;
  version?: number;
}): Promise<string[] | null> => {
  return POLICY_IDS_OF[args.carrier](args.id, args.version);
};
