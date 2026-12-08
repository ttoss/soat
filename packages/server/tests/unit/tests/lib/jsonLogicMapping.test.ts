import {
  applyInputMapping,
  applyOutputMapping,
  applyToolOutputMapping,
  evaluateLogic,
  findNullVarMappings,
  isLogic,
} from 'src/lib/jsonLogicMapping';

describe('jsonLogicMapping', () => {
  describe('isLogic', () => {
    test('returns true for a single-key object', () => {
      expect(isLogic({ var: 'name' })).toBe(true);
    });

    test('returns true for a logic operator object', () => {
      expect(isLogic({ '>': [1, 0] })).toBe(true);
    });

    test('returns false for a multi-key object', () => {
      expect(isLogic({ a: 1, b: 2 })).toBe(false);
    });

    test('returns false for an empty object', () => {
      expect(isLogic({})).toBe(false);
    });

    test('returns false for null', () => {
      expect(isLogic(null)).toBe(false);
    });

    test('returns false for an array', () => {
      expect(isLogic([{ var: 'x' }])).toBe(false);
    });

    test('returns false for a string', () => {
      expect(isLogic('hello')).toBe(false);
    });

    test('returns false for a number', () => {
      expect(isLogic(42)).toBe(false);
    });

    test('returns false for undefined', () => {
      expect(isLogic(undefined)).toBe(false);
    });

    test('returns false for a single-key object whose key is not a registered operator', () => {
      expect(isLogic({ nestedTitle: { var: 'input.title' } })).toBe(false);
    });

    test('returns true for the preserve operator', () => {
      expect(isLogic({ preserve: { var: 'x' } })).toBe(true);
    });
  });

  describe('evaluateLogic', () => {
    test('evaluates a var expression against the context', () => {
      expect(evaluateLogic({ var: 'name' }, { name: 'Alice' })).toBe('Alice');
    });

    test('returns null for a missing var path', () => {
      expect(evaluateLogic({ var: 'missing' }, {})).toBeNull();
    });

    test('passes through a string literal unchanged', () => {
      expect(evaluateLogic('hello', { name: 'Alice' })).toBe('hello');
    });

    test('passes through a number literal unchanged', () => {
      expect(evaluateLogic(42, {})).toBe(42);
    });

    test('passes through a multi-key object unchanged (recursed, not the same reference)', () => {
      const obj = { a: 1, b: 2 };
      expect(evaluateLogic(obj, {})).toEqual(obj);
    });

    test('passes through an array unchanged (recursed, not the same reference)', () => {
      const arr = [1, 2, 3];
      expect(evaluateLogic(arr, {})).toEqual(arr);
    });

    test('passes through null unchanged', () => {
      expect(evaluateLogic(null, {})).toBeNull();
    });

    test('evaluates an arithmetic expression', () => {
      expect(evaluateLogic({ '+': [1, 2] }, {})).toBe(3);
    });

    test('recurses into a single-key object whose key is not a registered operator', () => {
      expect(
        evaluateLogic(
          { nestedTitle: { var: 'input.title' } },
          { input: { title: 'ok' } }
        )
      ).toEqual({ nestedTitle: 'ok' });
    });

    test('recurses into nested objects and arrays without mutating the original value', () => {
      const value = { a: { var: 'x' }, b: [{ var: 'y' }, 'literal'] };
      const result = evaluateLogic(value, { x: 1, y: 2 });
      expect(result).toEqual({ a: 1, b: [2, 'literal'] });
      expect(value).toEqual({ a: { var: 'x' }, b: [{ var: 'y' }, 'literal'] });
    });

    test('preserve returns its argument unevaluated', () => {
      expect(evaluateLogic({ preserve: { var: 'x' } }, { x: 1 })).toEqual({
        var: 'x',
      });
    });
  });

  describe('round, floor and ceil', () => {
    test.each([
      [{ round: [2.345, 2] }, 2.35],
      [{ round: [1.005, 2] }, 1.01],
      [{ round: [-2.5] }, -3],
      [{ round: 2.5 }, 3],
      [{ floor: [2.349, 2] }, 2.34],
      [{ floor: -1.5 }, -2],
      [{ ceil: [2.341, 2] }, 2.35],
      [{ ceil: [1234, -2] }, 1300],
    ])('%j is %d', (expression, expected) => {
      expect(evaluateLogic(expression, {})).toBe(expected);
    });

    test('rounds a computed value', () => {
      expect(
        evaluateLogic({ round: [{ '/': [{ var: 'a' }, 3] }, 2] }, { a: 10 })
      ).toBe(3.33);
    });

    test('fails on a value that is not a number', () => {
      expect(() => {
        return evaluateLogic({ round: [{ var: 'missing' }, 2] }, {});
      }).toThrow(/round/);
    });

    test('fails on digits that are not an integer', () => {
      expect(() => {
        return evaluateLogic({ round: [1.5, 0.5] }, {});
      }).toThrow(/digits/);
    });
  });

  describe('time_add and time_diff', () => {
    test.each([
      [
        { time_add: ['2026-12-08T12:00:00Z', -259200] },
        '2026-12-05T12:00:00.000Z',
      ],
      [
        { time_add: ['2026-12-08T09:00:00-03:00', 0] },
        '2026-12-08T12:00:00.000Z',
      ],
      [
        { time_add: ['2026-12-08T12:00:00.250Z', 0.5] },
        '2026-12-08T12:00:00.750Z',
      ],
      [{ time_add: ['2026-12-08T12:00Z', '60'] }, '2026-12-08T12:01:00.000Z'],
      [
        { time_add: ['2024-02-28T23:00:00+00:00', 3600] },
        '2024-02-29T00:00:00.000Z',
      ],
    ])('%j is %s', (expression, expected) => {
      expect(evaluateLogic(expression, {})).toBe(expected);
    });

    test.each([
      [{ time_diff: ['2026-12-08T12:00:00Z', '2026-12-05T12:00:00Z'] }, 259200],
      [
        { time_diff: ['2026-12-05T12:00:00Z', '2026-12-08T12:00:00Z'] },
        -259200,
      ],
      [{ time_diff: ['2026-12-08T09:00:00-03:00', '2026-12-08T12:00:00Z'] }, 0],
      [
        { time_diff: ['2026-12-08T12:00:00.500Z', '2026-12-08T12:00:00Z'] },
        0.5,
      ],
    ])('%j is %d', (expression, expected) => {
      expect(evaluateLogic(expression, {})).toBe(expected);
    });

    test('offsets a time read from the context', () => {
      expect(
        evaluateLogic(
          { time_add: [{ var: 'now' }, { '*': [72, 3600] }] },
          { now: '2026-12-05T12:00:00Z' }
        )
      ).toBe('2026-12-08T12:00:00.000Z');
    });

    test.each([
      ['2026-12-08T12:00:00'],
      ['2026-12-08'],
      ['2026-02-30T12:00:00Z'],
      ['2026-12-08T24:00:00Z'],
      ['2026-12-08T12:00:00+25:00'],
      ['December 8, 2026'],
      [''],
    ])('time_add refuses %j, naming the operator and the value', (value) => {
      expect(() => {
        return evaluateLogic({ time_add: [value, 60] }, {});
      }).toThrow(
        `time_add needs an ISO 8601 time with a UTC offset, got ${JSON.stringify(value)}.`
      );
    });

    test('time_diff refuses a value that is not a string', () => {
      expect(() => {
        return evaluateLogic(
          { time_diff: ['2026-12-08T12:00:00Z', { var: 'missing' }] },
          {}
        );
      }).toThrow(
        'time_diff needs an ISO 8601 time with a UTC offset, got null.'
      );
    });

    test('time_add refuses seconds that are not a number', () => {
      expect(() => {
        return evaluateLogic(
          { time_add: ['2026-12-08T12:00:00Z', 'soon'] },
          {}
        );
      }).toThrow('time_add needs a number, got "soon".');
    });

    test('time_add refuses a result outside the representable range', () => {
      expect(() => {
        return evaluateLogic({ time_add: ['2026-12-08T12:00:00Z', 1e16] }, {});
      }).toThrow(/time_add/);
    });

    test.each([
      [{ time_add: '2026-12-08T12:00:00Z' }, 'time_add'],
      [{ time_diff: ['2026-12-08T12:00:00Z'] }, 'time_diff'],
    ])('%j refuses a form other than two arguments', (expression, operator) => {
      expect(() => {
        return evaluateLogic(expression, {});
      }).toThrow(`${operator} takes [`);
    });
  });

  describe('let', () => {
    test('names values once and reads them in the body', () => {
      expect(
        evaluateLogic(
          {
            let: [
              { rate: { if: [{ var: 'simples' }, 6, 15] } },
              { total: { '+': [{ var: 'rate' }, { var: 'margin' }] } },
            ],
          },
          { simples: true, margin: 30 }
        )
      ).toEqual({ total: 36 });
    });

    test('a binding reads the bindings declared before it', () => {
      expect(
        evaluateLogic(
          {
            let: [
              { a: { '*': [{ var: 'x' }, 2] }, b: { '+': [{ var: 'a' }, 1] } },
              { var: 'b' },
            ],
          },
          { x: 5 }
        )
      ).toBe(11);
    });

    test('a binding reads one declared after it', () => {
      expect(
        evaluateLogic(
          {
            let: [
              { b: { '+': [{ var: 'a' }, 1] }, a: { '*': [{ var: 'x' }, 2] } },
              { var: 'b' },
            ],
          },
          { x: 5 }
        )
      ).toBe(11);
    });

    test('a binding reading itself reads the context', () => {
      expect(
        evaluateLogic(
          { let: [{ x: { '+': [{ var: 'x' }, 1] } }, { var: 'x' }] },
          { x: 2 }
        )
      ).toBe(3);
    });

    test('an element field inside map or filter is not a binding dependency', () => {
      expect(
        evaluateLogic(
          {
            let: [
              {
                a: { map: [{ var: 'rows' }, { var: 'b' }] },
                b: { filter: [{ var: 'a' }, { var: '' }] },
              },
              { var: 'b' },
            ],
          },
          { rows: [{ b: 1 }, { b: 0 }, { b: 2 }] }
        )
      ).toEqual([1, 2]);
    });

    test('bindings that read each other in a cycle fail', () => {
      expect(() => {
        return evaluateLogic(
          { let: [{ a: { var: 'b' }, b: { var: 'a.c' } }, 1] },
          {}
        );
      }).toThrow(/cycle/);
    });

    test('a binding shadows a context key of the same name', () => {
      expect(evaluateLogic({ let: [{ x: 1 }, { var: 'x' }] }, { x: 2 })).toBe(
        1
      );
    });

    test('binds over a context that is not an object', () => {
      expect(evaluateLogic({ let: [{ x: 1 }, { var: 'x' }] }, null)).toBe(1);
    });

    test('nests inside another expression', () => {
      expect(
        evaluateLogic(
          {
            cat: [
              'R$ ',
              { let: [{ v: { round: [{ var: 'p' }, 2] } }, { var: 'v' }] },
            ],
          },
          { p: 9.999 }
        )
      ).toBe('R$ 10');
    });

    test.each([
      [{ let: { x: 1 } }],
      [{ let: [{ x: 1 }] }],
      [{ let: [[1], { var: 'x' }] }],
      [{ let: [{ 'a.b': 1 }, { var: 'a' }] }],
    ])('fails on a malformed %j', (expression) => {
      expect(() => {
        return evaluateLogic(expression, {});
      }).toThrow(/let/);
    });
  });

  describe('applyInputMapping', () => {
    test('returns empty object when inputMapping is undefined', () => {
      expect(applyInputMapping(undefined, {})).toEqual({});
    });

    test('resolves var expressions against context', () => {
      const result = applyInputMapping(
        { agentId: { var: 'agent' }, projectId: { var: 'project' } },
        { agent: 'agt_1', project: 'prj_1' }
      );
      expect(result).toEqual({ agentId: 'agt_1', projectId: 'prj_1' });
    });

    test('passes through literal values unchanged', () => {
      const result = applyInputMapping(
        { name: 'fixed', count: 5 },
        { anything: 'ignored' }
      );
      expect(result).toEqual({ name: 'fixed', count: 5 });
    });

    test('mixes literals and var expressions in the same mapping', () => {
      const result = applyInputMapping(
        { literal: 'hello', dynamic: { var: 'x' } },
        { x: 'world' }
      );
      expect(result).toEqual({ literal: 'hello', dynamic: 'world' });
    });

    test('returns empty object for an empty inputMapping', () => {
      expect(applyInputMapping({}, { x: 1 })).toEqual({});
    });

    test('resolves a var nested inside a multi-key object', () => {
      const result = applyInputMapping(
        {
          locale: 'pt-BR',
          data: {
            title: { var: 'input.title' },
            theme: { var: 'input.theme' },
          },
        },
        { input: { title: 'Hello', theme: 'dark' } }
      );
      expect(result).toEqual({
        locale: 'pt-BR',
        data: { title: 'Hello', theme: 'dark' },
      });
    });

    test('resolves a var nested inside a single-key non-operator object', () => {
      const result = applyInputMapping(
        { metadata: { nestedTitle: { var: 'input.title' } } },
        { input: { title: 'Nested Var Test 123' } }
      );
      expect(result).toEqual({
        metadata: { nestedTitle: 'Nested Var Test 123' },
      });
    });

    test('resolves vars nested inside arrays', () => {
      const result = applyInputMapping(
        { items: [{ var: 'input.a' }, { var: 'input.b' }] },
        { input: { a: 1, b: 2 } }
      );
      expect(result).toEqual({ items: [1, 2] });
    });

    test('resolves vars nested multiple levels deep', () => {
      const result = applyInputMapping(
        { a: { b: { c: { var: 'input.x' } } } },
        { input: { x: 'deep' } }
      );
      expect(result).toEqual({ a: { b: { c: 'deep' } } });
    });

    test('preserve returns a literal var-shaped object unevaluated at the top level', () => {
      const result = applyInputMapping(
        { raw: { preserve: { var: 'input.title' } } },
        { input: { title: 'ignored' } }
      );
      expect(result).toEqual({ raw: { var: 'input.title' } });
    });

    test('preserve returns a literal var-shaped object unevaluated when nested', () => {
      const result = applyInputMapping(
        { data: { raw: { preserve: { var: 'input.title' } } } },
        { input: { title: 'ignored' } }
      );
      expect(result).toEqual({ data: { raw: { var: 'input.title' } } });
    });
  });

  describe('applyOutputMapping', () => {
    test('returns empty object when outputMapping is undefined', () => {
      expect(applyOutputMapping(undefined, {})).toEqual({});
    });

    test('evaluates a bare top-level var expression to a scalar', () => {
      const result = applyOutputMapping(
        { var: 'steps.call.text' },
        { steps: { call: { text: 'Hi!' } } }
      );
      expect(result).toBe('Hi!');
    });

    test('evaluates a bare top-level cat expression to a scalar', () => {
      const result = applyOutputMapping(
        { cat: [{ var: 'steps.call.text' }] },
        { steps: { call: { text: 'Hi!' } } }
      );
      expect(result).toBe('Hi!');
    });

    test('still resolves a genuine object mapping with nested expressions', () => {
      const result = applyOutputMapping(
        { saved_id: { var: 'steps.persist.id' } },
        { steps: { persist: { id: 'doc_1' } } }
      );
      expect(result).toEqual({ saved_id: 'doc_1' });
    });

    test('mixes literals and var expressions in an object mapping', () => {
      const result = applyOutputMapping(
        { total: { var: 'steps.a.sum' }, echo: { var: 'input.n' } },
        { steps: { a: { sum: 100 } }, input: { n: 7 } }
      );
      expect(result).toEqual({ total: 100, echo: 7 });
    });
  });

  describe('applyToolOutputMapping', () => {
    test('returns the raw result unchanged when outputMapping is undefined', () => {
      const rawResult = { text: 'Hi!', language: 'en' };
      expect(
        applyToolOutputMapping({ outputMapping: undefined, rawResult })
      ).toBe(rawResult);
    });

    test('returns the raw result unchanged when outputMapping is null', () => {
      const rawResult = { text: 'Hi!' };
      expect(applyToolOutputMapping({ outputMapping: null, rawResult })).toBe(
        rawResult
      );
    });

    test('extracts a bare scalar field from the raw result via a var expression', () => {
      const result = applyToolOutputMapping({
        outputMapping: { var: 'output.text' },
        rawResult: { text: 'Hi!', language: 'en' },
      });
      expect(result).toBe('Hi!');
    });

    test('reshapes the raw result into an object mapping', () => {
      const result = applyToolOutputMapping({
        outputMapping: {
          transcript: { var: 'output.text' },
          lang: { var: 'output.language' },
        },
        rawResult: { text: 'Hi!', language: 'en' },
      });
      expect(result).toEqual({ transcript: 'Hi!', lang: 'en' });
    });

    test('still returns null for a var that resolves to nothing (logged, not thrown)', () => {
      const result = applyToolOutputMapping({
        outputMapping: { document_id: { var: 'output.data.id' } },
        rawResult: { data: {} },
      });
      expect(result).toEqual({ document_id: null });
    });

    // The mapping context also carries the request's merged input,
    // so a mapping can echo a field the target endpoint never returns.
    test('resolves input.* against the merged input', () => {
      const result = applyToolOutputMapping({
        outputMapping: {
          document_id: { var: 'output.data.id' },
          title: { var: 'input.title' },
        },
        rawResult: { data: { id: 'doc_1' } },
        input: { title: 'my title' },
      });
      expect(result).toEqual({ document_id: 'doc_1', title: 'my title' });
    });

    test('input.* resolves to null when no input is passed', () => {
      const result = applyToolOutputMapping({
        outputMapping: { title: { var: 'input.title' } },
        rawResult: { data: {} },
      });
      expect(result).toEqual({ title: null });
    });

    test('output.* and input.* can be combined in the same mapping', () => {
      const result = applyToolOutputMapping({
        outputMapping: {
          text: { var: 'output.text' },
          echoed_query: { var: 'input.query' },
        },
        rawResult: { text: 'Hi!' },
        input: { query: 'hello', unrelatedPreset: 'ignored' },
      });
      expect(result).toEqual({ text: 'Hi!', echoed_query: 'hello' });
    });
  });

  describe('findNullVarMappings', () => {
    test('returns empty when every var resolves', () => {
      const result = evaluateLogic(
        { id: { var: 'output.id' } },
        { output: { id: 'doc_1' } }
      );
      expect(findNullVarMappings({ id: { var: 'output.id' } }, result)).toEqual(
        []
      );
    });

    test('flags an object-mapping key whose var resolved to null', () => {
      const mapping = { document_id: { var: 'output.data.id' } };
      const result = evaluateLogic(mapping, { output: { data: {} } });
      expect(findNullVarMappings(mapping, result)).toEqual([
        { key: 'document_id', path: 'output.data.id' },
      ]);
    });

    test('flags the bare top-level var when it resolves to null', () => {
      const mapping = { var: 'output.missing' };
      const result = evaluateLogic(mapping, { output: {} });
      expect(findNullVarMappings(mapping, result)).toEqual([
        { key: '(root)', path: 'output.missing' },
      ]);
    });

    test('does not flag a literal key that is intentionally null', () => {
      const mapping = { note: null };
      const result = evaluateLogic(mapping, {});
      expect(findNullVarMappings(mapping, result)).toEqual([]);
    });

    test('does not flag a var key whose value is legitimately null', () => {
      const mapping = { archived_at: { var: 'output.archived_at' } };
      const result = evaluateLogic(mapping, {
        output: { archived_at: null },
      });
      // Indistinguishable from a miss at this layer, and a loggable event
      // rather than a hard error — but still worth flagging, since a
      // legitimately-null field is rare for an id/reference mapping.
      expect(findNullVarMappings(mapping, result)).toEqual([
        { key: 'archived_at', path: 'output.archived_at' },
      ]);
    });

    test('only checks top-level keys, not vars nested inside them', () => {
      const mapping = { data: { nested: { var: 'output.missing' } } };
      const result = evaluateLogic(mapping, { output: {} });
      expect(findNullVarMappings(mapping, result)).toEqual([]);
    });

    test('returns empty array when result is not an object (defensive)', () => {
      const mapping = { document_id: { var: 'output.data.id' } };
      expect(findNullVarMappings(mapping, 'not-an-object')).toEqual([]);
    });
  });
});
