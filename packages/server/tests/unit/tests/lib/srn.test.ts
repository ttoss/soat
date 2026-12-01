import {
  buildPathAlias,
  buildSrn,
  decodePathSegment,
  encodePathSegment,
  matchGlob,
  matchSrnPattern,
  parseSrn,
  srnAncestors,
  srnLeafType,
  srnPatternCovers,
  srnPatternError,
  srnPatternsOverlap,
} from 'src/lib/srn';
import {
  pathResourceSrns,
  projectGroupSrn,
  projectSrn,
  srnChain,
  srnLeaf,
} from 'src/lib/srnNames';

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
});
