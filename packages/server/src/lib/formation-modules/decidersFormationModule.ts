import { DomainError } from '../../errors';
import { parseDeciderEscalation } from '../deciderEscalation';
import { parseDeciderQuestions } from '../deciderQuestions';
import {
  createDecider,
  deleteDecider,
  getDecider,
  updateDecider,
} from '../deciders';
import { isPlainObject } from '../plainObject';
import {
  toNullableArray,
  toNullableString,
  toOptionalString,
} from '../resource-inputs/normalizers';
import { defineFormationModule } from './defineFormationModule';

export const decidersFormationModule = defineFormationModule({
  resourceType: 'decider',
  authorization: {
    srnResourceType: 'decider',
    create: 'deciders:CreateDecider',
    update: 'deciders:UpdateDecider',
    delete: 'deciders:DeleteDecider',
  },

  // The questions and the escalation are checked by the validators the route
  // uses; the answerer resolves only at apply.
  extraChecks: ({ properties, basePath, errors }) => {
    const check = (path: string, validate: () => unknown) => {
      try {
        validate();
      } catch (error) {
        errors.push({
          path: `${basePath}.${path}`,
          message: error instanceof DomainError ? error.message : String(error),
        });
      }
    };
    if (properties.questions !== undefined) {
      check('questions', () => {
        return parseDeciderQuestions(properties.questions);
      });
    }
    const { answerer } = properties;
    if (properties.escalation != null && isPlainObject(answerer)) {
      check('escalation', () => {
        return parseDeciderEscalation({
          escalation: properties.escalation,
          answererType: String(answerer.type),
        });
      });
    }
  },

  create: ({ properties, projectId, actor }) => {
    return createDecider({
      projectId,
      createdBy: actor.author,
      writer: actor,
      name: properties.name,
      description: toNullableString(properties.description),
      answerer: properties.answerer,
      escalation: properties.escalation,
      questions: properties.questions,
      policyIds: toNullableArray<string>(properties.policy_ids),
    });
  },

  update: ({ properties, physicalResourceId, actor }) => {
    return updateDecider({
      id: physicalResourceId,
      createdBy: actor.author,
      writer: actor,
      name: toOptionalString(properties.name),
      description: toNullableString(properties.description),
      answerer: properties.answerer,
      escalation: properties.escalation,
      questions: properties.questions,
      policyIds: toNullableArray<string>(properties.policy_ids),
    });
  },

  remove: ({ physicalResourceId }) => {
    return deleteDecider({ id: physicalResourceId });
  },

  fetch: ({ physicalResourceId }) => {
    return getDecider({ id: physicalResourceId });
  },
});
