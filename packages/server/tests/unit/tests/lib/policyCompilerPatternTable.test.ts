import { hasPolicyConstraints } from '@ttoss/iam-postgresdb';
import { Op } from '@ttoss/postgresdb';
import type { PolicyDocument } from 'src/lib/iam';
import {
  compilePolicy as compileOwnedPolicy,
  registerResourceFieldMap,
} from 'src/lib/policyCompiler';
import {
  buildPathAlias,
  matchSrnPattern,
  parseSrn,
  srnPatternError,
} from 'src/lib/srn';

import { SRN_PATTERN_CASES } from '../../fixtures/srnPatternCases';

// A `lib/` test per the keep-list rule: a compiled list must answer every
// pattern and path the way evaluation does, an input space no route reaches.

/** Each document owned by the top level, in a project in no group. */
const compilePolicy = (
  args: Omit<Parameters<typeof compileOwnedPolicy>[0], 'policies' | 'links'> & {
    policies: PolicyDocument[][];
  }
) => {
  return compileOwnedPolicy({
    ...args,
    links: [],
    policies: args.policies.map((set) => {
      return set.map((document) => {
        return { owner: 'top' as const, document };
      });
    }),
  });
};

describe('compilePolicy agrees with evaluation on the shared pattern table', () => {
  type Row = { publicId: string; path: string | null };

  const likeMatches = (pattern: string, value: string): boolean => {
    const source = pattern
      .split(/(\\[%_]|%|_)/)
      .map((part) => {
        if (part === '%') return '.*';
        if (part === '_') return '.';
        const literal = part.startsWith('\\') ? part.slice(1) : part;
        return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      })
      .join('');
    return new RegExp(`^${source}$`, 's').test(value);
  };

  const columnMatches = (value: string | null, test: unknown): boolean => {
    if (typeof test === 'string') return value === test;
    const operators = test as Record<symbol, string>;
    if (value === null) return false;
    if (operators[Op.like] !== undefined) {
      return likeMatches(operators[Op.like], value);
    }
    return new RegExp(operators[Op.regexp], 'u').test(value);
  };

  /** Reads the subset of a WHERE clause the compiler emits for ids and paths. */
  const rowMatches = (
    where: Record<string | symbol, unknown>,
    row: Row
  ): boolean => {
    return Reflect.ownKeys(where).every((key) => {
      const value = where[key];
      if (key === Op.and) {
        return (value as Record<string, unknown>[]).every((part) => {
          return rowMatches(part, row);
        });
      }
      if (key === Op.or) {
        return (value as Record<string, unknown>[]).some((part) => {
          return rowMatches(part, row);
        });
      }
      if (key === Op.not) {
        return !rowMatches(value as Record<string, unknown>, row);
      }
      return columnMatches(row[key as keyof Row], value);
    });
  };

  registerResourceFieldMap({
    resourceType: 'table_file',
    publicIdColumn: { column: 'publicId' },
    pathColumn: { column: 'path' },
  });

  /** The listed row a name is, its type registered; `null` for no listed row. */
  const rowOf = (name: string) => {
    const parsed = parseSrn(name);
    if (!parsed.ok) return null;
    if (parsed.value.kind === 'alias') {
      return {
        projectPublicId: parsed.value.rootId,
        resourceType: 'table_file',
        parentId: undefined,
        row: { publicId: 'fil_1', path: `/${parsed.value.segments.join('/')}` },
      };
    }
    const [root, ...rest] = parsed.value.steps;
    const leaf = rest[rest.length - 1];
    if (rest.length === 0 || rest.length > 2 || !leaf.id || !root.id) {
      return null;
    }
    const parent = rest.length === 2 ? rest[0] : undefined;
    registerResourceFieldMap({
      resourceType: leaf.type,
      parentType: parent?.type,
      publicIdColumn: { column: 'publicId' },
    });
    return {
      projectPublicId: root.id,
      resourceType: leaf.type,
      parentId: parent?.id,
      row: { publicId: leaf.id, path: null },
    };
  };

  test.each(SRN_PATTERN_CASES)(
    '$pattern on $name',
    ({ pattern, name, matches }) => {
      const listed = rowOf(name);
      if (!listed) return;
      for (const effect of ['Allow', 'Deny'] as const) {
        const statement: PolicyDocument['statement'] =
          effect === 'Allow'
            ? [{ effect, action: ['test:Do'], resource: [pattern] }]
            : [
                { effect: 'Allow', action: ['test:Do'] },
                { effect, action: ['test:Do'], resource: [pattern] },
              ];
        const compiled = compilePolicy({
          policies: [[{ statement }]],
          action: 'test:Do',
          resourceType: listed.resourceType,
          projectPublicId: listed.projectPublicId,
          parent: listed.parentId
            ? { id: listed.parentId, tags: null }
            : undefined,
        });
        const shown =
          compiled.hasAccess && rowMatches(compiled.where, listed.row);
        expect(shown).toBe(effect === 'Allow' ? matches : !matches);
      }
    }
  );

  /** Whether a list under `pattern` shows the file at `path`, for each effect. */
  const listShows = (pattern: string, path: string) => {
    return (['Allow', 'Deny'] as const).map((effect) => {
      const statement: PolicyDocument['statement'] =
        effect === 'Allow'
          ? [{ effect, action: ['test:Do'], resource: [pattern] }]
          : [
              { effect: 'Allow', action: ['test:Do'] },
              { effect, action: ['test:Do'], resource: [pattern] },
            ];
      const compiled = compilePolicy({
        policies: [[{ statement }]],
        action: 'test:Do',
        resourceType: 'table_file',
        projectPublicId: 'prj_a',
      });
      return (
        compiled.hasAccess &&
        rowMatches(compiled.where, { publicId: 'fil_1', path })
      );
    });
  };

  const IDENTITY = 'srn:project/prj_a/table_file/fil_1';

  test('a path pattern with `**` compiles to the paths evaluation reaches', () => {
    const heads = ['srn:project/prj_a/path', 'srn:project/prj_a/**', 'srn:**'];
    const tails = ['r', '*', '**', '*.pdf', 'q?.pdf', '%3F', 'a%2Fb'];
    const paths = [
      ['r'],
      ['r', 'q1.pdf'],
      ['r', 'x', 'q1.pdf'],
      ['path', 'r'],
      ['?'],
      ['a', 'b'],
      ['x', 'r', 'y'],
    ];
    for (const head of heads) {
      for (const a of tails) {
        for (const b of [undefined, ...tails]) {
          const pattern = [head, a, ...(b ? [b] : [])].join('/');
          if (pattern.endsWith('/**')) continue;
          for (const segments of paths) {
            const name = buildPathAlias({ projectId: 'prj_a', segments });
            // A malformed Deny hides every row.
            const malformed = srnPatternError(pattern) !== null;
            // A row is checked on its identity name and its alias.
            const matches =
              matchSrnPattern({ pattern, name }) ||
              matchSrnPattern({ pattern, name: IDENTITY });
            expect([
              pattern,
              name,
              listShows(pattern, `/${segments.join('/')}`),
            ]).toEqual([pattern, name, [matches, !matches && !malformed]]);
          }
        }
      }
    }
  });

  test('a path pattern compiles to the paths evaluation reaches, one character per `?`', () => {
    const segments = [
      'caf?',
      'caf??',
      'caf%C3?',
      'caf*%A9',
      'caf%C3%A9',
      '?',
      '??',
      '*?',
      '%F0%9F%98%80*',
      'a%41',
      'a+b',
      'a%2Bb',
      'a%2Fb',
      'a%C0%80',
      '%25',
    ];
    const paths = [
      'café',
      'cafe',
      'caf',
      'é',
      'éé',
      '😀',
      '😀\t',
      '\t',
      'aA',
      'a+b',
      'a/b',
      '%',
    ];
    for (const segment of segments) {
      const pattern = `srn:project/prj_a/path/${segment}`;
      for (const path of paths) {
        const name = buildPathAlias({
          projectId: 'prj_a',
          segments: path.split('/'),
        });
        const matches = matchSrnPattern({ pattern, name });
        expect([pattern, path, listShows(pattern, `/${path}`)]).toEqual([
          pattern,
          path,
          [matches, !matches],
        ]);
      }
    }
  });
});

describe('iam:ResourceType on a path pattern lists one type', () => {
  registerResourceFieldMap({
    resourceType: 'document',
    publicIdColumn: { column: 'publicId', alias: 'document' },
    pathColumn: { column: 'path', alias: 'file' },
  });
  registerResourceFieldMap({
    resourceType: 'file',
    publicIdColumn: { column: 'publicId' },
    pathColumn: { column: 'path' },
  });

  const compileFor = (resourceType: string) => {
    return compilePolicy({
      policies: [
        [
          {
            statement: [
              {
                effect: 'Allow',
                action: ['test:Do'],
                resource: ['srn:project/prj_1/path/reports/**/*.pdf'],
                condition: {
                  StringEquals: { 'iam:ResourceType': 'document' },
                },
              },
            ],
          },
        ],
      ],
      action: 'test:Do',
      resourceType,
      projectPublicId: 'prj_1',
    });
  };

  test('documents under the path', () => {
    expect(compileFor('document')).toEqual({
      hasAccess: true,
      where: {
        [Op.and]: [
          {
            [Op.and]: [
              { '$file.path$': { [Op.ne]: null } },
              {
                '$file.path$': {
                  [Op.regexp]: '^/reports(?:/[^/]+)*/[^/]*\\.pdf(/|$)',
                },
              },
            ],
          },
        ],
      },
    });
  });

  test('no file, and the listing fence admits no row', () => {
    const compiled = compileFor('file');
    expect(compiled.hasAccess).toBe(false);
    expect(hasPolicyConstraints(compiled.where)).toBe(true);
  });
});
