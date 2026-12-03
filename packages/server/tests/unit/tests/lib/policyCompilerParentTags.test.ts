import { Op } from '@ttoss/postgresdb';
import type { PolicyDocument } from 'src/lib/iam';
import {
  compilePolicy,
  registerResourceFieldMap,
} from 'src/lib/policyCompiler';
import { decideOnChain } from 'src/lib/srnEvaluation';

/**
 * A memory's chain holds two tagged nodes, its store and itself; evaluation
 * decides each with its own bag and every one must allow. A compiled list of
 * one store's memories, or of every store's, must show exactly the rows
 * evaluation allows.
 */
const MEMORY_MAP = {
  resourceType: 'memory',
  parentType: 'memory_store',
  publicIdColumn: { column: 'publicId' },
  tagsColumn: { column: 'tags' },
  parentIdColumn: { column: 'publicId', alias: 'memoryStore' },
  parentTagsColumn: { column: 'tags', alias: 'memoryStore' },
};
registerResourceFieldMap(MEMORY_MAP);

type Bag = Record<string, string>;
type Row = {
  publicId: string;
  tags: Bag | null;
  storeId?: string;
  storeTags?: Bag | null;
};

const PROJECT = 'prj_1';
const ACTION = 'memories:ListMemories';

const owned = (statement: PolicyDocument['statement']) => {
  return [{ owner: { kind: 'top' as const }, document: { statement } }];
};

const contains = (tags: Bag | null, pair: Bag): boolean => {
  return (
    tags !== null &&
    Object.entries(pair).every(([key, value]) => {
      return tags[key] === value;
    })
  );
};

/** Reads the subset of a WHERE clause the compiler emits for ids and tags. */
const rowMatches = (where: Record<string | symbol, unknown>, row: Row) => {
  return Reflect.ownKeys(where).every((key): boolean => {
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
    if (key === 'publicId') return row.publicId === value;
    if (key === 'tags') {
      if (value === null) return row.tags === null;
      return contains(row.tags, (value as Record<symbol, Bag>)[Op.contains]);
    }
    if (key === '$memoryStore.public_id$') return row.storeId === value;
    if (key === '$memoryStore.tags$') {
      const storeTags = row.storeTags ?? null;
      if (value === null) return storeTags === null;
      const pair = (value as Record<symbol, string>)[Op.contains];
      return contains(storeTags, JSON.parse(pair) as Bag);
    }
    throw new Error(`unexpected column ${String(key)}`);
  });
};

const listed = (args: {
  statement: PolicyDocument['statement'];
  storeId: string;
  storeTags: Bag | null;
  row: Row;
}): boolean => {
  const compiled = compilePolicy({
    policies: [owned(args.statement)],
    action: ACTION,
    resourceType: 'memory',
    projectPublicId: PROJECT,
    links: [],
    parent: { id: args.storeId, tags: args.storeTags },
  });
  return compiled.hasAccess && rowMatches(compiled.where, args.row);
};

/** Every store's memories in one list: the store's bag is read per row. */
const listedAcrossStores = (args: {
  statement: PolicyDocument['statement'];
  storeId: string;
  storeTags: Bag | null;
  row: Row;
}): boolean => {
  const compiled = compilePolicy({
    policies: [owned(args.statement)],
    action: ACTION,
    resourceType: 'memory',
    projectPublicId: PROJECT,
    links: [],
  });
  return (
    compiled.hasAccess &&
    rowMatches(compiled.where, {
      ...args.row,
      storeId: args.storeId,
      storeTags: args.storeTags,
    })
  );
};

const evaluated = (args: {
  statement: PolicyDocument['statement'];
  storeId: string;
  storeTags: Bag | null;
  row: Row;
}): boolean => {
  return decideOnChain({
    policies: owned(args.statement),
    chain: {
      name: `srn:project/${PROJECT}/memory_store/${args.storeId}/memory/${args.row.publicId}`,
      links: [],
      tagBags: [args.storeTags ?? {}, args.row.tags ?? {}],
    },
    action: ACTION,
  }).allowed;
};

const STATEMENTS: Record<string, PolicyDocument['statement']> = {
  'Allow on a tag': [
    {
      effect: 'Allow',
      action: [ACTION],
      condition: { StringEquals: { 'iam:ResourceTag/team': 'a' } },
    },
  ],
  'Allow on a store type, and on a tag': [
    {
      effect: 'Allow',
      action: [ACTION],
      condition: { StringEquals: { 'iam:ResourceType': 'memory_store' } },
    },
    {
      effect: 'Allow',
      action: [ACTION],
      condition: { StringEquals: { 'iam:ResourceTag/team': 'a' } },
    },
  ],
  'Allow all, Deny on a tag': [
    { effect: 'Allow', action: [ACTION] },
    {
      effect: 'Deny',
      action: [ACTION],
      condition: { StringEquals: { 'iam:ResourceTag/team': 'x' } },
    },
  ],
  'Allow on a tag it must not carry': [
    {
      effect: 'Allow',
      action: [ACTION],
      condition: { StringNotEquals: { 'iam:ResourceTag/team': 'x' } },
    },
  ],
  'Allow all, Deny on an unbound variable': [
    { effect: 'Allow', action: [ACTION] },
    {
      effect: 'Deny',
      action: [ACTION],
      condition: {
        StringNotEquals: { 'iam:ResourceTag/owner': '${iam:ActorId}' },
      },
    },
  ],
  'Allow all, Deny on an unbound variable and a tag': [
    { effect: 'Allow', action: [ACTION] },
    {
      effect: 'Deny',
      action: [ACTION],
      condition: {
        StringEquals: {
          'iam:ResourceTag/owner': '${iam:ActorId}',
          'iam:ResourceTag/team': 'x',
        },
      },
    },
  ],
  'Allow on an unbound variable': [
    {
      effect: 'Allow',
      action: [ACTION],
      condition: { StringLike: { 'iam:ResourceTag/owner': '${iam:ActorId}' } },
    },
  ],
  'Allow one store on a tag': [
    {
      effect: 'Allow',
      action: [ACTION],
      resource: [`srn:project/${PROJECT}/memory_store/mst_a`],
      condition: { StringEquals: { 'iam:ResourceTag/team': 'a' } },
    },
  ],
};

const STORE_BAGS: (Bag | null)[] = [{ team: 'a' }, { team: 'x' }, {}, null];
const ROW_BAGS: (Bag | null)[] = [{ team: 'a' }, { team: 'x' }, {}, null];

const cases = Object.keys(STATEMENTS).flatMap((policy) => {
  return ['mst_a', 'mst_b'].flatMap((storeId) => {
    return STORE_BAGS.flatMap((storeTags) => {
      return ROW_BAGS.map((rowTags) => {
        return {
          policy,
          storeId,
          storeTags,
          row: { publicId: 'mem_1', tags: rowTags },
        };
      });
    });
  });
});

describe('a compiled memory list decides the store bag as evaluation does', () => {
  test.each(cases)(
    '$policy, $storeId $storeTags, memory $row.tags',
    ({ policy, ...rest }) => {
      const args = { statement: STATEMENTS[policy], ...rest };
      expect(listed(args)).toBe(evaluated(args));
    }
  );

  test('an Allow conditioned on a store tag lists exactly the memories of stores carrying it', () => {
    const statement = STATEMENTS['Allow on a store type, and on a tag'];
    const row = { publicId: 'mem_1', tags: { team: 'a' } };
    const show = (storeTags: Bag) => {
      return listed({ statement, storeId: 'mst_a', storeTags, row });
    };
    expect(show({ team: 'a' })).toBe(true);
    expect(show({ team: 'b' })).toBe(false);
  });
});

describe("a compiled list across stores decides each row's store bag as evaluation does", () => {
  test.each(cases)(
    '$policy, $storeId $storeTags, memory $row.tags',
    ({ policy, ...rest }) => {
      const args = { statement: STATEMENTS[policy], ...rest };
      expect(listedAcrossStores(args)).toBe(evaluated(args));
    }
  );

  test('a type under a tagged parent with no parent tags column refuses to compile across parents', () => {
    const { parentTagsColumn: _omitted, ...withoutParentTags } = MEMORY_MAP;
    registerResourceFieldMap(withoutParentTags);
    try {
      expect(() => {
        return listedAcrossStores({
          statement: STATEMENTS['Allow on a tag'],
          storeId: 'mst_a',
          storeTags: null,
          row: { publicId: 'mem_1', tags: null },
        });
      }).toThrow(/parentTagsColumn/);
    } finally {
      registerResourceFieldMap(MEMORY_MAP);
    }
  });
});

describe('compilePolicy on an untagged child of a tagged parent', () => {
  // A memory rule carries no bag; only its store's decides a tag condition.
  registerResourceFieldMap({
    resourceType: 'memory_rule',
    parentType: 'memory_store',
    publicIdColumn: { column: 'publicId' },
    parentIdColumn: { column: 'publicId', alias: 'memoryStore' },
    parentTagsColumn: { column: 'tags', alias: 'memoryStore' },
  });
  const denyRed: PolicyDocument['statement'] = [
    { effect: 'Allow', action: ['test:Do'] },
    {
      effect: 'Deny',
      action: ['test:Do'],
      condition: { StringEquals: { 'iam:ResourceTag/team': 'red' } },
    },
  ];
  const compile = (parent?: { id: string; tags: Record<string, string> }) => {
    return compilePolicy({
      policies: [owned(denyRed)],
      links: [],
      action: 'test:Do',
      resourceType: 'memory_rule',
      projectPublicId: 'prj_1',
      parent,
    });
  };

  test('across stores, a tag Deny reads each rule store bag only', () => {
    expect(compile()).toEqual({
      hasAccess: true,
      where: {
        [Op.and]: [
          {
            [Op.not]: {
              [Op.or]: [
                {
                  [Op.and]: [
                    {
                      '$memoryStore.tags$': {
                        [Op.contains]: JSON.stringify({ team: 'red' }),
                      },
                    },
                  ],
                },
              ],
            },
          },
        ],
      },
    });
  });

  test('in one store, its bag alone decides', () => {
    expect(compile({ id: 'mst_1', tags: { team: 'blue' } })).toEqual({
      hasAccess: true,
      where: {},
    });
    expect(compile({ id: 'mst_1', tags: { team: 'red' } }).hasAccess).toBe(
      false
    );
  });
});
