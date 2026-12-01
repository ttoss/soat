import createDebug from 'debug';

import type { AuthUser } from '../Context';
import { DomainError } from '../errors';
import {
  BUILT_IN_ACTION_RESOURCE_TYPES,
  UNTYPED_BUILT_IN_MODULES,
  WHOLE_PROJECT,
} from './iamActionResourceTypes';
import {
  findIamActionRegistration,
  findProjectGroupActionResourceTypes,
} from './iamRegistrations';
import { listAllActions } from './permissionCatalog';
import { WHOLE_PROJECT_GROUP } from './projectGroupActions';
import { parseSrn, type SrnStep } from './srn';
import { findSrnType } from './srnRegistry';
import { readTagBag } from './tags';

const log = createDebug('soat:iam:check');

const invalid = (message: string): DomainError => {
  return new DomainError('VALIDATION_FAILED', message);
};

/** The resource types `action` is checked on, or `null` when it is not one. */
const checkableResourceTypes = (
  action: string
): { owner: string; types: ReadonlySet<string> } | null => {
  const registration = findIamActionRegistration(action);
  if (registration) {
    return {
      owner: `module '${registration.module}' registered`,
      types: registration.resourceTypes,
    };
  }
  if (!listAllActions().has(action)) return null;
  const module = action.split(':')[0];
  const untyped = Object.hasOwn(UNTYPED_BUILT_IN_MODULES, module)
    ? UNTYPED_BUILT_IN_MODULES[module].checkedOn
    : null;
  return {
    owner: `module '${module}' checks its actions on`,
    types: new Set(
      BUILT_IN_ACTION_RESOURCE_TYPES[module] ?? (untyped ? [untyped] : [])
    ),
  };
};

/** Whether `iam/check` answers `action` on `resourceType`. */
export const isCheckableOn = (args: {
  action: string;
  resourceType: string;
}): boolean => {
  return (
    checkableResourceTypes(args.action)?.types.has(args.resourceType) ?? false
  );
};

/**
 * Throws naming the first declared action `iam/check` would not answer on its
 * type: a declaration nothing can be granted would refuse every write.
 */
export const assertDeclaredActionsCheckable = (args: {
  owner: string;
  actions: ReadonlyArray<{ action: string; resourceType: string }>;
}): void => {
  for (const { action, resourceType } of args.actions) {
    if (isCheckableOn({ action, resourceType })) continue;
    throw new Error(
      `${args.owner} declares ${action} on '${resourceType}', which is neither a built-in action on that type nor one a registered IAM module declares on it`
    );
  }
};

/** A parsed name: its steps, root first, and the id of its root. */
type CheckedName = { resource: string; steps: SrnStep[]; rootId: string };

/** The type a check on `name` is answered on: the leaf's, or the whole root. */
const checkedType = (name: CheckedName): string => {
  return name.steps.length === 1 && name.steps[0].id !== undefined
    ? WHOLE_PROJECT
    : name.steps[name.steps.length - 1].type;
};

/**
 * The steps of `name` that carry tags, root first. A type the registry does
 * not know may carry tags, so its caller states its bag.
 */
const taggedSteps = (name: CheckedName): SrnStep[] => {
  return name.steps.filter((step) => {
    return step.id !== undefined && (findSrnType(step.type)?.tagged ?? true);
  });
};

/**
 * One bag per tagged node of the name, root first: `tags` holds exactly one
 * per tagged node, an absent `tags` is every node untagged.
 */
const readTagBags = (args: {
  name: CheckedName;
  tags: unknown;
}): Record<string, string>[] => {
  const tagged = taggedSteps(args.name);
  if (args.tags === undefined) {
    return tagged.map(() => {
      return {};
    });
  }
  if (!Array.isArray(args.tags) || args.tags.length !== tagged.length) {
    throw invalid(
      `context.tags holds one bag per tagged node of the resource, root first: ${tagged.length} here (${
        tagged
          .map((step) => {
            return step.type;
          })
          .join(', ') || 'none'
      })`
    );
  }
  return args.tags.map((bag) => {
    return readTagBag(bag) ?? {};
  });
};

const parseCheckedName = (resource: unknown): CheckedName => {
  if (typeof resource !== 'string') throw invalid('resource is required');
  const parsed = parseSrn(resource);
  if (!parsed.ok || parsed.value.kind !== 'name') {
    throw invalid(
      `resource '${resource}' must be srn:project/<project_id>[/<type>[/<id>]...] or srn:project_group/<project_group_id>[/<type>[/<id>]]`
    );
  }
  const [root] = parsed.value.steps;
  if (
    (root.type !== 'project' && root.type !== 'project_group') ||
    root.id === undefined
  ) {
    throw invalid(`resource '${resource}' is in no project or project group`);
  }
  return { resource, steps: parsed.value.steps, rootId: root.id };
};

/** A project group action on its project group's name, through `isAllowedOnProjectGroup`. */
const checkProjectGroupPermission = async (args: {
  isAllowedOnProjectGroup: AuthUser['isAllowedOnProjectGroup'];
  action: string;
  types: ReadonlySet<string>;
  name: CheckedName;
}): Promise<{ allowed: boolean }> => {
  const type =
    checkedType(args.name) === WHOLE_PROJECT
      ? WHOLE_PROJECT_GROUP
      : checkedType(args.name);
  if (!args.types.has(type)) {
    throw invalid(
      `resource type '${type}' is not one project group action '${args.action}' is checked on`
    );
  }
  const allowed = await args.isAllowedOnProjectGroup({
    projectGroupPublicId: args.name.rootId,
    action: args.action,
    resource: args.name.resource,
  });
  log(
    'checkProjectGroupPermission: action=%s resource=%s allowed=%s',
    args.action,
    args.name.resource,
    allowed
  );
  return { allowed };
};

/**
 * Whether the caller's own policies allow a deployment-registered or built-in
 * action on a name, through the same `isAllowed` the runtime's routes call,
 * with one tag bag per tagged node of the name. It evaluates policies only:
 * it neither reads nor asserts that the resource exists.
 */
export const checkIamPermission = async (args: {
  isAllowed: AuthUser['isAllowed'];
  isAllowedOnProjectGroup: AuthUser['isAllowedOnProjectGroup'];
  action: unknown;
  resource: unknown;
  tags: unknown;
}): Promise<{ allowed: boolean }> => {
  if (typeof args.action !== 'string') throw invalid('action is required');
  const name = parseCheckedName(args.resource);
  const { resource } = name;
  const groupTypes = findProjectGroupActionResourceTypes(args.action);
  const onProjectGroup = name.steps[0].type === 'project_group';
  if (onProjectGroup !== (groupTypes !== undefined)) {
    throw invalid(
      `action '${args.action}' and resource must both be a project group's, srn:project_group/<project_group_id>/..., or neither`
    );
  }
  const tagBags = readTagBags({ name, tags: args.tags });
  if (groupTypes) {
    return checkProjectGroupPermission({
      ...args,
      action: args.action,
      types: groupTypes,
      name,
    });
  }
  const checkable = checkableResourceTypes(args.action);
  if (!checkable) {
    throw invalid(
      `action '${args.action}' is neither an action this deployment registered nor a built-in one`
    );
  }
  const type = checkedType(name);
  if (!checkable.types.has(type)) {
    throw invalid(`resource type '${type}' is not one ${checkable.owner}`);
  }
  const allowed = await args.isAllowed({
    projectPublicId: name.rootId,
    action: args.action,
    resource,
    tagBags,
  });
  log(
    'checkIamPermission: action=%s resource=%s allowed=%s',
    args.action,
    resource,
    allowed
  );
  return { allowed };
};
