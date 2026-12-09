import { DomainError } from '../../errors';
import type { GuardrailDocument } from '../guardrailDocument';
import {
  GUARDRAIL_DOCUMENT_KEYS,
  validateGuardrailDocument,
} from '../guardrailDocument';
import {
  createGuardrail,
  deleteGuardrail,
  getGuardrail,
  updateGuardrail,
} from '../guardrails';
import {
  toNullableString,
  toOptionalString,
} from '../resource-inputs/normalizers';
import { defineFormationModule } from './defineFormationModule';
import { isFormationExpression } from './formationSpecLoader';

// The formation resource flattens the REST `document` object to top-level
// properties. Rebuilt from scratch on every create/update rather than merged:
// a resource declaration is always full desired state, and `updateGuardrail`
// replaces the stored document wholesale. A `null` field (one the template
// stopped declaring) is left out of the document.

const hasExpressionField = (properties: Record<string, unknown>): boolean => {
  return GUARDRAIL_DOCUMENT_KEYS.some((key) => {
    return isFormationExpression(properties[key]);
  });
};

const buildGuardrailDocument = (
  properties: Record<string, unknown>
): Record<string, unknown> | undefined => {
  if (properties.class === undefined) return undefined;

  return Object.fromEntries(
    GUARDRAIL_DOCUMENT_KEYS.flatMap((key) => {
      return properties[key] == null ? [] : [[key, properties[key]]];
    })
  );
};

export const guardrailsFormationModule = defineFormationModule({
  resourceType: 'guardrail',
  authorization: {
    srnResourceType: 'guardrail',
    create: 'guardrails:CreateGuardrail',
    update: 'guardrails:UpdateGuardrail',
    delete: 'guardrails:DeleteGuardrail',
  },

  // Skipped when a field is still an unresolved `{ ref / param / sub }`
  // expression, which cannot be validated in isolation; the lib re-validates
  // the resolved document at apply time regardless.
  extraChecks: ({ properties, basePath, errors }) => {
    if (properties.class === undefined || hasExpressionField(properties)) {
      return;
    }
    try {
      validateGuardrailDocument(buildGuardrailDocument(properties));
    } catch (error) {
      const message =
        error instanceof DomainError ? error.message : String(error);
      const named =
        error instanceof DomainError ? error.meta?.field : undefined;
      const field = GUARDRAIL_DOCUMENT_KEYS.find((key) => {
        return key === named;
      });
      errors.push({ path: `${basePath}.${field ?? 'class'}`, message });
    }
  },

  create: ({ properties, projectId, actor }) => {
    return createGuardrail({
      projectId,
      createdBy: actor.author,
      writer: actor,
      name: properties.name as string,
      description: toOptionalString(properties.description),
      document: buildGuardrailDocument(properties)!,
      contextToolId: toNullableString(properties.context_tool_id),
      contextMode: toNullableString(properties.context_mode),
    });
  },

  update: async ({ properties, physicalResourceId, actor }) => {
    await updateGuardrail({
      id: physicalResourceId,
      createdBy: actor.author,
      writer: actor,
      name: toOptionalString(properties.name),
      description: toNullableString(properties.description),
      document: buildGuardrailDocument(properties),
      contextToolId: toNullableString(properties.context_tool_id),
      contextMode: toNullableString(properties.context_mode),
    });
  },

  remove: ({ physicalResourceId }) => {
    return deleteGuardrail({ id: physicalResourceId });
  },

  fetch: ({ physicalResourceId }) => {
    return getGuardrail({ id: physicalResourceId });
  },

  // The stored `document` is flattened back to the template fields, so
  // this view is a mapping rather than a plain field selection.
  read: (guardrail) => {
    const document = guardrail.document as GuardrailDocument;
    return {
      name: guardrail.name,
      description: guardrail.description,
      ...Object.fromEntries(
        GUARDRAIL_DOCUMENT_KEYS.map((key) => {
          return [key, document[key] ?? null];
        })
      ),
      context_tool_id: guardrail.context_tool_id,
      context_mode: guardrail.context_mode,
    };
  },
});
