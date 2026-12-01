import { Op } from '@ttoss/postgresdb';
import type { PolicyDocument } from 'src/lib/iam';
import { globToLike } from 'src/lib/policyColumns';
import {
  compilePolicy as compileOwnedPolicy,
  registerResourceFieldMap,
} from 'src/lib/policyCompiler';
import { parseSrn } from 'src/lib/srn';

import { SRN_PATTERN_CASES } from '../../fixtures/srnPatternCases';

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
        return { owner: { kind: 'top' as const }, document };
      });
    }),
  });
};

// Register test resource type (persists in module-level Map across all tests)
registerResourceFieldMap({
  resourceType: 'test_resource',
  publicIdColumn: { column: 'publicId' },
  pathColumn: { column: 'path' },
  tagsColumn: { column: 'tags' },
});

// A resource type whose columns live on an associated (joined) model, so
// colRef renders `$file.<column>$` references — exercises the alias branches.
registerResourceFieldMap({
  resourceType: 'aliased_resource',
  publicIdColumn: { column: 'publicId', alias: 'file' },
  pathColumn: { column: 'path', alias: 'file' },
  tagsColumn: { column: 'tags', alias: 'file' },
});

describe('globToLike', () => {
  test('replaces * with %', () => {
    expect(globToLike('foo*bar')).toBe('foo%bar');
  });

  test('replaces ? with _', () => {
    expect(globToLike('foo?bar')).toBe('foo_bar');
  });

  test('escapes literal %', () => {
    expect(globToLike('foo%bar')).toBe('foo\\%bar');
  });

  test('escapes literal _', () => {
    expect(globToLike('foo_bar')).toBe('foo\\_bar');
  });

  test('handles combined glob patterns', () => {
    expect(globToLike('/docs/*.txt')).toBe('/docs/%.txt');
  });

  test('handles multiple wildcards', () => {
    expect(globToLike('*/*')).toBe('%/%');
  });

  test('returns unchanged string when no special chars', () => {
    expect(globToLike('hello')).toBe('hello');
  });
});

describe('compilePolicy', () => {
  test('throws when resourceType is not registered', () => {
    expect(() => {
      return compilePolicy({
        policies: [[]],
        action: 'test:Do',
        resourceType: 'notRegistered',
        projectPublicId: 'prj_1',
      });
    }).toThrow(
      "No ResourceFieldMap registered for resourceType 'notRegistered'"
    );
  });

  test('returns hasAccess false when no policies provided', () => {
    const result = compilePolicy({
      policies: [[]],
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
    expect(result.hasAccess).toBe(false);
    expect(result.where).toEqual({});
  });

  test('returns hasAccess false when action does not match', () => {
    const result = compilePolicy({
      policies: [
        [
          {
            statement: [
              { effect: 'Allow', action: ['test:Other'], resource: ['*'] },
            ],
          },
        ],
      ],
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
    expect(result.hasAccess).toBe(false);
  });

  test('Allow all (resource=*) returns hasAccess true with empty where', () => {
    const result = compilePolicy({
      policies: [
        [
          {
            statement: [
              { effect: 'Allow', action: ['test:Do'], resource: ['*'] },
            ],
          },
        ],
      ],
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
    expect(result.hasAccess).toBe(true);
    expect(result.where).toEqual({});
  });

  test('Deny all immediately returns hasAccess false', () => {
    const result = compilePolicy({
      policies: [
        [
          {
            statement: [
              { effect: 'Allow', action: ['test:Do'], resource: ['*'] },
            ],
          },

          {
            statement: [
              { effect: 'Deny', action: ['test:Do'], resource: ['*'] },
            ],
          },
        ],
      ],
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
    expect(result.hasAccess).toBe(false);
  });

  test('Allow specific resource ID builds where clause', () => {
    const result = compilePolicy({
      policies: [
        [
          {
            statement: [
              {
                effect: 'Allow',
                action: ['test:Do'],
                resource: ['srn:project/prj_1/test_resource/res_abc123'],
              },
            ],
          },
        ],
      ],
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
    expect(result.hasAccess).toBe(true);
    expect(result.where).toEqual({
      [Op.and]: [{ [Op.or]: [{ [Op.and]: [{ publicId: 'res_abc123' }] }] }],
    });
  });

  test('Allow glob resource builds LIKE where clause', () => {
    const result = compilePolicy({
      policies: [
        [
          {
            statement: [
              {
                effect: 'Allow',
                action: ['test:Do'],
                resource: ['srn:project/prj_1/test_resource/res_*'],
              },
            ],
          },
        ],
      ],
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
    expect(result.hasAccess).toBe(true);
    expect(result.where).toEqual({
      [Op.and]: [
        {
          [Op.or]: [{ [Op.and]: [{ publicId: { [Op.like]: 'res\\_%' } }] }],
        },
      ],
    });
  });

  test('Allow with StringEquals tag condition builds where clause', () => {
    const result = compilePolicy({
      policies: [
        [
          {
            statement: [
              {
                effect: 'Allow',
                action: ['test:Do'],
                resource: ['*'],
                condition: {
                  StringEquals: { 'iam:ResourceTag/env': 'production' },
                },
              },
            ],
          },
        ],
      ],
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
    expect(result.hasAccess).toBe(true);
    expect(result.where).toEqual({
      [Op.and]: [
        {
          [Op.or]: [
            {
              [Op.and]: [{ tags: { [Op.contains]: { env: 'production' } } }],
            },
          ],
        },
      ],
    });
  });

  test('Allow with StringNotEquals tag condition builds where clause', () => {
    const result = compilePolicy({
      policies: [
        [
          {
            statement: [
              {
                effect: 'Allow',
                action: ['test:Do'],
                resource: ['*'],
                condition: {
                  StringNotEquals: { 'iam:ResourceTag/env': 'dev' },
                },
              },
            ],
          },
        ],
      ],
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
    expect(result.hasAccess).toBe(true);
  });

  test('Allow with StringLike tag condition builds where clause', () => {
    const result = compilePolicy({
      policies: [
        [
          {
            statement: [
              {
                effect: 'Allow',
                action: ['test:Do'],
                resource: ['*'],
                condition: {
                  StringLike: { 'iam:ResourceTag/env': 'prod*' },
                },
              },
            ],
          },
        ],
      ],
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
    expect(result.hasAccess).toBe(true);
  });

  test('Allow path-based resource builds path where clause', () => {
    const result = compilePolicy({
      policies: [
        [
          {
            statement: [
              {
                effect: 'Allow',
                action: ['test:Do'],
                resource: ['srn:project/prj_1/path/docs/readme.txt'],
              },
            ],
          },
        ],
      ],
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
    expect(result.hasAccess).toBe(true);
    expect(result.where).toEqual({
      [Op.and]: [
        {
          [Op.or]: [
            {
              [Op.and]: [{ path: { [Op.regexp]: '^/docs/readme\\.txt(/|$)' } }],
            },
          ],
        },
      ],
    });
  });

  test('Deny specific resource adds NOT condition', () => {
    const result = compilePolicy({
      policies: [
        [
          {
            statement: [
              { effect: 'Allow', action: ['test:Do'], resource: ['*'] },
              {
                effect: 'Deny',
                action: ['test:Do'],
                resource: ['srn:project/prj_1/test_resource/res_secret'],
              },
            ],
          },
        ],
      ],
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
    expect(result.hasAccess).toBe(true);
    expect(result.where).toEqual({
      [Op.and]: [
        {
          [Op.not]: {
            [Op.or]: [{ [Op.and]: [{ publicId: 'res_secret' }] }],
          },
        },
      ],
    });
  });

  test('wildcard action (*) matches any action', () => {
    const result = compilePolicy({
      policies: [
        [{ statement: [{ effect: 'Allow', action: ['*'], resource: ['*'] }] }],
      ],
      action: 'test:AnyAction',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
    expect(result.hasAccess).toBe(true);
  });

  test('Allow with multiple resources OR-combines them', () => {
    const result = compilePolicy({
      policies: [
        [
          {
            statement: [
              {
                effect: 'Allow',
                action: ['test:Do'],
                resource: [
                  'srn:project/prj_1/test_resource/res_abc',
                  'srn:project/prj_1/test_resource/res_xyz',
                ],
              },
            ],
          },
        ],
      ],
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
    expect(result.hasAccess).toBe(true);
    expect(result.where).toEqual({
      [Op.and]: [
        {
          [Op.or]: [
            {
              [Op.and]: [
                {
                  [Op.or]: [{ publicId: 'res_abc' }, { publicId: 'res_xyz' }],
                },
              ],
            },
          ],
        },
      ],
    });
  });

  test('a glob path segment stays within the segment', () => {
    const result = compilePolicy({
      policies: [
        [
          {
            statement: [
              {
                effect: 'Allow',
                action: ['test:Do'],
                resource: ['srn:project/prj_1/path/docs/*'],
              },
            ],
          },
        ],
      ],
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
    expect(result.hasAccess).toBe(true);
    expect(result.where).toEqual({
      [Op.and]: [
        {
          [Op.or]: [
            { [Op.and]: [{ path: { [Op.regexp]: '^/docs/[^/]*(/|$)' } }] },
          ],
        },
      ],
    });
  });

  test('aliased resource column renders $alias.field$ reference', () => {
    const result = compilePolicy({
      policies: [
        [
          {
            statement: [
              {
                effect: 'Allow',
                action: ['test:Do'],
                resource: ['srn:project/prj_1/aliased_resource/res_abc'],
              },
            ],
          },
        ],
      ],
      action: 'test:Do',
      resourceType: 'aliased_resource',
      projectPublicId: 'prj_1',
    });
    expect(result.hasAccess).toBe(true);
    expect(result.where).toEqual({
      [Op.and]: [
        { [Op.or]: [{ [Op.and]: [{ '$file.public_id$': 'res_abc' }] }] },
      ],
    });
  });

  test('aliased tags column compiles a StringLike condition', () => {
    const result = compilePolicy({
      policies: [
        [
          {
            statement: [
              {
                effect: 'Allow',
                action: ['test:Do'],
                resource: ['*'],
                condition: { StringLike: { 'iam:ResourceTag/env': 'prod*' } },
              },
            ],
          },
        ],
      ],
      action: 'test:Do',
      resourceType: 'aliased_resource',
      projectPublicId: 'prj_1',
    });
    expect(result.hasAccess).toBe(true);
  });

  test('StringLike with an unsafe tag key is skipped', () => {
    const result = compilePolicy({
      policies: [
        [
          {
            statement: [
              {
                effect: 'Allow',
                action: ['test:Do'],
                resource: ['*'],
                // The key after the prefix contains a space → rejected as unsafe.
                condition: { StringLike: { 'iam:ResourceTag/bad key': 'x*' } },
              },
            ],
          },
        ],
      ],
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
    // No tag fragment was produced, so the '*' resource makes it an allow-all.
    expect(result.hasAccess).toBe(true);
    expect(result.where).toEqual({});
  });

  test('unrecognized condition operator produces no fragments', () => {
    const result = compilePolicy({
      policies: [
        [
          {
            statement: [
              {
                effect: 'Allow',
                action: ['test:Do'],
                resource: ['*'],
                condition: { NumericEquals: { 'iam:ResourceTag/count': '1' } },
              },
            ],
          },
        ],
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ] as any,
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
    expect(result.hasAccess).toBe(true);
    expect(result.where).toEqual({});
  });

  test('falsy condition block is skipped', () => {
    const result = compilePolicy({
      policies: [
        [
          {
            statement: [
              {
                effect: 'Allow',
                action: ['test:Do'],
                resource: ['*'],
                condition: { StringEquals: null },
              },
            ],
          },
        ],
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ] as any,
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
    expect(result.hasAccess).toBe(true);
    expect(result.where).toEqual({});
  });

  test('condition key that is not a ResourceTag key is skipped', () => {
    const result = compilePolicy({
      policies: [
        [
          {
            statement: [
              {
                effect: 'Allow',
                action: ['test:Do'],
                resource: ['*'],
                condition: { StringEquals: { 'soat:CurrentTime': 'noon' } },
              },
            ],
          },
        ],
      ],
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
    expect(result.hasAccess).toBe(true);
    expect(result.where).toEqual({});
  });

  test('a collection pattern reaches every row of its type', () => {
    const result = compilePolicy({
      policies: [
        [
          {
            statement: [
              {
                effect: 'Allow',
                action: ['test:Do'],
                resource: ['srn:project/prj_1/test_resource'],
              },
            ],
          },
        ],
      ],
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
    expect(result.hasAccess).toBe(true);
    expect(result.where).toEqual({});
  });

  test('an Allow with an empty resource array reaches no row', () => {
    const result = compilePolicy({
      policies: [
        [
          {
            statement: [
              {
                effect: 'Allow',
                action: ['test:Do'],
                resource: [],
                condition: { StringEquals: { 'iam:ResourceTag/env': 'prod' } },
              },
            ],
          },
        ],
      ],
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
    expect(result.hasAccess).toBe(false);
  });

  test('a Deny with an empty resource array narrows nothing', () => {
    const result = compilePolicy({
      policies: [
        [
          {
            statement: [
              { effect: 'Allow', action: ['test:Do'], resource: ['*'] },
              { effect: 'Deny', action: ['test:Do'], resource: [] },
            ],
          },
        ],
      ],
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
    expect(result).toEqual({ hasAccess: true, where: {} });
  });
});

describe('compilePolicy unbound variable', () => {
  const statement = (effect: 'Allow' | 'Deny') => {
    return {
      effect,
      action: ['test:Do'],
      resource: ['*'],
      condition: {
        StringNotEquals: { 'iam:ResourceTag/owner': '${iam:ActorId}' },
      },
    };
  };

  test('an Allow naming one grants nothing', () => {
    const result = compilePolicy({
      policies: [[{ statement: [statement('Allow')] }]],
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
    expect(result.hasAccess).toBe(false);
  });

  test('a Deny naming one does not narrow', () => {
    const result = compilePolicy({
      policies: [
        [
          {
            statement: [
              { effect: 'Allow', action: ['test:Do'], resource: ['*'] },
              statement('Deny'),
            ],
          },
        ],
      ],
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
    expect(result).toEqual({ hasAccess: true, where: {} });
  });
});

describe('compilePolicy project segment', () => {
  const compile = (statement: PolicyDocument['statement']) => {
    return compilePolicy({
      policies: [[{ statement }]],
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
  };

  test('an Allow naming another project grants nothing', () => {
    const result = compile([
      {
        effect: 'Allow',
        action: ['test:Do'],
        resource: ['srn:project/prj_2/test_resource/*'],
      },
    ]);
    expect(result.hasAccess).toBe(false);
  });

  test('a Deny naming another project does not narrow', () => {
    const result = compile([
      { effect: 'Allow', action: ['test:Do'], resource: ['*'] },
      {
        effect: 'Deny',
        action: ['test:Do'],
        resource: ['srn:project/prj_2/test_resource/*'],
      },
    ]);
    expect(result).toEqual({ where: {}, hasAccess: true });
  });

  test('keeps only the resources whose project matches', () => {
    const result = compile([
      {
        effect: 'Allow',
        action: ['test:Do'],
        resource: [
          'srn:project/prj_1/test_resource/res_a',
          'srn:project/prj_2/test_resource/res_b',
        ],
      },
    ]);
    expect(result.where).toEqual({
      [Op.and]: [{ [Op.or]: [{ [Op.and]: [{ publicId: 'res_a' }] }] }],
    });
  });

  test('a project glob matches', () => {
    const result = compile([
      {
        effect: 'Allow',
        action: ['test:Do'],
        resource: ['srn:project/prj_*/test_resource/res_a'],
      },
    ]);
    expect(result.where).toEqual({
      [Op.and]: [{ [Op.or]: [{ [Op.and]: [{ publicId: 'res_a' }] }] }],
    });
  });
});

describe('compilePolicy type segment', () => {
  const compile = (statement: PolicyDocument['statement']) => {
    return compilePolicy({
      policies: [[{ statement }]],
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
  };

  test('an Allow naming another type grants nothing', () => {
    const result = compile([
      {
        effect: 'Allow',
        action: ['test:Do'],
        resource: ['srn:project/prj_1/other_resource/*'],
      },
    ]);
    expect(result.hasAccess).toBe(false);
  });

  test('a Deny naming another type does not narrow', () => {
    const result = compile([
      { effect: 'Allow', action: ['test:Do'], resource: ['*'] },
      {
        effect: 'Deny',
        action: ['test:Do'],
        resource: ['srn:project/prj_1/other_resource/*'],
      },
    ]);
    expect(result).toEqual({ where: {}, hasAccess: true });
  });

  test('keeps only the resources whose type matches', () => {
    const result = compile([
      {
        effect: 'Allow',
        action: ['test:Do'],
        resource: [
          'srn:project/prj_1/test_resource/res_a',
          'srn:project/prj_1/other_resource/res_b',
        ],
      },
    ]);
    expect(result.where).toEqual({
      [Op.and]: [{ [Op.or]: [{ [Op.and]: [{ publicId: 'res_a' }] }] }],
    });
  });

  test('a type glob matches', () => {
    const result = compile([
      {
        effect: 'Allow',
        action: ['test:Do'],
        resource: ['srn:project/prj_1/test*/res_a'],
      },
    ]);
    expect(result.where).toEqual({
      [Op.and]: [{ [Op.or]: [{ [Op.and]: [{ publicId: 'res_a' }] }] }],
    });
  });
});

describe('compilePolicy policy sets', () => {
  const allowAll: PolicyDocument = {
    statement: [{ effect: 'Allow', action: ['test:Do'], resource: ['*'] }],
  };
  const compile = (policies: PolicyDocument[][]) => {
    return compilePolicy({
      policies,
      action: 'test:Do',
      resourceType: 'test_resource',
      projectPublicId: 'prj_1',
    });
  };

  test('no set grants nothing', () => {
    expect(compile([]).hasAccess).toBe(false);
  });

  test('a set granting nothing denies the whole', () => {
    expect(compile([[allowAll], []]).hasAccess).toBe(false);
  });

  test('a Deny in any set narrows the result', () => {
    const result = compile([
      [
        {
          statement: [
            ...allowAll.statement,
            {
              effect: 'Deny',
              action: ['test:Do'],
              resource: ['srn:project/prj_1/test_resource/res_a'],
            },
          ],
        },
      ],
      [allowAll],
    ]);
    expect(result).toEqual({
      hasAccess: true,
      where: {
        [Op.and]: [
          { [Op.not]: { [Op.or]: [{ [Op.and]: [{ publicId: 'res_a' }] }] } },
        ],
      },
    });
  });

  test('restricting sets are ANDed', () => {
    const allowOne = (id: string): PolicyDocument => {
      return {
        statement: [
          {
            effect: 'Allow',
            action: ['test:Do'],
            resource: [`srn:project/prj_1/test_resource/${id}`],
          },
        ],
      };
    };
    const only = (id: string) => {
      return { [Op.and]: [{ [Op.or]: [{ [Op.and]: [{ publicId: id }] }] }] };
    };
    expect(compile([[allowOne('res_a')], [allowOne('res_b')]])).toEqual({
      hasAccess: true,
      where: { [Op.and]: [only('res_a'), only('res_b')] },
    });
  });
});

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
    return new RegExp(operators[Op.regexp]).test(value);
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
        projectPublicId: parsed.value.projectId,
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
});
