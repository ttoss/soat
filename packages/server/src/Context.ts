import type { DB } from './db';
import type { RefusedBy } from './lib/authorizationDenial';
import type { ParentToolCall } from './lib/generationProgress';
import type { PolicySets } from './lib/iam';
import type { OnBehalfOf } from './lib/onBehalfOf';
import type { LabeledPolicySets } from './lib/permissions';
import type { SrnLink } from './lib/srnEvaluation';
import type { CredentialTerms } from './lib/workAuthority';

export type AuthUser = {
  /**
   * The user the credential belongs to: absent for work a resource's own
   * grant runs and for an actor access token, which act as no user.
   */
  id?: number;
  publicId?: string;
  username?: string;
  role?: 'admin' | 'user';
  /** What the credential states; work the request starts stores it. */
  terms: CredentialTerms;
  isAllowed: ((args: {
    projectPublicId: string;
    action: string;
    resource?: string;
    /** Other names of the resource (its path alias): any Allow wins, any Deny loses. */
    resources?: string[];
    /** The resource's type, required when its first name is a path alias. */
    resourceType?: string;
    /**
     * A shared resource of the same project the checked one is reached
     * through: its accepted share links the checked one too.
     */
    via?: string;
    /** One tag bag per tagged node of the resource's chain. */
    tagBags?: readonly Record<string, string>[];
    context?: Record<string, string>;
  }) => Promise<boolean>) & { refusedBy: RefusedBy };
  /**
   * The internal project ids the caller may read for `action`
   * (`resolveReachableProjectIds`): `null` when refused, `undefined` (no
   * project filter) only for an {@link AuthUser.unrestricted} authority.
   */
  resolveProjectIds: (args: {
    projectPublicId?: string;
    action: string;
    /**
     * Resource type the action targets (e.g. `secret`, `file`). When provided,
     * the probe asks on its collection (`srn:project/{project}/{resourceType}`)
     * so resource-scoped policy statements are enforced; when omitted, on the
     * project (`srn:project/{project}`), used only where the project itself is
     * the target, e.g. `projects:*` actions.
     */
    resourceType?: string;
    /** The parent a nested `resourceType` sits under; with no `id`, every parent. */
    resourceParent?: { type: string; id?: string };
    /** The resource a write names within `resourceType`: the probe asks on it instead. */
    resourceId?: string;
    /** The path a path-addressed write names: the probe asks on its alias instead. */
    resourcePath?: string;
    /** The action keys the probe supplies (`tasks:State`). */
    context?: Record<string, string>;
  }) => Promise<number[] | undefined | null>;
  /**
   * The caller's effective policy sets for the given project, each of which a
   * request must satisfy: its grant's, then each cap's. Never empty: a project
   * the credential is pinned away from yields a set allowing nothing. The
   * policy compiler turns them into SQL access filters.
   */
  getPolicies: (projectPublicId: string) => Promise<PolicySets>;
  /** `getPolicies`, each set labeled with the principal that holds it. */
  getLabeledPolicies: (projectPublicId: string) => Promise<LabeledPolicySets>;
  /**
   * Whether the caller may take an organization action on an organization's SRN: its grant ∩
   * every cap ∩ the organization's attached policies. A credential pinned to a
   * project acts on no organization.
   */
  isAllowedOnOrganization: (args: {
    organizationPublicId: string;
    action: string;
    resource: string;
  }) => Promise<boolean>;
  /**
   * The caller's effective policy sets for an organization's own resources,
   * as `isAllowedOnOrganization` reads them; a set allowing nothing for a
   * credential pinned to a project.
   */
  getOrganizationPolicies: (
    organizationPublicId: string
  ) => Promise<PolicySets>;
  /** The live ancestor links of a name: its project's current group. */
  getSrnLinks: (name: string) => Promise<SrnLink[]>;
  /**
   * States the tags this request writes, so every later `isAllowed` of the
   * request reads them as `iam:RequestTag/<key>`. Called by each route that
   * writes caller tags, before it authorizes the write.
   */
  declareRequestTags: (tags: Record<string, string>) => void;
  /**
   * The grant is unrestricted (`admin`), no cap narrows it and no project pins
   * it: what operator-only actions and an unfiltered read require.
   */
  unrestricted: boolean;
  /** The grant is unrestricted (`admin`), whatever caps or pins it. */
  operator: boolean;
  /**
   * What narrows the grant: `none`, only the presenting key's own `policy_ids`
   * (`key_policies`), or anything else (`beyond_key`). A durable credential
   * never outlives the narrowing it was made under: a `beyond_key` request
   * creates no API key, and only a `none` one consents to an OAuth client.
   */
  narrowing: 'none' | 'key_policies' | 'beyond_key';
  /** Public string id (`key_...`) of the API key used to authenticate, if any. */
  apiKeyPublicId?: string;
  /** Internal numeric DB id of the project the API key is scoped to. */
  apiKeyProjectId?: number;
  /** Public string id of the project the API key is scoped to. */
  apiKeyProjectPublicId?: string;
  /** Internal numeric id of the organization an organization key acts in. */
  apiKeyOrganizationId?: number;
  /** Public string id of the organization an organization key acts in. */
  apiKeyOrganizationPublicId?: string;
  /**
   * Internal numeric ids of the policies the API key is narrowed to. Absent
   * when the key carries no policy boundary.
   */
  apiKeyPolicyIds?: string[];
  /** Public string id of the project an OAuth token is scoped to. */
  oauthProjectPublicId?: string;
  /** An OAuth token's consented scope claim, which narrows what it may do. */
  oauthScope?: string;
  /**
   * Set when stored work makes the request in-process: the trigger whose
   * firing began its chain and the work it drives.
   */
  work?: { trigger: string | null; work: string | null };
  /**
   * Set when a generation's turn makes the request in-process, by a tool call
   * or a pipeline step: a generation the request starts names it its initiator.
   */
  fromGeneration?: string | null;
  /**
   * Set when a generation's tool call makes the request in-process: the
   * generation the request starts points that call at itself.
   */
  toolCall?: ParentToolCall | null;
  /**
   * The end user the request serves, from the in-process work, the
   * `On-Behalf-Of` assertion that names one, or the actor access token that
   * authenticates it; never caller-written.
   */
  actor?: string | null;
  /** Set when stored work makes the request: the session that began its chain. */
  originSession?: string | null;
  /** Set for an IAM token (`POST /iam/tokens`): what the audit log records. */
  iamToken?: { jti: string; principal?: { type: string; id: string } };
  /**
   * The `tool_context` layer an IAM token, or the work it started, pins:
   * stamped over every tool call the request or its work makes
   * (`lib/toolContextLayer.ts`).
   */
  toolContextLayer?: Record<string, string>;
  /**
   * The tool call the request writes on behalf of, from a verified
   * `On-Behalf-Of` assertion (`lib/onBehalfOf.ts`). Recorded; its generation
   * caps what the request may do (`authOnBehalfOf.ts`), and it refuses a write
   * back into the work whose generation made the call.
   */
  onBehalfOf?: OnBehalfOf;
  /**
   * The opaque principal that assertion's work acts for, sealed in it: what
   * the audit log records and a tool call this request makes carries on.
   */
  onBehalfOfPrincipal?: { type: string; id: string };
  /**
   * When the credential that named whom the request acts for (`actsForOf`)
   * was issued, in epoch ms; absent when unknown, which a revocation of that
   * principal reads as issued before it (`principalRevocations.ts`).
   */
  actsForIssuedAt?: number;
};

export type Context = {
  db: DB;
  authUser?: AuthUser;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} & Record<string, any>;
