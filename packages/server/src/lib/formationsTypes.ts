import type { AuthUser } from '../Context';
import type { IsAllowedFn } from '../middleware/authProjectResolvers';
import type { SenderCredential } from './assertionSender';
import type { Refusal } from './authorizationDenial';
import type { RequestPrincipal } from './principals';
import type { SrnParent } from './srnNames';
import {
  INTERNAL_FAILURE,
  type StoredError,
  toStoredError,
} from './storedError';

// ── Template Types ────────────────────────────────────────────────────────

export type RefExpression = { ref: string };

export type RefAttrExpression = { ref_attr: string };

/** The SRN of a resource the template declares. */
export type SrnExpression = { srn: string };

export type ParamExpression = { param: string };

export type SubExpression = { sub: string };

export type ParameterDeclaration = {
  type?: string;
  /** A value of the declared `type`; a `number` or `list` default may be its string form. */
  default?: unknown;
  description?: string;
  no_echo?: boolean;
  /**
   * When true, omitting this parameter on update reuses its previously stored
   * value instead of failing the required-parameter check — analogous to
   * CloudFormation's UsePreviousValue, but declared in the template. An
   * explicitly supplied value still overrides. Has no effect on create (there
   * is no previous value yet).
   */
  use_previous_value?: boolean;
};

export type ResourceDeclaration = {
  type: string;
  properties: Record<string, unknown>;
  depends_on?: string[];
  metadata?: Record<string, unknown>;
  deletion_policy?: 'delete' | 'retain';
};

export type FormationTemplate = {
  parameters?: Record<string, ParameterDeclaration>;
  resources: Record<string, ResourceDeclaration>;
  outputs?: Record<string, RefExpression | unknown>;
  metadata?: Record<string, unknown>;
};

export type ValidationError = {
  path: string;
  message: string;
};

export type ValidationResult = {
  valid: boolean;
  errors: ValidationError[];
  warnings: ValidationError[];
};

/**
 * Where a resource sits in the formation being applied.
 *
 * Every built-in module ignores all of it — it provisions through a lib call
 * that needs nothing beyond the properties. An operator-registered type
 * forwards it to its handler: `logicalId` is the name the template author gave
 * the resource, and `resourceKey` is the `formation_resources` row's public id,
 * which is unique per (formation, logical id) and therefore stable across
 * re-applies — the anchor the handler's idempotency key is derived from.
 *
 * Those two are optional because the module contract does not require a caller
 * to be inside an apply; the apply pipeline always supplies them.
 *
 * `projectId` is **required**, and deliberately so. A handler for a
 * resource that lives in the system naturali engine is fronted by — rather than in the
 * handler's own database — has no way to reach that resource without knowing
 * whose project it belongs to, and a project it is never told is not a failure
 * it can report: the call simply goes out without one. Requiring it here is what
 * makes a call site that forgets a type error rather than a deployment that
 * half-works.
 */
export type FormationResourceContext = {
  projectId: number;
  logicalId?: string;
  resourceKey?: string;
};

/**
 * The caller a mutation is performed for — what the REST routes take from the
 * request, and what a formation deploy had no way to name.
 *
 * `userId` is the account it acts for (a key acts for its owner): an `api_key`
 * mints under it, so the key can never exceed whoever deployed it.
 * `author` is who a config version names: the key itself when a key deploys.
 * `isAllowed` is the deploying credential the writer rule holds a write to.
 * Its sender credential (policy sets, principal) is what a registered type's
 * handler receives sealed in each write's assertion.
 *
 * Carried by the three **write** operations only, and required there: every path
 * that mutates comes from an authenticated route, so a call site that cannot
 * name its caller is a mistake rather than a case to handle. A `read` is
 * attributed to nobody, and the plan path never writes, so neither invents one.
 */
export type FormationActor = {
  userId: number;
  /** Who a version the deploy writes names as its author. */
  author: RequestPrincipal;
  isAllowed: IsAllowedFn;
  /**
   * The deploying key's `policy_ids` (`undefined` when it carries none), so an
   * `api_key` resource cannot be minted wider than the credential deploying it.
   */
  keyPolicyBoundary: string[] | undefined;
  /** A request narrowed beyond its key's own `policy_ids`, which writes no API key. */
  narrowed: boolean;
  /** The grant is an unrestricted admin's (`AuthUser.unrestricted`). */
  unrestricted: boolean;
  /** Records a refusal the module makes before any `isAllowed` call. */
  recordRefusal: (action: string) => void;
} & SenderCredential &
  Pick<AuthUser, 'getPolicies'>;

export type FormationActingPrincipal = { actor: FormationActor };

/**
 * What an `update` did, when it did more than mutate in place.
 *
 * A resource type whose backing system cannot change some property without
 * re-creating the resource answers with the id of the replacement. The engine
 * then re-points the row at it and disposes of the old one under the
 * resource's `deletion_policy` — the same treatment CloudFormation gives a
 * replacement. `undefined` is the ordinary in-place update.
 */
export type UpdateOutcome = { replacedWithPhysicalResourceId: string };

/**
 * How a formation resource type is authorized, per operation.
 *
 * Authorizing a formation once, as `formations:CreateFormation` on the request,
 * and then applying every resource it declares by calling the module's lib
 * function directly would skip the per-action check the REST routes perform. A
 * principal denied `guardrails:CreateGuardrail` would create a guardrail by
 * declaring one, and the `policy` + `api_key` pair turns that into privilege
 * escalation.
 *
 * Declaring it here, required, is what makes the check impossible to forget: a
 * new module does not compile without saying which action each of its
 * operations is, and `defineFormationModule` refuses a module whose declared
 * operations and declared actions disagree.
 *
 * `update` is optional **only** for a type that has no update operation at all
 * (`chat`): an apply then validates the properties and no-ops, so there is no
 * mutation to authorize and demanding a permission for it would refuse a
 * request that changes nothing.
 */
export type FormationModuleAuthorization =
  | {
      /**
       * The SRN resource type the module's resources are addressed by — the
       * segment the REST routes pass as `resourceType`, verbatim, so a
       * resource-scoped policy statement grants a formation exactly what it
       * grants a direct call.
       */
      srnResourceType: string;
      /**
       * For a type named under a parent (`memory` under `memory_store`): a
       * create is asked on the parent, as its REST create is; an edit on the
       * resource's name under the parent, as its REST routes are.
       */
      parent?: FormationParent;
      /**
       * The one resource of `srnResourceType` every operation is checked on,
       * as the REST routes check it, when the module's resources are checked
       * on their container rather than each on itself (a price on its book).
       */
      srnResourceId?: string;
      create: string;
      update?: string;
      delete: string;
      /**
       * Actions a create or update also needs on resources the declared
       * properties name by literal id (a tool's `secrets:UseSecret`). An id
       * resolved only at deploy is refused by the module's own lib call.
       */
      references?: (properties: unknown) => FormationReferenceAuthorization[];
      /**
       * How the type is addressed by path. Declared by every path-addressed
       * type (`tests/harness/pathWriteAccess.test.mjs`): a create and a move
       * ask on the path they write, an update and a delete on the stored one.
       */
      path?: FormationPath;
    }
  | {
      /**
       * An operator-registered type has no naturali engine action to check: its
       * actions are not in the permission catalog, so no policy could grant
       * them and every apply would be denied. Such a type is gated on the
       * request's own `formations:*` action; its handler receives the
       * deployer's authority and acts within it.
       */
      operatorRegistered: true;
    };

/** The authorization a `defineFormationModule` module declares: naturali engine actions. */
export type FormationActionAuthorization = Exclude<
  FormationModuleAuthorization,
  { operatorRegistered: true }
>;

export type FormationResourceOperation = 'create' | 'update' | 'delete';

export type FormationParent = {
  type: string;
  /** The parent's public id a declaration names; `undefined` until deploy resolves it. */
  declared: (properties: Record<string, unknown>) => string | undefined;
  /** The parent's public id of a stored resource; `null` when it is gone. */
  stored: (physicalResourceId: string) => Promise<string | null>;
};

/** A stored path-addressed resource's key, as its store keeps it. */
export type FormationStoredPath = { path: string | null; filename?: string };

export type FormationPath = {
  /** The properties a create's or a move's path derives from. */
  fields: readonly string[];
  /** The path the create stores, with the function the store uses. */
  key: (properties: Record<string, unknown>) => string | null;
  /** The stored resource's key; `null` when it is gone. */
  stored: (physicalResourceId: string) => Promise<FormationStoredPath | null>;
  /**
   * Where an update moves the stored resource, with the function the store
   * uses; `undefined` when the declaration states no move.
   */
  moved: (args: {
    properties: Record<string, unknown>;
    stored: FormationStoredPath;
  }) => string | null | undefined;
};

/**
 * What an operation on a formation resource is asked on, below the project.
 * A create names no `id`: it is asked on the collection, as a REST create is.
 */
export type FormationTarget = {
  type: string;
  id?: string;
  parent?: Required<SrnParent>;
  /**
   * A path-addressed resource's path, asked on its alias too: the path a
   * create or a move writes, or the one a stored resource is at.
   */
  path?: string;
};

export type FormationReferenceAuthorization = {
  action: string;
  srnResourceType: string;
  resourceId: string;
};

/** One per-resource authorization question the apply/teardown path must ask. */
export type FormationAuthorizationRequest = {
  logicalId: string;
  resourceType: string;
  operation: FormationResourceOperation;
  action: string;
  /** What the action is asked on, below the project. */
  target: FormationTarget;
  /**
   * The tags the resource's declaration writes, as `iam:RequestTag/<key>`
   * reads them. Only literal values: a computed one is known after resolution,
   * which happens after this check, so its key is in
   * `computedRequestTagKeys` instead.
   */
  requestTags?: Record<string, string>;
  computedRequestTagKeys?: string[];
};

/**
 * Answers one per-resource authorization question.
 *
 * A callback rather than a `Context`: the answer needs the request's principal,
 * which the lib layer has no access to, and threading the whole context through
 * the deploy engine would make every module principal-aware for no gain.
 */
export type FormationAuthorizer = {
  check: (
    request: FormationAuthorizationRequest
  ) => Promise<FormationAuthorizationAnswer>;
};

/**
 * A refusal names the set that refused this check: a request's sets differ in
 * what they allow, so no one principal answers for every check.
 */
export type FormationAuthorizationAnswer =
  | { allowed: true; resource: string }
  | { allowed: false; resource: string; refusal: Refusal };

/** A refused per-resource action, as reported to the caller. */
export type FormationAuthorizationDenial = {
  logicalId: string;
  resourceType: string;
  action: string;
  /** The SRN the action was refused on. */
  resource: string;
  refusal: Refusal;
};

export type FormationAuthorizationDenialWire = {
  logical_id: string;
  resource_type: string;
  action: string;
};

export const authorizationDenialToWire = (
  denial: FormationAuthorizationDenial
): FormationAuthorizationDenialWire => {
  return {
    logical_id: denial.logicalId,
    resource_type: denial.resourceType,
    action: denial.action,
  };
};

export type FormationModule = {
  resourceType: string;
  authorization: FormationModuleAuthorization;
  validateProperties?: (args: {
    properties: unknown;
    basePath: string;
    /** The formation's project; `null` skips the checks that need one. */
    projectPublicId: string | null;
  }) => ValidationError[];
  /**
   * Validation that has to leave the process — today only an
   * operator-registered type's optional `validate` handler call. Run by the
   * plan and deploy paths, which are already async; `validateProperties` stays
   * synchronous so every other caller of `validateFormationTemplate` does too.
   */
  validatePropertiesAsync?: (args: {
    properties: unknown;
    basePath: string;
  }) => Promise<ValidationError[]>;
  // Non-fatal checks — e.g. a declared input that no part of the resource
  // config ever reads. Surfaced in `ValidationResult.warnings`, never fails
  // validation.
  warnProperties?: (args: {
    properties: unknown;
    basePath: string;
  }) => ValidationError[];
  create: (
    args: { properties: Record<string, unknown> } & FormationResourceContext &
      FormationActingPrincipal
  ) => Promise<string>;
  update: (
    args: {
      properties: Record<string, unknown>;
      physicalResourceId: string;
    } & FormationResourceContext &
      FormationActingPrincipal
  ) => Promise<UpdateOutcome | void>;
  delete: (
    args: { physicalResourceId: string } & FormationResourceContext &
      FormationActingPrincipal
  ) => Promise<void>;
  /**
   * Why `delete` would refuse for this resource, or `null` when it would
   * succeed. Declared only by resource types that have a *predictable* refusal
   * (an agent with generation history); a type without one contributes no
   * pre-flight answer and is simply attempted.
   *
   * Teardown deletes in dependency order, so a refusal discovered by attempting
   * the delete arrives after everything ordered ahead of it is already gone.
   * Consulting this first lets the whole teardown fail having destroyed nothing.
   */
  findDeletionBlocker?: (args: {
    physicalResourceId: string;
    /**
     * Physical ids the same teardown deletes. A dependent among them is gone
     * before this resource's turn, so it refuses nothing.
     */
    alsoDeleting: ReadonlySet<string>;
  }) => Promise<StoredError | null>;
  /**
   * The properties with every default the type's schema declares, and each
   * value a write stores for an empty property, filled in, so a declaration
   * that omits a default and a read that carries it compare equal. Used only to compare; what is sent is the declaration as written.
   */
  withSchemaDefaults: (
    properties: Record<string, unknown>
  ) => Record<string, unknown>;
  /**
   * Read the current live state of a resource and return its properties in
   * the same snake_case format used by the formation template. Returns null
   * if the resource no longer exists (drift).
   */
  read?: (
    args: { physicalResourceId: string } & FormationResourceContext
  ) => Promise<Record<string, unknown> | null>;
  /**
   * Strip sensitive fields before the resolved properties are persisted in
   * `lastAppliedProperties`. Implement this for resources whose properties
   * contain secrets or other values that must not be stored in plaintext.
   */
  sanitizeLastAppliedProperties?: (
    properties: Record<string, unknown>
  ) => Record<string, unknown>;
  /**
   * Property names whose value is credential material: sent to provision the
   * resource, never read back out of it. Declaring them is what lets one rule
   * keep them out of `lastAppliedProperties`, out of a stored template's read,
   * and out of a plan diff, instead of each surface remembering separately.
   */
  writeOnlyProperties?: readonly string[];
  /**
   * Properties whose `update` takes `null` as "clear". One dropped from the
   * template is sent as `null`; any other dropped property keeps its value.
   */
  clearableProperties?: () => ReadonlySet<string>;
  /**
   * Masks credential material nested inside a property every read must
   * return — a tool's `execute`/`mcp` headers, an agent's inline bindings —
   * where naming the property whole in `writeOnlyProperties` would hide it.
   * Applied wherever a declared or live property set leaves the API.
   */
  maskCredentials?: (
    properties: Record<string, unknown>
  ) => Record<string, unknown>;
  /**
   * `getAttributes` names that carry credential material and therefore may not
   * be resolved into a formation output — an output is a readable surface by
   * definition, and a signing secret has its own permission-gated route.
   *
   * Declared even by a module that exposes no such attribute at all: naming it
   * is what turns the refusal into a message that says which attribute and why,
   * rather than a silent "attribute not found".
   */
  sensitiveAttributes?: readonly string[];
  /**
   * True for resources whose live state cannot be read back at all (e.g. a
   * secret's value is encrypted at rest), so `read` always returns null
   * structurally rather than as a "resource deleted externally" signal. When
   * set, the planner diffs the resolved template against the resource's
   * persisted `lastAppliedProperties` snapshot instead of treating the null
   * read as drift.
   */
  writeOnly?: boolean;
  /**
   * Return named attributes for a resource beyond its physical resource ID.
   * Used to resolve `ref_attr` expressions in formation outputs.
   */
  getAttributes?: (
    args: { physicalResourceId: string } & FormationResourceContext
  ) => Promise<Record<string, string>>;
};

export type PlanChange = {
  logicalId: string;
  resourceType: string;
  action: 'create' | 'update' | 'delete' | 'no-op';
  /** The physical resource ID for existing resources (update / no-op / delete). */
  physicalResourceId?: string;
  /**
   * On an update or no-op: whether the live resource differs from what the
   * last deploy applied, `null` when it cannot be read.
   */
  drifted?: boolean | null;
  /**
   * Resolved desired-state properties (post parameter/ref substitution) and
   * the live properties, `null` when they cannot be read (a write-only
   * resource shows its last-applied ones). Omitted for a delete.
   */
  diff?: {
    desired: Record<string, unknown>;
    current: Record<string, unknown> | null;
  };
};

export type PlanResult = {
  changes: PlanChange[];
  /**
   * The per-resource actions the caller may not perform, so a plan says up
   * front what an apply would refuse. Omitted when the caller may
   * perform every action the plan implies — a plan is read-only, so it reports
   * the refusals rather than becoming one.
   */
  unauthorizedActions?: FormationAuthorizationDenial[];
};

export type FormationEvent = {
  timestamp: string;
  logicalId: string;
  resourceType: string;
  action: string;
  status: 'completed' | 'failed';
  physicalResourceId?: string;
  error?: StoredError;
};

/**
 * Why a deploy or teardown failed, in the one error shape the API has —
 * `{ code, message, meta? }`, the same envelope `errorLogger` writes for a 4xx.
 *
 * It is stored on the `FormationOperation` *and* on the formation itself, so
 * the response a caller already holds explains its own `status: 'failed'`
 * instead of pointing at a second call to `list-formation-events`.
 * Being a stored bag it is written snake_case, like every other wire value.
 */
export type FormationError = StoredError;

/**
 * A failed resource as the formation records it, on its error bag and in its
 * events: the thrown `DomainError`'s code, message and meta, or the opaque
 * internal failure for anything else.
 */
export const formationFailure = (error: unknown): StoredError => {
  return toStoredError({
    error,
    opaque: INTERNAL_FAILURE,
    label: 'formation resource',
  });
};

export const buildFormationError = (args: {
  code: string;
  message: string;
  meta?: Record<string, unknown>;
}): FormationError => {
  return {
    code: args.code,
    message: args.message,
    ...(args.meta !== undefined ? { meta: args.meta } : {}),
  };
};

// `PlanChange`/`FormationEvent` are camelCase internally but snake_case on the
// wire. `diff.desired`/`diff.current` are author-authored template properties
// and round-trip verbatim, unlike the structural fields around them.

export type PlanChangeWire = {
  logical_id: string;
  resource_type: string;
  action: 'create' | 'update' | 'delete' | 'no-op';
  physical_resource_id?: string;
  drifted?: boolean | null;
  diff?: {
    desired: Record<string, unknown>;
    current: Record<string, unknown> | null;
  };
};

export type PlanResultWire = {
  changes: PlanChangeWire[];
  unauthorized_actions?: FormationAuthorizationDenialWire[];
};

export type FormationEventWire = {
  timestamp: string;
  logical_id: string;
  resource_type: string;
  action: string;
  status: 'completed' | 'failed';
  physical_resource_id?: string;
  error?: StoredError;
};

/** Converts an internal `PlanChange` to its snake_case wire shape. */
export const planChangeToWire = (change: PlanChange): PlanChangeWire => {
  return {
    logical_id: change.logicalId,
    resource_type: change.resourceType,
    action: change.action,
    ...(change.physicalResourceId !== undefined
      ? { physical_resource_id: change.physicalResourceId }
      : {}),
    ...(change.drifted !== undefined ? { drifted: change.drifted } : {}),
    ...(change.diff !== undefined ? { diff: change.diff } : {}),
  };
};

/** Converts an internal `PlanResult` to its snake_case wire shape. */
export const planResultToWire = (plan: PlanResult): PlanResultWire => {
  return {
    changes: plan.changes.map(planChangeToWire),
    ...(plan.unauthorizedActions
      ? {
          unauthorized_actions: plan.unauthorizedActions.map(
            authorizationDenialToWire
          ),
        }
      : {}),
  };
};

/** Converts an internal `FormationEvent` to its snake_case wire shape. */
export const formationEventToWire = (
  event: FormationEvent
): FormationEventWire => {
  return {
    timestamp: event.timestamp,
    logical_id: event.logicalId,
    resource_type: event.resourceType,
    action: event.action,
    status: event.status,
    ...(event.physicalResourceId !== undefined
      ? { physical_resource_id: event.physicalResourceId }
      : {}),
    ...(event.error !== undefined ? { error: event.error } : {}),
  };
};

// ── Mapped Types ──────────────────────────────────────────────────────────

export type MappedFormationResource = {
  id: string;
  logical_id: string;
  resource_type: string;
  physical_resource_id: string | null;
  status: string;
};

export type MappedFormation = {
  id: string;
  srn: string;
  project_id: string;
  name: string;
  template: FormationTemplate | null;
  outputs: Record<string, string> | null;
  status: string;
  metadata?: Record<string, unknown>;
  resolved_metadata: Record<string, unknown> | null;
  resolved_parameters: Record<string, string> | null;
  /**
   * Why the formation is `failed` / `delete_failed`, or — while the formation is
   * `active` — a replaced resource a completed deploy could not delete.
   * Null otherwise; a successful apply with nothing outstanding clears it.
   */
  error: FormationError | null;
  resources?: MappedFormationResource[];
  created_at: Date;
  updated_at: Date;
};

/** A formation operation is a response body, so the type is the wire shape. */
export type MappedFormationOperation = {
  id: string;
  operation_type: string;
  status: string;
  events: FormationEventWire[] | null;
  plan: PlanResultWire | null;
  error: object | null;
  created_at: Date;
  updated_at: Date;
};
