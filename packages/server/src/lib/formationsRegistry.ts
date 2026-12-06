import { actorsFormationModule } from './formation-modules/actorsFormationModule';
import { agentsFormationModule } from './formation-modules/agentsFormationModule';
import { aiProvidersFormationModule } from './formation-modules/aiProvidersFormationModule';
import { apiKeysFormationModule } from './formation-modules/apiKeysFormationModule';
import { chatsFormationModule } from './formation-modules/chatsFormationModule';
import { collectionsFormationModule } from './formation-modules/collectionsFormationModule';
import { conversationsFormationModule } from './formation-modules/conversationsFormationModule';
import { datasetItemsFormationModule } from './formation-modules/datasetItemsFormationModule';
import { datasetsFormationModule } from './formation-modules/datasetsFormationModule';
import { decidersFormationModule } from './formation-modules/decidersFormationModule';
import { documentsFormationModule } from './formation-modules/documentsFormationModule';
import { evalsFormationModule } from './formation-modules/evalsFormationModule';
import { filesFormationModule } from './formation-modules/filesFormationModule';
import { guardrailsFormationModule } from './formation-modules/guardrailsFormationModule';
import { ingestionRulesFormationModule } from './formation-modules/ingestionRulesFormationModule';
import { memoriesFormationModule } from './formation-modules/memoriesFormationModule';
import { memoryRulesFormationModule } from './formation-modules/memoryRulesFormationModule';
import { memoryStoresFormationModule } from './formation-modules/memoryStoresFormationModule';
import { metadataSchemasFormationModule } from './formation-modules/metadataSchemasFormationModule';
import { modelRoutesFormationModule } from './formation-modules/modelRoutesFormationModule';
import { oauthClientsFormationModule } from './formation-modules/oauthClientsFormationModule';
import { orchestrationsFormationModule } from './formation-modules/orchestrationsFormationModule';
import { playbooksFormationModule } from './formation-modules/playbooksFormationModule';
import { policiesFormationModule } from './formation-modules/policiesFormationModule';
import { pricesFormationModule } from './formation-modules/pricesFormationModule';
import { quotasFormationModule } from './formation-modules/quotasFormationModule';
import { buildRegisteredFormationModule } from './formation-modules/registeredFormationModule';
import { secretsFormationModule } from './formation-modules/secretsFormationModule';
import { sessionsFormationModule } from './formation-modules/sessionsFormationModule';
import { toolsFormationModule } from './formation-modules/toolsFormationModule';
import { triggersFormationModule } from './formation-modules/triggersFormationModule';
import { webhooksFormationModule } from './formation-modules/webhooksFormationModule';
import { workflowsFormationModule } from './formation-modules/workflowsFormationModule';
import type { FormationResourceTypeRegistration } from './formationResourceTypeConfig';
import { loadFormationResourceTypeConfig } from './formationResourceTypeConfigFile';
import { declaredActionsOf } from './formationResourceTypeWriter';
import type { FormationModule } from './formationsTypes';
import { assertDeclaredActionsCheckable } from './iamCheck';
import { findSrnType } from './srnRegistry';

/** Per SRN type a template may declare, the module that deploys it. */
const registeredModules = new Map<string, FormationModule>();

/**
 * The one writer of `registeredModules`: a formation type is an SRN type, so a
 * module for a type the SRN registry lacks is refused.
 */
const setFormationModule = (args: {
  module: FormationModule;
  replaces: boolean;
}): void => {
  const { resourceType } = args.module;
  if (!findSrnType(resourceType)) {
    throw new Error(
      `Cannot register formation resource type '${resourceType}': it is not an SRN type`
    );
  }
  /* istanbul ignore next */
  if (!args.replaces && registeredModules.has(resourceType)) {
    throw new Error(
      `Duplicate formation module registration for resource type: ${resourceType}`
    );
  }
  registeredModules.set(resourceType, args.module);
};

const registerFormationModule = (args: { module: FormationModule }): void => {
  setFormationModule({ module: args.module, replaces: false });
};

registerFormationModule({ module: actorsFormationModule });
registerFormationModule({ module: agentsFormationModule });
registerFormationModule({ module: toolsFormationModule });
registerFormationModule({ module: aiProvidersFormationModule });
registerFormationModule({ module: apiKeysFormationModule });
registerFormationModule({ module: documentsFormationModule });
registerFormationModule({ module: memoryStoresFormationModule });
registerFormationModule({ module: memoriesFormationModule });
registerFormationModule({ module: memoryRulesFormationModule });
registerFormationModule({ module: modelRoutesFormationModule });
registerFormationModule({ module: webhooksFormationModule });
registerFormationModule({ module: chatsFormationModule });
registerFormationModule({ module: collectionsFormationModule });
registerFormationModule({ module: conversationsFormationModule });
registerFormationModule({ module: filesFormationModule });
registerFormationModule({ module: guardrailsFormationModule });
registerFormationModule({ module: ingestionRulesFormationModule });
registerFormationModule({ module: policiesFormationModule });
registerFormationModule({ module: pricesFormationModule });
registerFormationModule({ module: metadataSchemasFormationModule });
registerFormationModule({ module: quotasFormationModule });
registerFormationModule({ module: secretsFormationModule });
registerFormationModule({ module: oauthClientsFormationModule });
registerFormationModule({ module: sessionsFormationModule });
registerFormationModule({ module: orchestrationsFormationModule });
registerFormationModule({ module: triggersFormationModule });
registerFormationModule({ module: datasetsFormationModule });
registerFormationModule({ module: datasetItemsFormationModule });
registerFormationModule({ module: evalsFormationModule });
registerFormationModule({ module: workflowsFormationModule });
registerFormationModule({ module: decidersFormationModule });
registerFormationModule({ module: playbooksFormationModule });

/**
 * The types that ship with naturali engine, frozen after the registrations above.
 *
 * Distinct from `supportedResourceTypes()`, which also counts the types a
 * deployment operator registered. The two are only equal on a deployment with
 * no registration file — which is why the distinction has to be explicit: the
 * rules that are genuinely about *built-ins* (each has a
 * `*ResourceProperties` schema in `formations.yaml`; none may be shadowed by a
 * registration) would otherwise silently start asserting things about custom
 * types they cannot hold for.
 */
const BUILT_IN_MODULES: ReadonlyMap<string, FormationModule> = new Map(
  registeredModules
);

const BUILT_IN_RESOURCE_TYPES: ReadonlySet<string> = new Set(
  BUILT_IN_MODULES.keys()
);

export const builtInResourceTypes = (): ReadonlySet<string> => {
  return BUILT_IN_RESOURCE_TYPES;
};

export const getFormationModule = (args: {
  resourceType: string;
}): FormationModule | undefined => {
  return registeredModules.get(args.resourceType);
};

/** What a template may clear on this type by dropping the property. */
export const clearablePropertiesOf = (
  resourceType: string
): ReadonlySet<string> => {
  return (
    registeredModules.get(resourceType)?.clearableProperties?.() ?? new Set()
  );
};

/**
 * Built-ins the deployment turned off. Their modules stay registered, so a
 * formation that already holds one still plans its teardown and deletes.
 */
const disabledResourceTypes = new Set<string>();

/**
 * The resource types a formation template may declare: the registry minus what
 * the deployment disabled, derived rather than restated, so registering a
 * module is the single step that makes its type reachable.
 */
export const supportedResourceTypes = (): ReadonlySet<string> => {
  return new Set(
    [...registeredModules.keys()].filter((type) => {
      return !disabledResourceTypes.has(type);
    })
  );
};

// ── Operator-registered resource types ────────────────────────────────────

/**
 * Adds the resource types a deployment operator declared.
 *
 * Called once from `initFormationResourceTypes` at boot with the contents of the
 * file `FORMATION_RESOURCE_TYPES_CONFIG` names, and deliberately not reachable
 * from any route: the handler URL and its signing secret are deployment config
 * at the same trust level as the database URL.
 *
 * A registration replaces a built-in only when it declares `overridesBuiltin`,
 * and declares it only for a built-in name; anything else throws. The parser
 * rejects both earlier with a message naming the file; this is the backstop for
 * any other caller. Its name must be an SRN type, which a deployment declares
 * in its IAM registrations' `types`, and every action its `writer` declares
 * must be one `iam/check` answers, so IAM registrations load first.
 */
export const registerFormationResourceTypes = (args: {
  registrations: FormationResourceTypeRegistration[];
}): void => {
  for (const registration of args.registrations) {
    const isBuiltIn = BUILT_IN_RESOURCE_TYPES.has(registration.name);
    if (isBuiltIn !== registration.overridesBuiltin) {
      throw new Error(
        isBuiltIn
          ? `Cannot register formation resource type '${registration.name}': it is a built-in type and the registration does not override it`
          : `Cannot override formation resource type '${registration.name}': it is not a built-in type`
      );
    }
    if (disabledResourceTypes.has(registration.name)) {
      throw new Error(
        `Cannot register formation resource type '${registration.name}': the deployment disables it`
      );
    }
    assertDeclaredActionsCheckable({
      owner: `Formation resource type '${registration.name}'`,
      actions: declaredActionsOf(registration.writer),
    });
    setFormationModule({
      module: buildRegisteredFormationModule({ registration }),
      replaces: isBuiltIn,
    });
  }
};

/**
 * Removes operator-registered types again. Exists for tests, which must not
 * leak a registry mutation into another file (`.claude/rules/tests.md`); a
 * built-in is never removable, and an overridden one gets its module back.
 */
export const unregisterFormationResourceTypes = (args: {
  names: string[];
}): void => {
  for (const name of args.names) {
    const builtIn = BUILT_IN_MODULES.get(name);
    if (builtIn) {
      setFormationModule({ module: builtIn, replaces: true });
    } else {
      registeredModules.delete(name);
    }
  }
};

/**
 * Takes built-in types out of what a template may declare. Only a built-in
 * still served by its own module is disableable; anything else throws, as the
 * parser does earlier with a message naming the file.
 */
export const disableFormationResourceTypes = (args: {
  names: string[];
}): void => {
  for (const name of args.names) {
    const builtIn = BUILT_IN_MODULES.get(name);
    if (!builtIn || registeredModules.get(name) !== builtIn) {
      throw new Error(
        `Cannot disable formation resource type '${name}': only a built-in type the deployment does not override is disableable`
      );
    }
    disabledResourceTypes.add(name);
  }
};

/** Undoes `disableFormationResourceTypes`; exists for tests, like `unregister…`. */
export const enableFormationResourceTypes = (args: {
  names: string[];
}): void => {
  for (const name of args.names) {
    disabledResourceTypes.delete(name);
  }
};

/**
 * Loads the registration file, if the deployment named one, then registers and
 * disables what it declares. Any problem throws, which fails the boot — see
 * `formationResourceTypeConfig.ts` for why that is the right outcome.
 */
export const initFormationResourceTypes = (): void => {
  const config = loadFormationResourceTypeConfig({
    builtInTypes: BUILT_IN_RESOURCE_TYPES,
    env: process.env,
  });
  registerFormationResourceTypes({ registrations: config.registrations });
  disableFormationResourceTypes({ names: [...config.disabledTypes] });
};
