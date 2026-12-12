/**
 * What a carrier's policies are to the request: its whole `grant`, or a `cap`
 * every request must also satisfy.
 */
export type CarrierRole = 'grant' | 'cap';

/** What a carrier naming no policy is read as, by its role. */
export const EMPTY_READING = {
  grant: 'allows nothing',
  cap: 'narrows nothing',
} as const satisfies Record<CarrierRole, string>;

type EmptyReading = (typeof EMPTY_READING)[CarrierRole];

type CarrierDeclaration = {
  /** Its row in `iam.md` §Grant and caps. */
  label: string;
  role: CarrierRole;
  /** The field its policies are named in. */
  field: string;
  /** Whether a write must name at least one policy: each module's choice. */
  required: 'required' | 'required to start' | 'optional' | 'per holder';
  /**
   * Set only on a carrier holding no `policy_ids` list of its own, which the
   * chokepoint never reads: what it allows holding nothing.
   */
  empty?: EmptyReading;
};

/**
 * Every carrier of policies, its role declared once. A carrier without `empty`
 * is read only through `lib/attachedPolicies.ts`; `iam.md` §Grant and caps is
 * this table (`tests/harness/policyCarrierRoles.test.mjs`).
 */
export const POLICY_CARRIER_ROLES = {
  user: {
    label: 'User',
    role: 'grant',
    field: 'policy_ids',
    required: 'optional',
  },
  apiKey: {
    label: 'API key',
    role: 'cap',
    field: 'policy_ids',
    required: 'optional',
  },
  oauthScope: {
    label: 'OAuth scope',
    role: 'cap',
    field: 'scope',
    required: 'required',
    empty: 'allows nothing',
  },
  iamTokenBound: {
    label: 'IAM token bound',
    role: 'cap',
    field: 'policy or policy_ids',
    required: 'optional',
  },
  onBehalfOfBound: {
    label: 'On-Behalf-Of bound',
    role: 'cap',
    field: "the assertion's authority",
    required: 'required',
    empty: 'allows nothing',
  },
  triggers: {
    label: 'Trigger',
    role: 'grant',
    field: 'policy_ids',
    required: 'required',
  },
  webhooks: {
    label: 'Webhook',
    role: 'grant',
    field: 'policy_ids',
    required: 'required',
  },
  evals: {
    label: 'Eval',
    role: 'grant',
    field: 'policy_ids',
    required: 'required',
  },
  deciders: {
    label: 'Decider',
    role: 'grant',
    field: 'policy_ids',
    // A decider a person answers starts nothing (`policiesRequiredToStart`).
    required: 'required to start',
  },
  ingestionRules: {
    label: 'Ingestion rule',
    role: 'grant',
    field: 'policy_ids',
    required: 'required',
  },
  memoryRules: {
    label: 'Memory rule',
    role: 'grant',
    field: 'policy_ids',
    required: 'required',
  },
  playbookVersions: {
    label: 'Playbook version',
    role: 'grant',
    field: 'policy_ids',
    required: 'required',
  },
  agentRunAsAgent: {
    label: 'Agent, run_as: agent',
    role: 'grant',
    field: 'policy_ids',
    required: 'required',
  },
  agentRunAsCaller: {
    label: 'Agent, run_as: caller',
    role: 'cap',
    field: 'policy_ids',
    required: 'optional',
  },
  projectAgentPolicyIds: {
    label: 'Project agent cap',
    role: 'cap',
    field: 'agent_policy_ids',
    required: 'optional',
  },
  actorToken: {
    label: 'Actor token',
    role: 'grant',
    field: 'policy_ids',
    required: 'required',
  },
  projectActorPolicyIds: {
    label: 'Project actor cap',
    role: 'cap',
    field: 'actor_policy_ids',
    required: 'optional',
  },
  organization: {
    label: 'Organization',
    role: 'cap',
    field: 'policy_ids and control_policy_ids',
    required: 'optional',
  },
  heldGrant: {
    label: "Another holder's grant",
    role: 'cap',
    field: "the holder's grant",
    required: 'per holder',
    empty: 'allows nothing',
  },
} as const satisfies Record<string, CarrierDeclaration>;

type Carriers = typeof POLICY_CARRIER_ROLES;

/** A carrier whose `policy_ids` list the chokepoint reads. */
export type PolicyIdsCarrier = {
  [K in keyof Carriers]: Carriers[K] extends { empty: string } ? never : K;
}[keyof Carriers];

export type GrantCarrier = {
  [K in PolicyIdsCarrier]: Carriers[K]['role'] extends 'grant' ? K : never;
}[PolicyIdsCarrier];

export type CapCarrier = Exclude<PolicyIdsCarrier, GrantCarrier>;
