import { DomainError } from 'src/errors';
import { validateGuardrailDocument } from 'src/lib/guardrailDocument';
import { RUNTIME_CONTEXT_CATALOG } from 'src/lib/guardrailRuntimeCatalog';
import { getRequestSchemaFields } from 'src/lib/openapiSpec';

const expectValidationError = (document: unknown, match?: RegExp) => {
  try {
    validateGuardrailDocument(document);
  } catch (error) {
    expect(error).toBeInstanceOf(DomainError);
    expect((error as DomainError).code).toBe('VALIDATION_FAILED');
    if (match) {
      expect((error as DomainError).message).toMatch(match);
    }
    return;
  }
  throw new Error('expected validateGuardrailDocument to throw');
};

describe('validateGuardrailDocument', () => {
  describe('valid documents', () => {
    test('accepts a bare class literal', () => {
      expect(() => {
        return validateGuardrailDocument({ class: 'C' });
      }).not.toThrow();
    });

    test('accepts each of A/B/C/D as a literal', () => {
      for (const klass of ['A', 'B', 'C', 'D']) {
        expect(() => {
          return validateGuardrailDocument({ class: klass });
        }).not.toThrow();
      }
    });

    test('accepts a class expression over args with a guard over context/runtime', () => {
      expect(() => {
        return validateGuardrailDocument({
          default_class: 'C',
          class: { if: [{ '<': [{ var: 'args.amount' }, 500] }, 'B', 'C'] },
          guard: {
            and: [
              { '<=': [{ var: 'args.amount' }, { var: 'context.max_daily' }] },
              { '<': [{ var: 'runtime.projects.cost_usd.24h' }, 1000] },
            ],
          },
          escalate: true,
        });
      }).not.toThrow();
    });

    test('accepts every key in the runtime catalog', () => {
      for (const key of RUNTIME_CONTEXT_CATALOG) {
        expect(() => {
          return validateGuardrailDocument({
            class: 'B',
            guard: { '!=': [{ var: key }, null] },
          });
        }).not.toThrow();
      }
    });

    test('accepts a var with a default value that is itself an expression', () => {
      expect(() => {
        return validateGuardrailDocument({
          class: 'B',
          guard: {
            '<': [{ var: ['context.spent', { var: 'args.fallback' }] }, 10],
          },
        });
      }).not.toThrow();
    });
  });

  describe('iterator scopes', () => {
    test.each(['some', 'all', 'every', 'none', 'map', 'filter'])(
      'accepts an element var inside %s',
      (operator) => {
        expect(() => {
          return validateGuardrailDocument({
            class: {
              if: [
                {
                  [operator]: [
                    { var: 'args.messages' },
                    { '!!': { var: 'content.type' } },
                  ],
                },
                'D',
                'A',
              ],
            },
          });
        }).not.toThrow();
      }
    );

    test('accepts the reduce scope vars current and accumulator', () => {
      expect(() => {
        return validateGuardrailDocument({
          class: 'B',
          guard: {
            '<': [
              {
                reduce: [
                  { var: 'args.items' },
                  { '+': [{ var: 'current.qty' }, { var: 'accumulator' }] },
                  0,
                ],
              },
              10,
            ],
          },
        });
      }).not.toThrow();
    });

    test('accepts the element itself and its index', () => {
      expect(() => {
        return validateGuardrailDocument({
          class: 'B',
          guard: {
            all: [
              { var: 'args.items' },
              { and: [{ var: '' }, { '<': [{ var: '../index' }, 5] }] },
            ],
          },
        });
      }).not.toThrow();
    });

    test('accepts a root var reached from inside an iterator through ../..', () => {
      expect(() => {
        return validateGuardrailDocument({
          class: 'B',
          guard: {
            some: [
              { var: 'args.items' },
              {
                some: [
                  { var: 'tags' },
                  { '==': [{ var: '' }, { var: '../../../../context.tag' }] },
                ],
              },
            ],
          },
        });
      }).not.toThrow();
    });

    test('checks the namespace of a root var reached through ../..', () => {
      expectValidationError(
        {
          class: 'B',
          guard: {
            some: [
              { var: 'args.items' },
              { '==': [{ var: 'id' }, { var: '../../secret.id' }] },
            ],
          },
        },
        /'secret\.id' is outside the args\.\* \/ context\.\* \/ runtime\.\* namespaces/
      );
    });

    test('checks the runtime catalog for a root var reached through ../..', () => {
      expectValidationError(
        {
          class: 'B',
          guard: {
            all: [
              { var: 'args.items' },
              { '<': [{ var: '../../runtime.nope' }, 1] },
            ],
          },
        },
        /'runtime\.nope' is not in the runtime\.\* catalog/
      );
    });

    test('checks the namespace of the iterated array', () => {
      expectValidationError(
        { class: 'B', guard: { some: [{ var: 'items' }, true] } },
        /'items' is outside/
      );
    });

    test('checks the namespace of the reduce initial value', () => {
      expectValidationError(
        {
          class: 'B',
          guard: {
            reduce: [
              { var: 'args.items' },
              { var: 'current' },
              { var: 'start' },
            ],
          },
        },
        /'start' is outside/
      );
    });
  });

  describe('structural rejections', () => {
    test('rejects a non-object document', () => {
      expectValidationError('C', /must be a JSON object/);
      expectValidationError(['C'], /must be a JSON object/);
      expectValidationError(null, /must be a JSON object/);
    });

    test('rejects an unknown top-level field', () => {
      expectValidationError({ class: 'C', rules: [] }, /unknown field 'rules'/);
    });

    // The document's field list lives in `GuardrailDocument`, and the schema is
    // closed against it, so the two have to name the same fields: a field added
    // to one and not the other is either refused here while the spec advertises
    // it, or advertised nowhere while this accepts it.
    test('the allowed list is the schema field list', () => {
      const { allowedFields } = getRequestSchemaFields({
        schemaName: 'GuardrailDocument',
      });

      expectValidationError(
        { class: 'C', rules: [] },
        new RegExp(`Allowed fields: ${[...allowedFields].join(', ')}\\.`)
      );
    });

    test('rejects a missing class', () => {
      expectValidationError(
        { default_class: 'C' },
        /missing the required 'class'/
      );
    });

    test('rejects an invalid class literal', () => {
      expectValidationError({ class: 'E' }, /class' literal must be one of/);
    });

    test('rejects a class that is a non-logic object', () => {
      expectValidationError(
        { class: { foo: 1 } },
        /class' must be a class literal/
      );
    });

    test('rejects an invalid default_class', () => {
      expectValidationError(
        { class: 'B', default_class: 'Z' },
        /default_class' must be one of/
      );
    });

    test('rejects a guard that is not a JSON Logic expression', () => {
      expectValidationError(
        { class: 'B', guard: { foo: 1 } },
        /guard' must be a JSON Logic expression/
      );
    });

    test('rejects a non-boolean escalate', () => {
      expectValidationError(
        { class: 'B', escalate: 'yes' },
        /escalate' must be a boolean/
      );
    });
  });

  describe('variable namespace rejections (fail-closed)', () => {
    test('rejects a class expression referencing an out-of-namespace var', () => {
      expectValidationError(
        { class: { if: [{ var: 'foo.bar' }, 'B', 'C'] } },
        /class expression references an unknown variable/
      );
    });

    test('rejects a guard referencing a runtime key outside the catalog', () => {
      expectValidationError(
        {
          class: 'B',
          guard: { '<': [{ var: 'runtime.projects.cost_usd.90d' }, 1] },
        },
        /not in the runtime\.\* catalog/
      );
    });

    test('rejects a bare runtime namespace reference', () => {
      expectValidationError(
        { class: 'B', guard: { '!=': [{ var: 'runtime' }, null] } },
        /references an unknown variable/
      );
    });

    test('rejects a namespace other than args, context and runtime', () => {
      expectValidationError(
        {
          class: 'B',
          guard: { '<': [{ var: 'naturaliEngine.projects.cost_usd.24h' }, 1] },
        },
        /outside the args\.\* \/ context\.\* \/ runtime\.\* namespaces/
      );
    });

    test('accepts bare args and context namespace references', () => {
      expect(() => {
        return validateGuardrailDocument({
          class: 'B',
          guard: { and: [{ var: 'args' }, { var: 'context' }] },
        });
      }).not.toThrow();
    });

    test('accepts a positive-integer expires_in (default approval window)', () => {
      expect(() => {
        return validateGuardrailDocument({ class: 'C', expires_in: 259200 });
      }).not.toThrow();
    });
  });

  describe('expires_in', () => {
    test('rejects a non-positive expires_in', () => {
      expectValidationError(
        { class: 'C', expires_in: 0 },
        /expires_in.*positive integer/i
      );
      expectValidationError(
        { class: 'C', expires_in: -60 },
        /expires_in.*positive integer/i
      );
    });

    test('rejects a non-integer expires_in', () => {
      expectValidationError(
        { class: 'C', expires_in: 1.5 },
        /expires_in.*positive integer/i
      );
      expectValidationError(
        { class: 'C', expires_in: '3600' },
        /expires_in.*positive integer/i
      );
    });
  });
});
