import type { OwnedPolicy, PolicyDocument, PolicyOwner } from 'src/lib/iam';
import { parseSrn } from 'src/lib/srn';
import { decideOnChain, type SrnChain } from 'src/lib/srnEvaluation';
import { priceBookSrn, projectSrn } from 'src/lib/srnNames';
import {
  BUILT_IN_SRN_TYPES,
  findSrnType,
  registerSrnTypes,
  srnPlacementError,
  unregisterSrnTypes,
} from 'src/lib/srnRegistry';

import { SRN_PATTERN_CASES } from '../../fixtures/srnPatternCases';

// A `lib/` test per the keep-list rule: ancestry, reach and per-node tags are
// a pure algorithm whose cases cost a project, an organization and a share each
// through HTTP.

const TOP: PolicyOwner = { kind: 'top' };
const PROJECT_A: PolicyOwner = { kind: 'project', id: 'prj_a' };
const GROUP_G: PolicyOwner = { kind: 'organization', id: 'grp_g' };

const allow = (action: string[], resource?: string[]): PolicyDocument => {
  return { statement: [{ effect: 'Allow', action, resource }] };
};

const deny = (action: string[], resource?: string[]): PolicyDocument => {
  return { statement: [{ effect: 'Deny', action, resource }] };
};

const chain = (name: string, extra: Partial<SrnChain> = {}): SrnChain => {
  return { name, links: [], tagBags: [], ...extra };
};

const allowed = (args: {
  policies: OwnedPolicy[];
  chain: SrnChain;
  action: string;
  context?: Record<string, string>;
}): boolean => {
  return decideOnChain(args).allowed;
};

const GROUP_LINK = { ancestor: 'srn:organization/grp_g' };
const SHARE_LINK = {
  ancestor: 'srn:project/prj_a',
  actions: BUILT_IN_SRN_TYPES.tool.shareActions,
};
const SHARED_TOOL = 'srn:project/prj_b/tool/tol_1';

describe('decideOnChain', () => {
  test.each(SRN_PATTERN_CASES)(
    'agrees with the pattern table: $pattern on $name',
    ({ pattern, name, matches }) => {
      const parsed = parseSrn(name);
      if (!parsed.ok) return;
      const policies = [{ owner: TOP, document: allow(['*'], [pattern]) }];
      const named = chain(
        name,
        parsed.value.kind === 'alias' ? { resourceType: 'file' } : {}
      );
      expect(allowed({ policies, chain: named, action: 'x:Y' })).toBe(matches);
    }
  );

  test('a project key on its project reads every resource of it', () => {
    const policies = [
      { owner: PROJECT_A, document: allow(['*'], ['srn:project/prj_a']) },
    ];
    for (const name of [
      'srn:project/prj_a/agent/agt_1',
      'srn:project/prj_a/memory_store/mst_1/memory/mem_1',
      'srn:project/prj_a/workflow/wfl_1/task/tsk_1',
    ]) {
      expect(allowed({ policies, chain: chain(name), action: 'm:Get' })).toBe(
        true
      );
    }
  });

  test("an omitted resource in an Allow means the owner's reach", () => {
    const policies = [{ owner: PROJECT_A, document: allow(['*']) }];
    expect(
      allowed({
        policies,
        chain: chain('srn:project/prj_a/agent/a'),
        action: 'a:B',
      })
    ).toBe(true);
    expect(
      allowed({
        policies,
        chain: chain('srn:project/prj_b/agent/a'),
        action: 'a:B',
      })
    ).toBe(false);
  });

  describe('a price book', () => {
    const ownPrice = projectSrn({
      projectId: 'prj_a',
      type: 'price',
      id: 'prc_1',
    });
    const otherBookPrice = projectSrn({
      projectId: 'prj_b',
      type: 'price',
      id: 'prc_2',
    });
    const globalPrice = 'srn:price_book/default/price/prc_3';
    const providerPrice = 'srn:project/prj_a/ai_provider/aip_1/price/prc_4';

    test("reaches its prices by ancestry, not another book's", () => {
      const policies = [
        {
          owner: PROJECT_A,
          document: allow(
            ['projects:ManageProjectPrices'],
            [priceBookSrn({ projectId: 'prj_a' })]
          ),
        },
      ];
      const decide = (name: string) => {
        return allowed({
          policies,
          chain: chain(name),
          action: 'projects:ManageProjectPrices',
        });
      };
      expect(decide(priceBookSrn({ projectId: 'prj_a' }))).toBe(true);
      expect(decide(ownPrice)).toBe(true);
      expect(decide(otherBookPrice)).toBe(false);
      expect(decide(globalPrice)).toBe(false);
      expect(decide(providerPrice)).toBe(false);
    });

    test('the global book reaches the global prices only', () => {
      const policies = [
        {
          owner: TOP,
          document: allow(['usage:ManagePriceBook'], [priceBookSrn({})]),
        },
      ];
      const decide = (name: string) => {
        return allowed({
          policies,
          chain: chain(name),
          action: 'usage:ManagePriceBook',
        });
      };
      expect(decide(globalPrice)).toBe(true);
      expect(decide(ownPrice)).toBe(false);
    });

    test('a project policy reaches its own book and no other', () => {
      const policies = [
        {
          owner: PROJECT_A,
          document: allow(['projects:*'], ['srn:project/prj_a']),
        },
      ];
      const decide = (name: string) => {
        return allowed({
          policies,
          chain: chain(name),
          action: 'projects:GetProjectPrices',
        });
      };
      expect(decide(priceBookSrn({ projectId: 'prj_a' }))).toBe(true);
      expect(decide(priceBookSrn({ projectId: 'prj_b' }))).toBe(false);
      expect(decide(priceBookSrn({}))).toBe(false);
    });

    test('a Deny on a book denies its prices', () => {
      const policies = [
        { owner: PROJECT_A, document: allow(['*']) },
        {
          owner: PROJECT_A,
          document: deny(['*'], [priceBookSrn({ projectId: 'prj_a' })]),
        },
      ];
      expect(allowed({ policies, chain: chain(ownPrice), action: 'x:Y' })).toBe(
        false
      );
      expect(
        allowed({ policies, chain: chain(providerPrice), action: 'x:Y' })
      ).toBe(true);
    });
  });

  describe('an organization policy', () => {
    const policies = [
      {
        owner: GROUP_G,
        document: allow(['agents:*'], ['srn:project/*/agent/*']),
      },
    ];

    test("reaches the agents of the organization's current projects", () => {
      const name = 'srn:project/prj_a/agent/agt_1';
      expect(
        allowed({
          policies,
          chain: chain(name, { links: [GROUP_LINK] }),
          action: 'agents:GetAgent',
        })
      ).toBe(true);
    });

    test('stops when the project leaves the organization', () => {
      const name = 'srn:project/prj_a/agent/agt_1';
      expect(
        allowed({ policies, chain: chain(name), action: 'agents:GetAgent' })
      ).toBe(false);
    });

    test('reaches what sits under the organization itself', () => {
      const own = [{ owner: GROUP_G, document: allow(['*']) }];
      expect(
        allowed({
          policies: own,
          chain: chain('srn:organization/grp_g/billing'),
          action: 'b:Get',
        })
      ).toBe(true);
      expect(
        allowed({
          policies: own,
          chain: chain('srn:organization/grp_h/billing'),
          action: 'b:Get',
        })
      ).toBe(false);
    });
  });

  describe('a shared resource', () => {
    test("a project Allow on another project's tool is refused without a share", () => {
      const policies = [
        { owner: PROJECT_A, document: allow(['tools:*'], [SHARED_TOOL]) },
      ];
      expect(
        allowed({
          policies,
          chain: chain(SHARED_TOOL),
          action: 'tools:CallTool',
        })
      ).toBe(false);
    });

    test("an accepted share grants only its type's link actions", () => {
      const policies = [{ owner: PROJECT_A, document: allow(['tools:*']) }];
      const shared = chain(SHARED_TOOL, { links: [SHARE_LINK] });
      expect(
        allowed({ policies, chain: shared, action: 'tools:CallTool' })
      ).toBe(true);
      expect(
        allowed({ policies, chain: shared, action: 'tools:GetTool' })
      ).toBe(true);
      expect(
        allowed({ policies, chain: shared, action: 'tools:UpdateTool' })
      ).toBe(false);
    });

    test("an Allow naming the publisher's name acts through the share", () => {
      const policies = [
        {
          owner: PROJECT_A,
          document: allow(['tools:CallTool'], [SHARED_TOOL]),
        },
      ];
      const shared = chain(SHARED_TOOL, { links: [SHARE_LINK] });
      expect(
        allowed({ policies, chain: shared, action: 'tools:CallTool' })
      ).toBe(true);
    });

    test("a project Deny naming the publisher's name denies its use", () => {
      const policies = [
        { owner: PROJECT_A, document: allow(['tools:*']) },
        { owner: PROJECT_A, document: deny(['tools:CallTool'], [SHARED_TOOL]) },
      ];
      const shared = chain(SHARED_TOOL, { links: [SHARE_LINK] });
      expect(
        allowed({ policies, chain: shared, action: 'tools:CallTool' })
      ).toBe(false);
    });

    test("the publisher's own policies still reach it", () => {
      const policies = [
        {
          owner: { kind: 'project' as const, id: 'prj_b' },
          document: allow(['*']),
        },
      ];
      const shared = chain(SHARED_TOOL, { links: [SHARE_LINK] });
      expect(
        allowed({ policies, chain: shared, action: 'tools:UpdateTool' })
      ).toBe(true);
    });
  });

  test('a Deny applies wherever it matches, its denial deciding', () => {
    const denial = { code: 'HELD', message: 'held' };
    const decision = decideOnChain({
      policies: [
        { owner: TOP, document: allow(['*']) },
        {
          owner: PROJECT_A,
          document: {
            statement: [
              {
                effect: 'Deny',
                action: ['*'],
                resource: ['srn:project/prj_z'],
                denial,
              },
            ],
          },
        },
      ],
      chain: chain('srn:project/prj_z/agent/agt_1'),
      action: 'agents:GetAgent',
    });
    expect(decision).toEqual({ allowed: false, denial });
  });

  test.each(['srn:project/prj_z/**', 'srn:project/prj_z/Agent'])(
    'a Deny naming a malformed pattern %s denies',
    (pattern) => {
      const policies = [
        { owner: TOP, document: allow(['*']) },
        { owner: PROJECT_A, document: deny(['agents:DeleteAgent'], [pattern]) },
      ];
      expect(
        allowed({
          policies,
          chain: chain('srn:project/prj_z/agent/a'),
          action: 'agents:DeleteAgent',
        })
      ).toBe(false);
    }
  );

  test('a resource-less Deny denies everything', () => {
    const policies = [
      { owner: TOP, document: allow(['*']) },
      { owner: PROJECT_A, document: deny(['agents:DeleteAgent']) },
    ];
    expect(
      allowed({
        policies,
        chain: chain('srn:project/prj_z/agent/a'),
        action: 'agents:DeleteAgent',
      })
    ).toBe(false);
  });

  describe('tags', () => {
    const tagDeny: PolicyDocument = {
      statement: [
        { effect: 'Allow', action: ['*'] },
        {
          effect: 'Deny',
          action: ['*'],
          condition: { StringEquals: { 'iam:ResourceTag/secret': 'yes' } },
        },
      ],
    };
    const policies = [{ owner: PROJECT_A, document: tagDeny }];
    const memory = 'srn:project/prj_a/memory_store/mst_1/memory/mem_1';

    test('a tag Deny on a memory store hides its memories', () => {
      const tagged = chain(memory, { tagBags: [{ secret: 'yes' }, {}] });
      expect(
        allowed({ policies, chain: tagged, action: 'memories:GetMemory' })
      ).toBe(false);
    });

    test('every tagged node evaluates with its own bag', () => {
      const tagged = chain(memory, { tagBags: [{ secret: 'no' }, {}] });
      expect(
        allowed({ policies, chain: tagged, action: 'memories:GetMemory' })
      ).toBe(true);
    });

    test("iam:ResourceType is the leaf's type", () => {
      const typed = [
        {
          owner: PROJECT_A,
          document: {
            statement: [
              {
                effect: 'Allow' as const,
                action: ['*'],
                condition: { StringEquals: { 'iam:ResourceType': 'memory' } },
              },
            ],
          },
        },
      ];
      const tagged = chain(memory, { tagBags: [{}, {}] });
      expect(allowed({ policies: typed, chain: tagged, action: 'm:G' })).toBe(
        true
      );
      expect(
        allowed({
          policies: typed,
          chain: chain('srn:project/prj_a/memory_store/mst_1'),
          action: 'm:G',
        })
      ).toBe(false);
    });
  });

  describe('iam:ResourceType on a path pattern', () => {
    const DOCUMENTS_UNDER_REPORTS = [
      {
        owner: TOP,
        document: {
          statement: [
            {
              effect: 'Allow' as const,
              action: ['*'],
              resource: ['srn:project/prj_a/path/reports/**/*.pdf'],
              condition: { StringEquals: { 'iam:ResourceType': 'document' } },
            },
          ],
        },
      },
    ];
    const ALIAS = 'srn:project/prj_a/path/reports/q1.pdf';
    const decide = (named: SrnChain): boolean => {
      return allowed({
        policies: DOCUMENTS_UNDER_REPORTS,
        chain: named,
        action: 'x:Y',
      });
    };

    test('reaches a document at the path and not a file', () => {
      expect(
        decide(chain('srn:project/prj_a/document/doc_1', { aliases: [ALIAS] }))
      ).toBe(true);
      expect(
        decide(chain('srn:project/prj_a/file/fil_1', { aliases: [ALIAS] }))
      ).toBe(false);
    });

    test('a write named by its path alone is decided on the type it states', () => {
      expect(decide(chain(ALIAS, { resourceType: 'document' }))).toBe(true);
      expect(decide(chain(ALIAS, { resourceType: 'file' }))).toBe(false);
    });

    test('a chain named by a path alone with no type is refused', () => {
      const everything = [{ owner: TOP, document: allow(['*']) }];
      expect(
        allowed({ policies: everything, chain: chain(ALIAS), action: 'x:Y' })
      ).toBe(false);
    });
  });

  test('a name that does not parse is refused', () => {
    const policies = [{ owner: TOP, document: allow(['*']) }];
    expect(allowed({ policies, chain: chain('srn:a b'), action: 'x:Y' })).toBe(
      false
    );
  });
});

describe('the registry', () => {
  afterEach(() => {
    unregisterSrnTypes({ types: ['billing', 'webhook', 'devanity.report'] });
  });

  test.each([
    ['srn:project/prj_a/agent/agt_1', null],
    ['srn:project/prj_a/agent', null],
    ['srn:project/prj_a/usage', null],
    ['srn:organization/grp_g/usage', null],
    ['srn:project/prj_a/workflow/wfl_1/task/tsk_1', null],
    ['srn:project/prj_a/path/docs', null],
    ['srn:project', null],
    ['srn:project/prj_a/task/tsk_1', 'does not sit under project'],
    ['srn:project/prj_a/usage/u1', 'is a singleton'],
    ['srn:project/prj_a/activity/a1', 'is a collection_only'],
    ['srn:project/prj_a/balance', "'balance' is not registered"],
    ['srn:project/prj_a/expert/e1', "'expert' is not registered"],
    ['srn:agent/agt_1', 'does not sit under the top level'],
  ])('%s', (name, message) => {
    const parsed = parseSrn(name);
    if (!parsed.ok) throw new Error(parsed.error);
    const error = srnPlacementError(parsed.value);
    if (message === null) expect(error).toBeNull();
    else expect(error).toContain(message);
  });

  test('a deployment registers its own types, placed where it says', () => {
    registerSrnTypes({
      registrant: 'naturali',
      types: [
        {
          type: 'billing',
          parents: ['organization'],
          cardinality: 'singleton',
        },
      ],
    });
    const parsed = parseSrn('srn:organization/grp_g/billing');
    if (!parsed.ok) throw new Error(parsed.error);
    expect(srnPlacementError(parsed.value)).toBeNull();
    expect(findSrnType('billing')?.owner).toBe('platform');
  });

  test('a collision with a built-in type is refused unless it overrides', () => {
    expect(() => {
      return registerSrnTypes({
        registrant: 'naturali',
        types: [{ type: 'webhook', parents: ['project'] }],
      });
    }).toThrow('override it explicitly');
    registerSrnTypes({
      registrant: 'naturali',
      types: [
        { type: 'webhook', parents: ['project'], overridesBuiltin: true },
      ],
    });
    expect(findSrnType('webhook')?.parents).toEqual(['project']);
  });

  test('a registered type collides with another registration', () => {
    registerSrnTypes({
      registrant: 'naturali',
      types: [{ type: 'billing', parents: ['organization'] }],
    });
    expect(() => {
      return registerSrnTypes({
        registrant: 'other',
        types: [{ type: 'billing', parents: ['project'] }],
      });
    }).toThrow('already registered');
  });

  test('overriding nothing is refused', () => {
    expect(() => {
      return registerSrnTypes({
        registrant: 'naturali',
        types: [
          {
            type: 'billing',
            parents: ['organization'],
            overridesBuiltin: true,
          },
        ],
      });
    }).toThrow('overrides no built-in type');
  });

  test('only a product qualifies a type it owns', () => {
    registerSrnTypes({
      registrant: 'devanity',
      types: [{ type: 'devanity.report', parents: ['project'], tagged: true }],
    });
    expect(findSrnType('devanity.report')).toMatchObject({
      owner: 'devanity',
      tagged: true,
    });
    expect(() => {
      return registerSrnTypes({
        registrant: 'naturali',
        types: [{ type: 'devanity.x', parents: ['project'] }],
      });
    }).toThrow("only 'devanity' qualifies");
  });

  test('path is reserved', () => {
    expect(() => {
      return registerSrnTypes({
        registrant: 'naturali',
        types: [{ type: 'path', parents: ['project'] }],
      });
    }).toThrow('reserved');
  });

  test('a refused registration registers none of its types', () => {
    expect(() => {
      return registerSrnTypes({
        registrant: 'naturali',
        types: [
          { type: 'billing', parents: ['organization'] },
          { type: 'billing', parents: ['project'] },
        ],
      });
    }).toThrow('already registered');
    expect(findSrnType('billing')).toBeUndefined();
  });
});
