/**
 * The per-resource authorization pre-flight.
 *
 * A formation was authorized once — `formations:CreateFormation` on the request
 * — and then applied every resource its template declared by calling the
 * module's lib function directly, so the per-action check every REST route
 * performs never ran for anything a template declared. `formations:CreateFormation`
 * was in practice `*` within the project.
 *
 * The check runs here, over the whole template, **before** anything is applied,
 * rather than per resource inside the engine: an apply is ordered and unwinds on
 * failure, so authorizing resource by resource would mean discovering the
 * refusal at resource seven and rolling six back. Asking first refuses the
 * request having changed nothing, and names every action the caller lacks in one
 * answer. It also keeps the engine and the modules free of the principal.
 */
import createDebug from 'debug';
import type { db } from 'src/db';

import { authorizationDenied } from './authorizationDenial';
import { isCreateChange } from './formationsApplyHelpers';
import { normalizeDeclaredProperties } from './formationsProperties';
import { getFormationModule } from './formationsRegistry';
import {
  authorizationDenialToWire,
  type FormationAuthorizationDenial,
  type FormationAuthorizationRequest,
  type FormationAuthorizer,
  type FormationCreatePath,
  type FormationParent,
  type FormationResourceOperation,
  type FormationTemplate,
} from './formationsTypes';
import { isPlainObject } from './plainObject';

const log = createDebug('soat:formations');

type ResourceRow = InstanceType<(typeof db)['FormationResource']>;

/** A create has no resource yet, so it is authorized against the type's SRN. */
const NEW_RESOURCE_ID = '*';

/**
 * The path a create declares by literal values, asked on as the REST create
 * asks on it; `*` when it has none or a value resolves only at deploy, where
 * the apply asks again on the resolved path.
 */
const declaredCreatePath = (args: {
  createPath: FormationCreatePath | undefined;
  properties: unknown;
}): string => {
  if (!args.createPath || !isPlainObject(args.properties)) {
    return NEW_RESOURCE_ID;
  }
  const properties = normalizeDeclaredProperties(args.properties);
  const literal = args.createPath.fields.every((field) => {
    const value = properties[field];
    return value === undefined || value === null || typeof value === 'string';
  });
  if (!literal) return NEW_RESOURCE_ID;
  try {
    return args.createPath.key(properties) ?? NEW_RESOURCE_ID;
  } catch {
    return NEW_RESOURCE_ID;
  }
};

/**
 * One authorization question, or `null` when the type has no SOAT action to ask
 * about: an operator-registered type, or a type not in the registry at
 * all — the apply refuses that itself, and inventing a denial for it would
 * report the wrong reason.
 */
type RequestName = Pick<
  FormationAuthorizationRequest,
  'srnResourceType' | 'resourceId' | 'parent'
>;

/**
 * The name a nested type's request is asked on: a create on its parent, as
 * its REST create is; an edit on its own name under its parent.
 */
const nestedRequestName = async (args: {
  parent: FormationParent;
  srnResourceType: string;
  physicalResourceId?: string | null;
  properties?: unknown;
}): Promise<RequestName> => {
  const { parent } = args;
  const parentId = args.physicalResourceId
    ? await parent.stored(args.physicalResourceId)
    : isPlainObject(args.properties)
      ? parent.declared(normalizeDeclaredProperties(args.properties))
      : undefined;
  if (!args.physicalResourceId || !parentId) {
    return {
      srnResourceType: parent.type,
      resourceId: parentId ?? NEW_RESOURCE_ID,
    };
  }
  return {
    srnResourceType: args.srnResourceType,
    resourceId: args.physicalResourceId,
    parent: { type: parent.type, id: parentId },
  };
};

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

  const name: RequestName = authorization.parent
    ? await nestedRequestName({
        parent: authorization.parent,
        srnResourceType: authorization.srnResourceType,
        physicalResourceId: args.physicalResourceId,
        properties: args.properties,
      })
    : {
        srnResourceType: authorization.srnResourceType,
        resourceId:
          authorization.srnResourceId ??
          args.physicalResourceId ??
          declaredCreatePath({
            createPath: authorization.createPath,
            properties: args.properties,
          }),
      };
  return {
    logicalId: args.logicalId,
    resourceType: args.resourceType,
    operation: args.operation,
    action,
    ...name,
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
  const { parent: _parent, ...request } = args.request;
  return (authorization.references?.(args.decl.properties) ?? []).map(
    (reference) => {
      return { ...request, ...reference };
    }
  );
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
    const built = await buildAuthorizationRequest({
      logicalId,
      resourceType: decl.type,
      operation: creating ? 'create' : 'update',
      physicalResourceId: creating ? null : existing?.physicalResourceId,
      properties: decl.properties,
    });
    if (!built) continue;
    const request = { ...built, ...declaredRequestTags(decl) };
    requests.push(request, ...buildReferenceRequests({ request, decl }));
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
