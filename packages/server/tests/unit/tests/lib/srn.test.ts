import { matchGlob } from 'src/lib/globUnits';
import {
  buildPathAlias,
  buildSrn,
  decodePathSegment,
  encodePathSegment,
  isPathAliasPattern,
  matchSrnPattern,
  parseSrn,
  srnAncestors,
  srnLeafType,
  srnPatternCovers,
  srnPatternError,
  srnPatternRegex,
  srnPatternsOverlap,
} from 'src/lib/srn';
import {
  pathResourceSrns,
  priceBookSrn,
  projectGroupSrn,
  projectSrn,
  resourceSrn,
  srnChain,
  srnIdentityAndPath,
  srnLeaf,
  srnWithLeafId,
  topLevelSrn,
} from 'src/lib/srnNames';
import { srnPlacementError } from 'src/lib/srnRegistry';

import { SRN_PATTERN_CASES } from '../../fixtures/srnPatternCases';

// A `lib/` test per the keep-list rule: the SRN grammar and matcher are pure
// algorithms whose input space no route reaches at this resolution.

describe('buildSrn', () => {
  test('joins the containment chain root first', () => {
    expect(
      buildSrn({
        steps: [
          { type: 'project', id: 'prj_a' },
          { type: 'memory_store', id: 'mst_1' },
          { type: 'memory', id: 'mem_1' },
        ],
      })
    ).toBe('srn:project/prj_a/memory_store/mst_1/memory/mem_1');
  });

  test('a type alone ends a name', () => {
    expect(
      buildSrn({ steps: [{ type: 'project', id: 'prj_a' }, { type: 'agent' }] })
    ).toBe('srn:project/prj_a/agent');
  });

  test.each([
    [
      [{ type: 'project' }, { type: 'agent', id: 'agt_1' }],
      'only the last step',
    ],
    [[{ type: 'Project', id: 'prj_a' }], 'must match'],
    [[{ type: 'project', id: 'a/b' }], 'must match'],
    [[{ type: 'project', id: '..' }], 'is not an id'],
    [[{ type: 'project', id: 'prj_a' }, { type: 'path' }], 'reserved'],
    [[], 'at least one step'],
  ])('refuses %j', (steps, message) => {
    expect(() => {
      return buildSrn({ steps });
    }).toThrow(message);
  });

  test('a product qualifies its type', () => {
    expect(
      buildSrn({
        steps: [
          { type: 'project', id: 'p' },
          { type: 'devanity.report', id: 'r1' },
        ],
      })
    ).toBe('srn:project/p/devanity.report/r1');
  });

  test("a collection's parent id `*` names it across every parent", () => {
    const name = 'srn:project/p/workflow/*/task';
    expect(
      buildSrn({
        steps: [
          { type: 'project', id: 'p' },
          { type: 'workflow', id: '*' },
          { type: 'task' },
        ],
      })
    ).toBe(name);
    expect(parseSrn(name).ok).toBe(true);
  });

  test.each([
    'srn:project/p/workflow/*/task/t1',
    'srn:project/*/agent',
    'srn:project/p/workflow/*',
    'srn:project/p/workflow/w*/task',
  ])('refuses `*` as any other id: %s', (name) => {
    expect(parseSrn(name).ok).toBe(false);
  });
});

describe('parseSrn', () => {
  test('round-trips a name', () => {
    const name = 'srn:project/prj_a/workflow/wfl_1/task/tsk_1';
    const parsed = parseSrn(name);
    expect(parsed).toEqual({
      ok: true,
      value: {
        kind: 'name',
        steps: [
          { type: 'project', id: 'prj_a' },
          { type: 'workflow', id: 'wfl_1' },
          { type: 'task', id: 'tsk_1' },
        ],
      },
    });
    if (parsed.ok) {
      expect(
        buildSrn({
          steps: parsed.value.kind === 'name' ? parsed.value.steps : [],
        })
      ).toBe(name);
      expect(srnLeafType(parsed.value)).toBe('task');
    }
  });

  test('parses a path alias with decoded segments', () => {
    const parsed = parseSrn('srn:project/prj_a/path/docs/a%20b.md');
    expect(parsed).toEqual({
      ok: true,
      value: {
        kind: 'alias',
        projectId: 'prj_a',
        segments: ['docs', 'a b.md'],
      },
    });
    if (parsed.ok) expect(srnLeafType(parsed.value)).toBe('path');
  });

  test.each([
    'project/prj_a',
    'srn:',
    'srn:project/prj_a/path',
    'srn:project/prj_a/path/a%2ab',
    'srn:project/prj_a/path/a%2',
    'srn:project/prj_a/path/..',
    'srn:project/prj_a/path/a b',
    'srn:project/a*b',
    'srn:project//agent',
    'srn:project/a?b/path/x',
  ])('refuses %s', (value) => {
    expect(parseSrn(value).ok).toBe(false);
  });
});

describe('path segments', () => {
  test.each([
    ['a b', 'a%20b'],
    ['*?', '%2A%3F'],
    ['a/b', 'a%2Fb'],
    ['ç', '%C3%A7'],
    ['report-1.md', 'report-1.md'],
  ])('encodes %s as %s and back', (raw, encoded) => {
    expect(encodePathSegment(raw)).toBe(encoded);
    expect(decodePathSegment(encoded)).toBe(raw);
  });

  test.each(['', '.', '..'])('refuses to encode %j', (raw) => {
    expect(() => {
      return encodePathSegment(raw);
    }).toThrow('is not a path segment');
  });

  test.each(['a%2fb', 'a%2', '%', 'a%2E', '%2E%2E', '%FF'])(
    'refuses non-canonical %s',
    (encoded) => {
      expect(decodePathSegment(encoded)).toBeNull();
    }
  );

  test('builds an alias', () => {
    expect(
      buildPathAlias({ projectId: 'prj_a', segments: ['docs', 'a b'] })
    ).toBe('srn:project/prj_a/path/docs/a%20b');
    expect(() => {
      return buildPathAlias({ projectId: 'prj_a', segments: [] });
    }).toThrow();
    expect(() => {
      return buildPathAlias({ projectId: 'a/b', segments: ['x'] });
    }).toThrow();
  });
});

describe('srnAncestors', () => {
  test('lists every node, itself first', () => {
    expect(srnAncestors('srn:project/prj_a/agent/agt_1')).toEqual([
      'srn:project/prj_a/agent/agt_1',
      'srn:project/prj_a/agent',
      'srn:project/prj_a',
      'srn:project',
    ]);
  });
});

describe('the pattern table', () => {
  test.each(SRN_PATTERN_CASES)(
    '$pattern on $name is $matches',
    ({ pattern, name, matches }) => {
      expect(matchSrnPattern({ pattern, name })).toBe(matches);
      if (srnPatternError(pattern) === null) {
        expect(srnPatternCovers({ outer: pattern, inner: name })).toBe(matches);
      }
    }
  );

  test('every ancestor a pattern matches reaches the name', () => {
    for (const { pattern, name, matches } of SRN_PATTERN_CASES) {
      const viaAncestor = srnAncestors(name).some((ancestor) => {
        return (
          srnPatternError(pattern) === null &&
          srnPatternCovers({ outer: pattern, inner: ancestor })
        );
      });
      expect(viaAncestor).toBe(matches);
    }
  });

  test('a stored row filtered by the pattern regex answers every case alike', () => {
    for (const { pattern, name, matches } of SRN_PATTERN_CASES) {
      if (srnPatternError(pattern) !== null) continue;
      const regex = new RegExp(srnPatternRegex({ pattern }));
      expect({ pattern, name, matches: regex.test(name) }).toEqual({
        pattern,
        name,
        matches,
      });
    }
  });
});

describe('srnPatternRegex', () => {
  test.each([
    // A `%XX` unit is one character to `?` and never splits under `*`.
    ['srn:project/p/path/a?b', 'srn:project/p/path/a%20b', true],
    ['srn:project/p/path/*A41', 'srn:project/p/path/x%2A41', false],
    ['srn:project/p/path/x%2A*', 'srn:project/p/path/x%2A41', true],
    // Regex metacharacters in a pattern are literals.
    ['srn:project/p/path/a.b', 'srn:project/p/path/aXb', false],
    ['srn:project/p/path/a.b', 'srn:project/p/path/a.b', true],
    // `**` spans whole segments only, anywhere but the end.
    ['srn:**/secret/*', 'srn:project/p/secret/sec_1', true],
    ['srn:project/**/memory/*', 'srn:project/p/memory_store/m/memory/x', true],
    ['srn:project/**/memory/*', 'srn:project/p/memory_store/m', false],
    [
      'srn:project/p/memory_store/mst_a',
      'srn:project/p/memory_store/mst_ab',
      false,
    ],
  ])('%s on %s is %s', (pattern, name, matches) => {
    expect(matchSrnPattern({ pattern, name })).toBe(matches);
    expect(new RegExp(srnPatternRegex({ pattern })).test(name)).toBe(matches);
  });

  test('agrees with the matcher on every small pattern and name', () => {
    const patternSegments = ['a', 'ab', '*', 'a?', '*b', '**', '%2A', 'a*%2A'];
    const nameSegments = ['a', 'ab', 'b', '%2A', 'a%2A', 'a%2Ab'];
    const pairsOf = (items: string[]) => {
      return items.flatMap((x) => {
        return [
          [x],
          ...items.map((y) => {
            return [x, y];
          }),
        ];
      });
    };
    for (const p of pairsOf(patternSegments)) {
      const pattern = `srn:${p.join('/')}`;
      if (srnPatternError(pattern) !== null) continue;
      const regex = new RegExp(srnPatternRegex({ pattern }));
      for (const n of [...pairsOf(nameSegments), ['a', 'b', 'ab']]) {
        const name = `srn:${n.join('/')}`;
        expect([pattern, name, regex.test(name)]).toEqual([
          pattern,
          name,
          matchSrnPattern({ pattern, name }),
        ]);
      }
    }
  });

  test('`*` reaches every name and nothing else', () => {
    const regex = new RegExp(srnPatternRegex({ pattern: '*' }));
    expect(regex.test('srn:user/usr_1')).toBe(true);
    expect(regex.test('soat:p:secret:s')).toBe(false);
  });
});

describe('isPathAliasPattern', () => {
  test.each([
    ['srn:project/p/path/docs/*', true],
    ['srn:project/*/path/docs', true],
    ['srn:**/path/docs', true],
    ['srn:project/p/*/docs', false],
    ['srn:project/p/secret/*', false],
    ['srn:project/p', false],
    ['*', false],
  ])('%s is %s', (pattern, alias) => {
    expect(isPathAliasPattern({ pattern })).toBe(alias);
  });
});

describe('srnPatternError', () => {
  test.each([
    ['*', null],
    ['srn:project/*/agent/*', null],
    ['srn:**/agent', null],
    ['srn:project/**', 'never the last'],
    ['srn:project/a**', 'whole segment'],
    ['srn:project//x', 'never empty'],
    ['srn:project/../x', 'refused'],
    ['srn:project/a%2', 'two uppercase hex'],
    ['srn:project/a%2a', 'two uppercase hex'],
    ['agent/*', "starts with 'srn:'"],
    ['srn:project/prj_a/Agent', "type 'Agent'"],
    ['srn:**/Agent/*', "type 'Agent'"],
    ['srn:project/prj_a/path/Docs', null],
  ])('%s', (pattern, message) => {
    const error = srnPatternError(pattern);
    if (message === null) expect(error).toBeNull();
    else expect(error).toContain(message);
  });
});

describe('srnPatternCovers', () => {
  test.each([
    ['srn:project/prj_a', 'srn:project/prj_a/agent/*', true],
    ['srn:project/*/agent', 'srn:project/prj_a/agent/agt_?', true],
    ['srn:project/**/agent', 'srn:project/prj_a/agent', true],
    ['srn:project/prj_a/agent/*', 'srn:project/prj_a', false],
    ['srn:project/prj_a/agent/agt_?', 'srn:project/prj_a/agent/*', false],
    ['srn:project/*/agent', 'srn:**/agent', false],
    ['srn:project/prj_a', '*', false],
    ['*', 'srn:project/prj_a', true],
  ])('%s covers %s: %s', (outer, inner, covers) => {
    expect(srnPatternCovers({ outer, inner })).toBe(covers);
  });

  test('refuses a malformed pattern', () => {
    expect(() => {
      return srnPatternCovers({ outer: 'srn:a/**', inner: 'srn:a' });
    }).toThrow();
  });
});

describe('srnPatternsOverlap', () => {
  test.each([
    ['srn:project/prj_a', 'srn:project/*/agent/agt_1', true],
    ['srn:project/prj_a/agent/*', 'srn:project/prj_b', false],
    ['srn:project/*/tool', 'srn:project/prj_a/agent', false],
    ['srn:**/memory', 'srn:project/prj_a/memory_store/*/memory/mem_1', true],
    ['srn:project/prj_a/agent', 'srn:**/agent', true],
    ['srn:project/prj_?', 'srn:project/*b', true],
    ['srn:project/prj_a?', 'srn:project/prj_a', false],
    ['srn:**/memory/*', 'srn:project/prj_a/path/memory/*', false],
    ['srn:project/*/*/memory', 'srn:project/prj_a/path/memory', false],
    ['*', 'srn:project/prj_a', true],
    ['srn:project/prj_a', '*', true],
  ])('%s and %s: %s', (a, b, overlap) => {
    expect(srnPatternsOverlap({ a, b })).toBe(overlap);
  });
});

describe('matchGlob', () => {
  test.each([
    ['*', 'agents:GetAgent', true],
    ['agents:*', 'agents:GetAgent', true],
    ['agents:Get?gent', 'agents:GetAgent', true],
    ['agents:*', 'tools:CallTool', false],
    ['srn:*', 'srn:project/prj_a/agent/agt_1', true],
    ['a?', 'abc', false],
  ])('%s on %s is %s', (pattern, value, matches) => {
    expect(matchGlob({ pattern, value })).toBe(matches);
  });
});

describe('srnNames', () => {
  test('a top-level name, none for an id no name holds', () => {
    expect(topLevelSrn({ type: 'model' })).toBe('srn:model');
    expect(topLevelSrn({ type: 'user', id: 'user_1' })).toBe('srn:user/user_1');
    expect(topLevelSrn({ type: 'user', id: 'a/b' })).toBeNull();
  });

  test('a collection narrowed to one item, nothing else', () => {
    expect(srnWithLeafId({ name: 'srn:project/p/secret', id: 'sec_1' })).toBe(
      'srn:project/p/secret/sec_1'
    );
    expect(
      srnWithLeafId({ name: 'srn:project/p/secret/sec_1', id: 'sec_2' })
    ).toBeNull();
    expect(
      srnWithLeafId({ name: 'srn:project/p/secret', id: '..' })
    ).toBeNull();
    expect(srnWithLeafId({ name: 'srn:project/p/path/a', id: 'x' })).toBeNull();
  });

  test('of a resource names, its identity and its path alias', () => {
    expect(
      srnIdentityAndPath([
        undefined,
        'srn:project/p/path/a.txt',
        'srn:project/p/file/fil_1',
        'not-a-name',
      ])
    ).toEqual({
      name: 'srn:project/p/file/fil_1',
      path: 'srn:project/p/path/a.txt',
    });
    expect(srnIdentityAndPath([null])).toEqual({ name: null, path: null });
  });

  test('a project, its collection and an item', () => {
    expect(projectSrn({ projectId: 'proj_1' })).toBe('srn:project/proj_1');
    expect(projectSrn({ projectId: 'proj_1', type: 'agent' })).toBe(
      'srn:project/proj_1/agent'
    );
    expect(
      projectSrn({ projectId: 'proj_1', type: 'agent', id: 'agt_1' })
    ).toBe('srn:project/proj_1/agent/agt_1');
  });

  test('a project group name', () => {
    expect(
      projectGroupSrn({
        projectGroupId: 'pgrp_1',
        type: 'api_key',
        id: 'key_1',
      })
    ).toBe('srn:project_group/pgrp_1/api_key/key_1');
  });

  test('a path resource is named by its id, then its alias', () => {
    expect(
      pathResourceSrns({
        projectId: 'proj_1',
        type: 'file',
        id: 'file_1',
        path: '/reports/q 1.txt',
      })
    ).toEqual([
      'srn:project/proj_1/file/file_1',
      'srn:project/proj_1/path/reports/q%201.txt',
    ]);
    expect(
      pathResourceSrns({
        projectId: 'proj_1',
        type: 'file',
        id: 'file_1',
        path: '/',
      })
    ).toEqual(['srn:project/proj_1/file/file_1']);
  });

  test('a price book: the global one, or a project own', () => {
    expect(priceBookSrn({})).toBe('srn:price_book/default');
    expect(priceBookSrn({ projectId: 'proj_1' })).toBe(
      'srn:project/proj_1/price_book/default'
    );
  });

  test('a project price is named in the project book, never flat', () => {
    expect(
      projectSrn({ projectId: 'proj_1', type: 'price', id: 'prc_1' })
    ).toBe('srn:project/proj_1/price_book/default/price/prc_1');
  });

  test('every price and price book name holds its placement', () => {
    for (const name of [
      priceBookSrn({}),
      priceBookSrn({ projectId: 'proj_1' }),
      'srn:price_book/default/price/prc_1',
      'srn:project/proj_1/ai_provider/aip_1/price/prc_1',
      projectSrn({ projectId: 'proj_1', type: 'price', id: 'prc_1' }),
    ]) {
      const parsed = parseSrn(name);
      expect(parsed.ok && srnPlacementError(parsed.value)).toBeNull();
    }
  });

  test('refuses an id the grammar refuses', () => {
    expect(() => {
      return projectSrn({ projectId: 'proj_1', type: 'agent', id: '*' });
    }).toThrow();
  });

  test('reads a chain and its leaf; an alias or a pattern has none', () => {
    expect(srnChain('srn:project/proj_1/agent/agt_1')).toEqual([
      { type: 'project', id: 'proj_1' },
      { type: 'agent', id: 'agt_1' },
    ]);
    expect(srnLeaf('srn:project/proj_1/agent')).toEqual({ type: 'agent' });
    expect(srnChain('srn:project/proj_1/path/a')).toBeNull();
    expect(srnChain('srn:project/*/agent')).toBeNull();
    expect(srnChain(undefined)).toBeNull();
  });

  test('a resource name: flat, nested, a singleton, a binding, top level', () => {
    const project = { type: 'project', id: 'p' } as const;
    expect(resourceSrn({ type: 'agent', id: 'a1', root: project })).toBe(
      'srn:project/p/agent/a1'
    );
    expect(
      resourceSrn({
        type: 'eval_run',
        id: 'r1',
        root: project,
        parent: { type: 'eval', id: 'e1' },
      })
    ).toBe('srn:project/p/eval/e1/eval_run/r1');
    expect(resourceSrn({ type: 'usage', root: project })).toBe(
      'srn:project/p/usage'
    );
    expect(
      resourceSrn({
        type: 'api_key',
        id: 'k1',
        root: { type: 'project_group', id: 'g' },
      })
    ).toBe('srn:project_group/g/api_key/k1');
    expect(resourceSrn({ type: 'policy', id: 'pol_1', root: null })).toBe(
      'srn:policy/pol_1'
    );
    expect(resourceSrn({ type: 'price', id: 'prc_1', root: null })).toBe(
      'srn:price_book/default/price/prc_1'
    );
    expect(resourceSrn({ type: 'price', id: 'prc_1', root: project })).toBe(
      'srn:project/p/price_book/default/price/prc_1'
    );
  });

  test('a resource name the registry does not place throws', () => {
    const project = { type: 'project', id: 'p' } as const;
    for (const args of [
      { type: 'eval_run', id: 'r1', root: project },
      { type: 'agent', id: 'a1', root: null },
      { type: 'unknown_type', id: 'x', root: project },
      { type: 'usage', id: 'u1', root: project },
    ]) {
      expect(() => {
        return resourceSrn(args);
      }).toThrow();
    }
  });
});
