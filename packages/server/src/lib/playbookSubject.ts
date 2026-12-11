import createDebug from 'debug';

import { DomainError } from '../errors';
import { compileJsonSchema } from './jsonSchemaValidator';
import { isPlainObject } from './plainObject';
import type { JsonSchema, PlaybookSubject } from './playbookDefinition';

const log = createDebug('naturali-engine:playbookSubject');

const MAX_DESCRIPTION = 2_000;

const invalid = (message: string) => {
  return new DomainError('VALIDATION_FAILED', message);
};

const readDescription = (value: unknown): { description?: string } => {
  if (value === undefined) return {};
  if (typeof value !== 'string' || value.length > MAX_DESCRIPTION) {
    throw invalid(
      `definition.subject.description must be a string of at most ${MAX_DESCRIPTION} characters.`
    );
  }
  return { description: value };
};

/** `definition.subject` from the wire: exactly one of `per` and `schema`. */
export const readPlaybookSubject = (args: {
  value: unknown;
}): { subject?: PlaybookSubject } => {
  const { value } = args;
  if (value === undefined) return {};
  if (!isPlainObject(value)) {
    throw invalid('definition.subject must be an object.');
  }
  const description = readDescription(value.description);
  const hasPer = value.per !== undefined;
  const hasSchema = value.schema !== undefined;
  if (hasPer === hasSchema) {
    throw invalid('definition.subject must set exactly one of per and schema.');
  }
  if (hasPer) {
    if (value.per !== 'actor') {
      throw invalid("definition.subject.per must be 'actor'.");
    }
    return { subject: { per: 'actor', ...description } };
  }
  if (!isPlainObject(value.schema) || !compileJsonSchema(value.schema)) {
    throw invalid('definition.subject.schema must be a valid JSON Schema.');
  }
  return {
    subject: { schema: value.schema as JsonSchema, ...description },
  };
};

const readSubjectValue = (subject: unknown): string | undefined => {
  if (subject !== undefined && typeof subject !== 'string') {
    throw invalid('subject must be a string.');
  }
  return subject;
};

/** The subject a declared subject accepts from a create naming `actorId`. */
const declaredSubject = (args: {
  declared: PlaybookSubject;
  subject: string | undefined;
  actorId: string;
}): string => {
  const { declared, subject, actorId } = args;
  if ('per' in declared) {
    if (subject !== undefined && subject !== actorId) {
      throw invalid(
        'subject must be the actor: the playbook declares one case per actor.'
      );
    }
    return actorId;
  }
  const validate = compileJsonSchema(declared.schema);
  if (subject === undefined || !validate || validate(subject) !== true) {
    throw invalid(
      "subject does not match the playbook's declared subject schema."
    );
  }
  return subject;
};

/**
 * The subject a create stores. A declared subject is keyed per actor, so the
 * create names one, and the case is the actor's only case on that subject.
 */
export const resolveCaseSubject = (args: {
  declared: PlaybookSubject | undefined;
  subject: unknown;
  actorId: unknown;
}): string => {
  const { declared, actorId } = args;
  log('resolveCaseSubject: declared=%o', declared);
  const subject = readSubjectValue(args.subject);
  if (!declared) {
    if (subject === undefined || subject.trim() === '') {
      throw invalid('subject is required and must be a non-empty string.');
    }
    return subject;
  }
  if (typeof actorId !== 'string') {
    throw invalid(
      'actor_id is required: the playbook declares a subject, keyed per actor.'
    );
  }
  return declaredSubject({ declared, subject, actorId });
};
