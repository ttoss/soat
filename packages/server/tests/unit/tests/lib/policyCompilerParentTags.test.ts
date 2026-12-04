import { DataType, Op } from '@ttoss/postgresdb';
import { db } from 'src/db';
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

const PROJECT = 'prj_1';
const ACTION = 'memories:ListMemories';

const owned = (statement: PolicyDocument['statement']) => {
  return [{ owner: 'top' as const, document: { statement } }];
};

const STORE_IDS = ['mst_a', 'mst_b'];
const STORE_BAGS: (Bag | null)[] = [{ team: 'a' }, { team: 'x' }, {}, null];
const ROW_BAGS: (Bag | null)[] = [{ team: 'a' }, { team: 'x' }, {}, null];

type Store = { pk: number; storeId: string; storeTags: Bag | null };
type Row = { key: number; store: Store; tags: Bag | null };

const STORES: Store[] = [];
const ROWS: Row[] = [];

type DefinedModel = ReturnType<typeof db.sequelize.define>;
let StoreModel: DefinedModel;
let MemoryModel: DefinedModel;

/** Throwaway tables shaped like `memory_stores` and `memories`, so the compiled WHERE runs in Postgres. */
beforeAll(async () => {
  StoreModel = db.sequelize.define(
    'IamParentTagsStore',
    { publicId: DataType.STRING, tags: DataType.JSONB },
    { underscored: true, tableName: 'iam_parent_tags_stores' }
  );
  MemoryModel = db.sequelize.define(
    'IamParentTagsMemory',
    {
      key: DataType.INTEGER,
      publicId: DataType.STRING,
      tags: DataType.JSONB,
    },
    { underscored: true, tableName: 'iam_parent_tags_memories' }
  );
  MemoryModel.belongsTo(StoreModel, {
    as: 'memoryStore',
    foreignKey: 'storeId',
  });
  await StoreModel.sync({ force: true });
  await MemoryModel.sync({ force: true });
  for (const storeId of STORE_IDS) {
    for (const storeTags of STORE_BAGS) {
      const created = await StoreModel.create({
        publicId: storeId,
        tags: storeTags,
      });
      const store = { pk: Number(created.get('id')), storeId, storeTags };
      STORES.push(store);
      for (const tags of ROW_BAGS) {
        const key = ROWS.length;
        await MemoryModel.create({
          key,
          publicId: 'mem_1',
          tags,
          storeId: store.pk,
        });
        ROWS.push({ key, store, tags });
      }
    }
  }
});

afterAll(async () => {
  await MemoryModel.drop();
  await StoreModel.drop();
});

const selectedKeys = async (args: {
  where: Record<string | symbol, unknown>;
  storePk?: number;
}): Promise<number[]> => {
  const found = await MemoryModel.findAll({
    attributes: ['key'],
    where:
      args.storePk === undefined
        ? args.where
        : { [Op.and]: [args.where, { storeId: args.storePk }] },
    include: [{ model: StoreModel, as: 'memoryStore', attributes: [] }],
  });
  return found
    .map((row) => {
      return Number(row.get('key'));
    })
    .sort((a, b) => {
      return a - b;
    });
};

/** One store's memories, listed with the store's bag known. */
const listed = async (args: {
  statement: PolicyDocument['statement'];
  store: Store;
}): Promise<number[]> => {
  const compiled = compilePolicy({
    policies: [owned(args.statement)],
    action: ACTION,
    resourceType: 'memory',
    projectPublicId: PROJECT,
    links: [],
    parent: { id: args.store.storeId, tags: args.store.storeTags },
  });
  if (!compiled.hasAccess) return [];
  return selectedKeys({ where: compiled.where, storePk: args.store.pk });
};

/** Every store's memories in one list: the store's bag is read per row. */
const listedAcrossStores = async (
  statement: PolicyDocument['statement']
): Promise<number[]> => {
  const compiled = compilePolicy({
    policies: [owned(statement)],
    action: ACTION,
    resourceType: 'memory',
    projectPublicId: PROJECT,
    links: [],
  });
  if (!compiled.hasAccess) return [];
  return selectedKeys({ where: compiled.where });
};

const evaluated = (args: {
  statement: PolicyDocument['statement'];
  rows: Row[];
}): number[] => {
  return args.rows
    .filter((row) => {
      return decideOnChain({
        policies: owned(args.statement),
        chain: {
          name: `srn:project/${PROJECT}/memory_store/${row.store.storeId}/memory/mem_1`,
          links: [],
          tagBags: [row.store.storeTags ?? {}, row.tags ?? {}],
        },
        action: ACTION,
      }).allowed;
    })
    .map((row) => {
      return row.key;
    });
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

const POLICIES = Object.keys(STATEMENTS);

const STORE_CASES = POLICIES.flatMap((policy) => {
  return STORE_IDS.flatMap((storeId) => {
    return STORE_BAGS.map((storeTags) => {
      return { policy, storeId, storeTags };
    });
  });
});

const storeOf = (args: { storeId: string; storeTags: Bag | null }) => {
  const store = STORES.find((candidate) => {
    return (
      candidate.storeId === args.storeId &&
      JSON.stringify(candidate.storeTags) === JSON.stringify(args.storeTags)
    );
  });
  if (!store) throw new Error(`no store ${args.storeId}`);
  return store;
};

describe('a compiled memory list decides the store bag as evaluation does', () => {
  test.each(STORE_CASES)(
    '$policy, $storeId $storeTags',
    async ({ policy, storeId, storeTags }) => {
      const store = storeOf({ storeId, storeTags });
      const statement = STATEMENTS[policy];
      expect(await listed({ statement, store })).toEqual(
        evaluated({
          statement,
          rows: ROWS.filter((row) => {
            return row.store === store;
          }),
        })
      );
    }
  );

  test('an Allow conditioned on a store tag lists exactly the memories of stores carrying it', async () => {
    const statement = STATEMENTS['Allow on a store type, and on a tag'];
    const memoryTaggedA = (store: Store) => {
      return ROWS.filter((row) => {
        return row.store === store && row.tags?.team === 'a';
      }).map((row) => {
        return row.key;
      });
    };
    const carrying = storeOf({ storeId: 'mst_a', storeTags: { team: 'a' } });
    const lacking = storeOf({ storeId: 'mst_a', storeTags: { team: 'x' } });
    expect(await listed({ statement, store: carrying })).toEqual(
      ROWS.filter((row) => {
        return row.store === carrying;
      }).map((row) => {
        return row.key;
      })
    );
    expect(await listed({ statement, store: lacking })).toEqual(
      memoryTaggedA(lacking)
    );
  });
});

describe("a compiled list across stores decides each row's store bag as evaluation does", () => {
  test.each(POLICIES)('%s', async (policy) => {
    const statement = STATEMENTS[policy];
    expect(await listedAcrossStores(statement)).toEqual(
      evaluated({ statement, rows: ROWS })
    );
  });

  test('a type under a tagged parent with no parent tags column refuses to compile across parents', async () => {
    const { parentTagsColumn: _omitted, ...withoutParentTags } = MEMORY_MAP;
    registerResourceFieldMap(withoutParentTags);
    try {
      await expect(
        listedAcrossStores(STATEMENTS['Allow on a tag'])
      ).rejects.toThrow(/parentTagsColumn/);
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
