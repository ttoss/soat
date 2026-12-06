/**
 * Builds a `FormationModule` for an operator-registered resource type.
 *
 * The counterpart to `defineFormationModule`: that factory backs a type with an
 * in-process lib call, this one with a signed HTTP round trip to the registered
 * handler. Everything either plugs into is identical — same validation seam,
 * same create/update/delete contract, same drift `read` — so a template author
 * cannot tell a registered type from a built-in one and the engine never
 * branches on it.
 *
 * Validation is the registration's JSON Schema fed through the same three
 * `push*Errors` helpers, plus a plan-time round trip when the registration
 * declares the `validate` capability.
 *
 * Nothing here rewrites a key: the properties bag travels to the handler as a
 * value and returns the same way (`.claude/rules/case-convention.md`).
 */

import createDebug from 'debug';

import { DomainError } from '../../errors';
import { resolveSenderAuthority } from '../assertionSender';
import {
  callFormationHandler,
  type HandlerAssertion,
  requirePhysicalResourceId,
} from '../formationHandlerClient';
import type { FormationResourceTypeRegistration } from '../formationResourceTypeConfig';
import {
  carriedActionsOfRegisteredWrite,
  type WriterRequest,
} from '../formationResourceTypeWriter';
import { normalizeDeclaredProperties } from '../formationsProperties';
import type {
  FormationActor,
  FormationModule,
  UpdateOutcome,
  ValidationError,
} from '../formationsTypes';
import { applySchemaDefaults } from '../openapiSchemaDefaults';
import { isObjectRecord } from '../openapiSchemaFields';
import { resolveInlineSchema } from '../openapiUnknownFields';
import { findProjectPublicId } from '../projects';
import { assertWriterHolds } from '../writerRule';
import {
  pushFieldTypeErrors,
  pushRequiredFieldErrors,
  pushUnknownFieldErrors,
} from './formationSpecLoader';

// ── Validation ────────────────────────────────────────────────────────────

const buildValidator = (args: {
  registration: FormationResourceTypeRegistration;
}) => {
  const { registration } = args;
  const label = registration.name;

  return (validateArgs: {
    properties: unknown;
    basePath: string;
    forUpdate: boolean;
  }): ValidationError[] => {
    if (!isObjectRecord(validateArgs.properties)) {
      return [
        {
          path: validateArgs.basePath,
          message: `${label} \`properties\` must be an object`,
        },
      ];
    }

    const properties = normalizeDeclaredProperties(validateArgs.properties);
    const spec = registration.schemaFields;
    const errors: ValidationError[] = [];
    pushUnknownFieldErrors({
      schema: registration.schema,
      resourceLabel: label,
      properties,
      basePath: validateArgs.basePath,
      errors,
      resolveRef: resolveInlineSchema,
    });
    // A template update is a patch, exactly as for a built-in type.
    pushRequiredFieldErrors({
      schema: registration.schema,
      properties,
      basePath: validateArgs.basePath,
      errors,
      topLevel: !validateArgs.forUpdate,
      resolveRef: resolveInlineSchema,
    });
    pushFieldTypeErrors({
      spec,
      properties,
      basePath: validateArgs.basePath,
      errors,
    });
    return errors;
  };
};

/**
 * Reads the handler's `validate` answer. The handler owns the `path`/`message`
 * of each error it reports — this is its verdict on the template, relayed.
 */
const parseValidationErrors = (
  body: Record<string, unknown>
): ValidationError[] => {
  if (!Array.isArray(body.errors)) return [];
  const errors: ValidationError[] = [];
  for (const entry of body.errors) {
    if (!isObjectRecord(entry)) continue;
    if (typeof entry.message !== 'string') continue;
    errors.push({
      path: typeof entry.path === 'string' ? entry.path : '',
      message: entry.message,
    });
  }
  return errors;
};

// ── Read ──────────────────────────────────────────────────────────────────

const readLiveProperties = async (args: {
  registration: FormationResourceTypeRegistration;
  physicalResourceId: string;
  projectPublicId: string;
}): Promise<Record<string, unknown> | null> => {
  const body = await callFormationHandler({
    registration: args.registration,
    assertion: null,
    request: {
      requestType: 'read',
      logicalId: '',
      resourceKey: args.physicalResourceId,
      projectPublicId: args.projectPublicId,
      physicalResourceId: args.physicalResourceId,
    },
  });

  if (body.exists !== true) return null;
  return isObjectRecord(body.properties) ? body.properties : null;
};

// ── Lifecycle operations ──────────────────────────────────────────────────

/** The deployer's authority in the project, as a direct tool call seals it. */
const deployerAssertion = async (args: {
  actor: FormationActor;
  projectPublicId: string;
}): Promise<HandlerAssertion> => {
  return {
    projectPublicId: args.projectPublicId,
    authority: await resolveSenderAuthority({
      sender: { caller: args.actor, authority: null },
      projectPublicId: args.projectPublicId,
    }),
  };
};

/** The deployer holds every action the write performs; the handler checks none. */
const assertDeployerHolds = async (args: {
  registration: FormationResourceTypeRegistration;
  actor: FormationActor;
  projectId: number;
  request: WriterRequest;
  physicalResourceId?: string;
  properties?: Record<string, unknown>;
}): Promise<void> => {
  await assertWriterHolds({
    carrier: 'registeredResources',
    writer: args.actor,
    projectId: args.projectId,
    carried: {
      actions: carriedActionsOfRegisteredWrite({
        writer: args.registration.writer,
        request: args.request,
        physicalResourceId: args.physicalResourceId,
        properties: args.properties,
      }),
    },
  });
};

type AssertValid = (args: {
  properties: unknown;
  forUpdate: boolean;
}) => Record<string, unknown>;

const buildUpdate = (args: {
  registration: FormationResourceTypeRegistration;
  assertValid: AssertValid;
  log: createDebug.Debugger;
}): FormationModule['update'] => {
  const { registration, assertValid, log } = args;
  const resourceType = registration.name;

  return async ({
    properties: raw,
    physicalResourceId,
    projectId,
    logicalId,
    resourceKey,
    actor,
  }): Promise<UpdateOutcome | void> => {
    const properties = assertValid({ properties: raw, forUpdate: true });
    await assertDeployerHolds({
      registration,
      actor,
      projectId,
      request: 'update',
      physicalResourceId,
      properties,
    });
    const projectPublicId = await findProjectPublicId({ id: projectId });
    const body = await callFormationHandler({
      registration,
      assertion: await deployerAssertion({ actor, projectPublicId }),
      request: {
        requestType: 'update',
        logicalId: logicalId ?? '',
        resourceKey: resourceKey ?? physicalResourceId,
        projectPublicId,
        physicalResourceId,
        properties,
      },
    });
    const returnedId = requirePhysicalResourceId({
      body,
      resourceType,
      requestType: 'update',
    });
    log('updated %s via handler: id=%s', resourceType, physicalResourceId);
    if (returnedId === physicalResourceId) return;

    // A different id back means the handler could not change this resource in
    // place and made a new one; the engine re-points the record and disposes
    // of the old resource under its `deletion_policy`.
    log(
      'handler replaced %s: %s -> %s',
      resourceType,
      physicalResourceId,
      returnedId
    );
    return { replacedWithPhysicalResourceId: returnedId };
  };
};

const buildOperations = (args: {
  registration: FormationResourceTypeRegistration;
  assertValid: AssertValid;
  log: createDebug.Debugger;
}): Pick<FormationModule, 'create' | 'update' | 'delete'> => {
  const { registration, assertValid, log } = args;
  const resourceType = registration.name;

  return {
    create: async ({
      properties: raw,
      projectId,
      logicalId,
      resourceKey,
      actor,
    }) => {
      const properties = assertValid({ properties: raw, forUpdate: false });
      await assertDeployerHolds({
        registration,
        actor,
        projectId,
        request: 'create',
        properties,
      });
      // The handler is told which project in the id its own callers use; the
      // internal row id never leaves the process.
      const projectPublicId = await findProjectPublicId({ id: projectId });
      const body = await callFormationHandler({
        registration,
        assertion: await deployerAssertion({ actor, projectPublicId }),
        request: {
          requestType: 'create',
          logicalId: logicalId ?? '',
          resourceKey: resourceKey ?? logicalId ?? '',
          projectPublicId,
          properties,
        },
      });
      const physicalResourceId = requirePhysicalResourceId({
        body,
        resourceType,
        requestType: 'create',
      });
      log(
        'created %s via handler: projectId=%d id=%s',
        resourceType,
        projectId,
        physicalResourceId
      );
      return physicalResourceId;
    },

    update: buildUpdate({ registration, assertValid, log }),

    delete: async ({
      physicalResourceId,
      projectId,
      logicalId,
      resourceKey,
      actor,
    }) => {
      await assertDeployerHolds({
        registration,
        actor,
        projectId,
        request: 'delete',
        physicalResourceId,
      });
      const projectPublicId = await findProjectPublicId({ id: projectId });
      await callFormationHandler({
        registration,
        assertion: await deployerAssertion({ actor, projectPublicId }),
        request: {
          requestType: 'delete',
          logicalId: logicalId ?? '',
          resourceKey: resourceKey ?? physicalResourceId,
          projectPublicId,
          physicalResourceId,
        },
      });
      log('deleted %s via handler: id=%s', resourceType, physicalResourceId);
    },
  };
};

// ── Optional capabilities ─────────────────────────────────────────────────

/**
 * The members a registration only has when it declared the capability, present
 * as keys or absent entirely — the planner and `resolveFormationOutputs` branch
 * on `read` / `getAttributes` being undefined, which is how a type without the
 * `read` capability becomes drift-exempt rather than silently drift-free.
 */
const buildCapabilityMembers = (args: {
  registration: FormationResourceTypeRegistration;
}): Partial<FormationModule> => {
  const { registration } = args;

  const validateMember: Partial<FormationModule> =
    registration.capabilities.has('validate')
      ? {
          validatePropertiesAsync: async ({ properties, basePath }) => {
            const body = await callFormationHandler({
              registration,
              assertion: null,
              request: {
                requestType: 'validate',
                logicalId: '',
                resourceKey: basePath,
                properties: isObjectRecord(properties)
                  ? normalizeDeclaredProperties(properties)
                  : {},
              },
            });
            return parseValidationErrors(body);
          },
        }
      : {};

  const writeOnlyMember: Partial<FormationModule> =
    registration.writeOnlyProperties.size > 0
      ? {
          // The engine's own declaration for this, and the same one every
          // built-in secret-bearing type makes. It governs storage and every
          // read of a stored template — the handler has already been sent the
          // full bag.
          writeOnlyProperties: [...registration.writeOnlyProperties],
          sanitizeLastAppliedProperties: (properties) => {
            const kept: Record<string, unknown> = {};
            for (const [key, value] of Object.entries(properties)) {
              if (!registration.writeOnlyProperties.has(key)) kept[key] = value;
            }
            return kept;
          },
        }
      : {};

  if (!registration.capabilities.has('read')) {
    return { ...validateMember, ...writeOnlyMember };
  }

  return {
    ...validateMember,
    ...writeOnlyMember,

    read: async ({ physicalResourceId, projectId }) => {
      try {
        return await readLiveProperties({
          registration,
          physicalResourceId,
          projectPublicId: await findProjectPublicId({ id: projectId }),
        });
      } catch {
        // The drift contract every built-in `read` honours: a read that cannot
        // answer reports "gone", it does not fail the plan.
        return null;
      }
    },

    getAttributes: async ({ physicalResourceId, projectId }) => {
      const attributes: Record<string, string> = {};
      let body: Record<string, unknown>;
      try {
        body = await callFormationHandler({
          registration,
          assertion: null,
          request: {
            requestType: 'read',
            logicalId: '',
            resourceKey: physicalResourceId,
            projectPublicId: await findProjectPublicId({ id: projectId }),
            physicalResourceId,
          },
        });
      } catch {
        return attributes;
      }
      if (!isObjectRecord(body.outputs)) return attributes;
      // `ref_attr` resolves to a string, so a non-string output is skipped
      // rather than coerced into one.
      for (const [key, value] of Object.entries(body.outputs)) {
        if (typeof value === 'string') attributes[key] = value;
      }
      return attributes;
    },
  };
};

// ── Factory ───────────────────────────────────────────────────────────────

export const buildRegisteredFormationModule = (args: {
  registration: FormationResourceTypeRegistration;
}): FormationModule => {
  const { registration } = args;
  const resourceType = registration.name;
  const log = createDebug(`naturali-engine:formations:${resourceType}`);
  const validate = buildValidator({ registration });

  const assertValid: AssertValid = (assertArgs) => {
    const errors = validate({
      properties: assertArgs.properties,
      basePath: `resources.<${resourceType}>.properties`,
      forUpdate: assertArgs.forUpdate,
    });
    if (errors.length > 0) {
      throw new DomainError('VALIDATION_FAILED', errors[0].message);
    }
    return normalizeDeclaredProperties(
      assertArgs.properties as Record<string, unknown>
    );
  };

  return {
    resourceType,

    // Gated on the request's own `formations:*` action; each write then asserts
    // what its `writer` declares for the deployer (`assertDeployerHolds`). See
    // `FormationModuleAuthorization`.
    authorization: { operatorRegistered: true },

    withSchemaDefaults: (properties) => {
      return applySchemaDefaults({
        schema: registration.schema,
        properties,
        resolveRef: resolveInlineSchema,
      });
    },

    validateProperties: ({ properties, basePath }) => {
      return validate({ properties, basePath, forUpdate: false });
    },

    ...buildOperations({ registration, assertValid, log }),

    ...buildCapabilityMembers({ registration }),
  };
};
