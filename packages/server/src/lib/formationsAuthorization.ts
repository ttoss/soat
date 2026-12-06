/**
 * The per-resource authorization pre-flight: every action applying a template
 * performs, asked as its REST route asks it, before anything is applied. An
 * apply is ordered and unwinds on failure, so asking first refuses the request
 * having changed nothing and names every action the caller lacks in one answer.
 */
import createDebug from 'debug';
import type { db } from 'src/db';

import { authorizationDenied } from './authorizationDenial';
import { isCreateChange } from './formationsApplyHelpers';
import { getFormationModule } from './formationsRegistry';
import {
  authorizationDenialToWire,
  type FormationAuthorizationDenial,
  type FormationAuthorizationRequest,
  type FormationAuthorizer,
  type FormationResourceOperation,
  type FormationTemplate,
} from './formationsTypes';
import { formationMoveTarget, formationTarget } from './formationTarget';
import { isPlainObject } from './plainObject';

const log = createDebug('naturali-engine:formations');

type ResourceRow = InstanceType<(typeof db)['FormationResource']>;

/**
 * One authorization question, or `null` when the type has no naturali engine action to ask
 * about: an operator-registered type, or a type not in the registry at
 * all — the apply refuses that itself, and inventing a denial for it would
 * report the wrong reason.
 */
const buildAuthorizationRequest = async (args: {
  logicalId: string;
  resourceType: string;
  operation: FormationResourceOperation;
  physicalResourceId?: string | null;
  properties?: unknown;
}): Promise<FormationAuthorizationRequest | null> => {
  const formationModule = getFormationModule({
    resourceType: args.resourceType,
  });
  if (!formationModule) return null;

  const { authorization } = formationModule;
  if ('operatorRegistered' in authorization) return null;

  const action = authorization[args.operation];
  // A type with no update operation mutates nothing on an update, so there is
  // no permission to demand — see `FormationModuleAuthorization`.
  if (!action) return null;

  return {
    logicalId: args.logicalId,
    resourceType: args.resourceType,
    operation: args.operation,
    action,
    target: await formationTarget({
      authorization,
      resourceId: args.physicalResourceId ?? null,
      properties: args.properties,
    }),
  };
};

/** The tags `decl` writes: literal values, and the keys whose value is computed. */
const declaredRequestTags = (
  decl: FormationTemplate['resources'][string]
): Pick<
  FormationAuthorizationRequest,
  'requestTags' | 'computedRequestTagKeys'
> => {
  const tags: unknown = decl.properties.tags;
  if (!isPlainObject(tags)) return {};
  const entries = Object.entries(tags);
  return {
    requestTags: Object.fromEntries(
      entries.filter((entry): entry is [string, string] => {
        return typeof entry[1] === 'string';
      })
    ),
    computedRequestTagKeys: entries
      .filter(([, value]) => {
        return typeof value !== 'string';
      })
      .map(([key]) => {
        return key;
      }),
  };
};

/** What applying `decl` also needs on resources its properties name. */
const buildReferenceRequests = (args: {
  request: FormationAuthorizationRequest;
  decl: FormationTemplate['resources'][string];
}): FormationAuthorizationRequest[] => {
  const authorization = getFormationModule({
    resourceType: args.request.resourceType,
  })?.authorization;
  if (!authorization || 'operatorRegistered' in authorization) return [];
  return (authorization.references?.(args.decl.properties) ?? []).map(
    ({ action, srnResourceType, resourceId }) => {
      return {
        ...args.request,
        action,
        target: { type: srnResourceType, id: resourceId },
      };
    }
  );
};

/**
 * An update that moves a path-addressed resource also needs the action on its
 * destination, as the apply asks it (`assertPathWriteAllowed`).
 */
const buildMoveRequests = async (args: {
  request: FormationAuthorizationRequest;
  decl: FormationTemplate['resources'][string];
  physicalResourceId: string | null | undefined;
}): Promise<FormationAuthorizationRequest[]> => {
  const authorization = getFormationModule({
    resourceType: args.request.resourceType,
  })?.authorization;
  if (!args.physicalResourceId || args.request.operation !== 'update')
    return [];
  if (!authorization || 'operatorRegistered' in authorization) return [];
  const target = await formationMoveTarget({
    authorization,
    resourceId: args.physicalResourceId,
    properties: args.decl.properties,
  });
  return target ? [{ ...args.request, target }] : [];
};

/**
 * A ledger row the engine would delete: it has something to delete, has not
 * been deleted already, and is not retained. Mirrors the conditions
 * `handleOrphanedDeletes` and `performResourceDeletions` apply, so the
 * pre-flight never demands a permission for a delete that would not happen.
 */
const isDeletable = (resource: ResourceRow): boolean => {
  return (
    !!resource.physicalResourceId &&
    resource.status !== 'deleted' &&
    resource.deletionPolicy !== 'retain'
  );
};

/**
 * Every action applying `template` over `existingResources` would perform —
 * a create or an update per declared resource, plus a delete per resource the
 * new template no longer declares.
 */
export const collectApplyAuthorizationRequests = async (args: {
  template: FormationTemplate;
  existingResources: ResourceRow[];
}): Promise<FormationAuthorizationRequest[]> => {
  const existingMap = new Map(
    args.existingResources.map((resource) => {
      return [resource.logicalId, resource];
    })
  );

  const requests: FormationAuthorizationRequest[] = [];

  for (const [logicalId, decl] of Object.entries(args.template.resources)) {
    const existing = existingMap.get(logicalId);
    const creating = isCreateChange(existing);
    const physicalResourceId = creating ? null : existing?.physicalResourceId;
    const built = await buildAuthorizationRequest({
      logicalId,
      resourceType: decl.type,
      operation: creating ? 'create' : 'update',
      physicalResourceId,
      properties: decl.properties,
    });
    if (!built) continue;
    const request = { ...built, ...declaredRequestTags(decl) };
    requests.push(
      request,
      ...(await buildMoveRequests({ request, decl, physicalResourceId })),
      ...buildReferenceRequests({ request, decl })
    );
  }

  for (const resource of args.existingResources) {
    if (args.template.resources[resource.logicalId]) continue;
    if (!isDeletable(resource)) continue;
    const request = await buildAuthorizationRequest({
      logicalId: resource.logicalId,
      resourceType: resource.resourceType,
      operation: 'delete',
      physicalResourceId: resource.physicalResourceId,
    });
    if (request) requests.push(request);
  }

  return requests;
};

/** Every delete a full teardown would perform. */
export const collectTeardownAuthorizationRequests = async (args: {
  existingResources: ResourceRow[];
}): Promise<FormationAuthorizationRequest[]> => {
  const requests: FormationAuthorizationRequest[] = [];
  for (const resource of args.existingResources) {
    if (!isDeletable(resource)) continue;
    const request = await buildAuthorizationRequest({
      logicalId: resource.logicalId,
      resourceType: resource.resourceType,
      operation: 'delete',
      physicalResourceId: resource.physicalResourceId,
    });
    if (request) requests.push(request);
  }
  return requests;
};

export const collectAuthorizationDenials = async (args: {
  authorize: FormationAuthorizer;
  requests: FormationAuthorizationRequest[];
}): Promise<FormationAuthorizationDenial[]> => {
  const denials: FormationAuthorizationDenial[] = [];
  for (const request of args.requests) {
    const answer = await args.authorize.check(request);
    if (answer.allowed) continue;
    denials.push({
      logicalId: request.logicalId,
      resourceType: request.resourceType,
      action: request.action,
      resource: answer.resource,
      refusal: answer.refusal,
    });
  }
  return denials;
};

/**
 * Refuses the whole request when the caller lacks any of the actions, naming
 * every one of them.
 *
 * Reporting all of them rather than the first is the point: a template is
 * authored as a unit, so a caller fixing one denial at a time would need one
 * refused request per resource to learn what it needs.
 */
export const assertResourceActionsAuthorized = async (args: {
  authorize: FormationAuthorizer;
  requests: FormationAuthorizationRequest[];
}): Promise<void> => {
  const [first, ...rest] = await collectAuthorizationDenials(args);
  if (!first) return;

  log('assertResourceActionsAuthorized: denied %d action(s)', rest.length + 1);

  const sameSet = rest.filter((denial) => {
    return (
      denial.refusal.principal.type === first.refusal.principal.type &&
      denial.refusal.principal.id === first.refusal.principal.id
    );
  });
  throw authorizationDenied({
    ...first.refusal,
    denied: [first, ...sameSet],
    extra: { denied_actions: [first, ...rest].map(authorizationDenialToWire) },
  });
};
