import {
  rewriteEventResources,
  rewritePolicyDocument,
} from '../../../src/migrations/srnRewriteDocuments';
import { rewriteSrnPattern } from '../../../src/migrations/srnRewritePatterns';
import {
  rewriteAuditName,
  rewriteAuthority,
  rewriteFormationTemplate,
} from '../../../src/migrations/srnRewriteStores';
import type { SrnLookups } from '../../../src/migrations/srnRewriteVocabulary';

const lookups: SrnLookups = {
  parentOf: ({ type, project, id }) => {
    if (type === 'task' && project === 'proj_A' && id === 'task_1')
      return 'wf_1';
    if (type === 'collection_item' && project === 'proj_A' && id === 'k1')
      return 'col_1';
    return null;
  },
  ownerOf: ({ type, id }) => {
    if (type === 'tool' && id === 'tool_pub') return 'proj_PUB';
    if (type === 'share' && id === 'shr_out') return 'proj_A';
    if (type === 'share' && id === 'shr_in') return 'proj_PUB';
    return null;
  },
};

const patterns = (pattern: string, effect: 'Allow' | 'Deny' = 'Allow') => {
  const result = rewriteSrnPattern({ pattern, effect, lookups });
  return result.kind === 'patterns' ? result.patterns : result.kind;
};

describe('rewriteSrnPattern', () => {
  test.each([
    ['*', ['*']],
    ['srn:proj_A:*:*', ['srn:project/proj_A']],
    ['srn:*:*:*', ['srn:project/*', 'srn:project_group/*']],
    ['srn:proj_A:document:doc_1', ['srn:project/proj_A/document/doc_1']],
    ['srn:proj_A:document:*', ['srn:project/proj_A/document']],
    ['srn:proj_AB*:document:*', ['srn:project/proj_AB*/document']],
    ['soat:proj_A:secret:sec_1', ['srn:project/proj_A/secret/sec_1']],
    ['srn:proj_A:aiProvider:aip_1', ['srn:project/proj_A/ai_provider/aip_1']],
    ['srn:proj_A:apiKey:*', ['srn:project/proj_A/api_key']],
    [
      'srn:proj_A:task:task_1',
      ['srn:project/proj_A/workflow/wf_1/task/task_1'],
    ],
    [
      'srn:proj_A:task:task_gone',
      ['srn:project/proj_A/workflow/*/task/task_gone'],
    ],
    ['srn:proj_A:task:*', ['srn:project/proj_A/workflow/*/task']],
    [
      'srn:proj_A:triggerFiring:tf_*',
      ['srn:project/proj_A/trigger/*/trigger_firing/tf_*'],
    ],
    [
      'srn:proj_A:collection_item:k1',
      ['srn:project/proj_A/collection/col_1/collection_item/k1'],
    ],
    [
      'srn:proj_A:memory:mem_1',
      ['srn:project/proj_A/memory_store/*/memory/mem_1'],
    ],
    ['srn:proj_A:tool:tool_pub', ['srn:project/proj_PUB/tool/tool_pub']],
    ['srn:proj_A:share:shr_out', ['srn:project/proj_A/share/shr_out']],
    ['srn:proj_A:share:shr_in', ['srn:project/proj_A/received_share/shr_in']],
    [
      'srn:proj_A:share:*',
      ['srn:project/proj_A/share', 'srn:project/proj_A/received_share'],
    ],
    ['srn:proj_A:iam_token:*', ['srn:project/proj_A/iam_token']],
    [
      'srn:proj_A:*:doc_1',
      ['srn:project/proj_A/*/doc_1', 'srn:project/proj_A/*/*/*/doc_1'],
    ],
    ['srn:proj_A:channel:ch_1', ['srn:project/proj_A/channel/ch_1']],
    ['srn:project-group:pg_1:*', ['srn:project_group/pg_1']],
    ['srn:project-group:pg_1:api_key/*', ['srn:project_group/pg_1/api_key']],
    [
      'srn:project-group:pg_1:policy/pol_1',
      ['srn:project_group/pg_1/policy/pol_1'],
    ],
    ['srn:proj_A:*', ['srn:project/proj_A']],
    ['srn:proj_A*', ['srn:project/proj_A*']],
    ['srn:*', ['*']],
    [
      'srn:project/proj_A/task/task_1',
      ['srn:project/proj_A/workflow/wf_1/task/task_1'],
    ],
    [
      'srn:project/proj_A/price/prc_1',
      ['srn:project/proj_A/price_book/default/price/prc_1'],
    ],
    ['srn:price_book', ['srn:price_book/default']],
    [
      'srn:project/proj_A/document/doc_1',
      ['srn:project/proj_A/document/doc_1'],
    ],
  ])('%s', (pattern, expected) => {
    expect(patterns(pattern)).toEqual(expected);
  });

  test('a path id becomes the path alias, valid on its type only', () => {
    expect(
      rewriteSrnPattern({
        pattern: 'srn:proj_A:document:/reports/q 1/*',
        effect: 'Allow',
        lookups,
      })
    ).toEqual({
      kind: 'patterns',
      patterns: ['srn:project/proj_A/path/reports/q%201/*'],
      leafType: 'document',
      lossy: undefined,
    });
  });

  test('a * crossing a / is narrowed in an Allow and widened in a Deny', () => {
    expect(patterns('srn:proj_A:file:/a*/b', 'Allow')).toEqual([
      'srn:project/proj_A/path/a*/b',
    ]);
    expect(patterns('srn:proj_A:file:/a*b/c', 'Deny')).toEqual([
      'srn:project/proj_A/path/a*',
    ]);
  });

  test('a type glob expands in an Allow and covers every type in a Deny', () => {
    expect(patterns('srn:proj_A:memory*:*', 'Allow')).toEqual([
      'srn:project/proj_A/memory_store/*/memory',
      'srn:project/proj_A/memory_store',
    ]);
    expect(patterns('srn:proj_A:memory*:*', 'Deny')).toEqual([
      'srn:project/proj_A',
    ]);
  });

  test('a gone project group type and a non-type are unknown; a non-SRN is invalid', () => {
    expect(patterns('srn:project-group:pg_1:balance/*')).toBe('unknown_type');
    expect(patterns('srn:proj_A:FooBar:x')).toBe('unknown_type');
    expect(patterns('arn:aws:s3:::bucket')).toBe('invalid');
  });
});

describe('rewritePolicyDocument', () => {
  const rewrite = (statement: object[]) => {
    return rewritePolicyDocument({
      document: { statement },
      lookups,
      where: 'policies row 1',
    });
  };

  test('a Deny on a stored bound keeps denying the same resource', () => {
    const result = rewrite([
      {
        effect: 'Deny',
        action: ['secrets:*'],
        resource: ['srn:proj_A:secret:sec_1'],
      },
    ]);
    expect(result.value).toEqual({
      statement: [
        {
          effect: 'Deny',
          action: ['secrets:*'],
          resource: ['srn:project/proj_A/secret/sec_1'],
        },
      ],
    });
    expect(result.changed).toBe(true);
  });

  test('an omitted resource is kept, and iam:ResourceType values are renamed', () => {
    const result = rewrite([
      {
        effect: 'Allow',
        action: ['*'],
        condition: { StringEquals: { 'iam:ResourceType': 'aiProvider' } },
      },
    ]);
    expect(result.value).toEqual({
      statement: [
        {
          effect: 'Allow',
          action: ['*'],
          condition: { StringEquals: { 'iam:ResourceType': 'ai_provider' } },
        },
      ],
    });
  });

  test('an Allow path pattern moves to a statement holding its type', () => {
    const result = rewrite([
      {
        effect: 'Allow',
        action: ['documents:GetDocument'],
        resource: ['srn:proj_A:document:doc_1', 'srn:proj_A:document:/r/*'],
      },
    ]);
    expect(result.value).toEqual({
      statement: [
        {
          effect: 'Allow',
          action: ['documents:GetDocument'],
          resource: ['srn:project/proj_A/document/doc_1'],
        },
        {
          effect: 'Allow',
          action: ['documents:GetDocument'],
          resource: ['srn:project/proj_A/path/r/*'],
          condition: { StringEquals: { 'iam:ResourceType': 'document' } },
        },
      ],
    });
  });

  test('an Allow on a collection loses its item actions', () => {
    const result = rewrite([
      {
        effect: 'Allow',
        action: ['collections:*'],
        resource: ['srn:proj_A:collection:col_1'],
      },
    ]);
    expect(result.value).toEqual({
      statement: [
        {
          effect: 'Allow',
          action: [
            'collections:CreateCollection',
            'collections:DeleteCollection',
            'collections:GetCollection',
            'collections:ListCollections',
            'collections:UpdateCollection',
          ],
          resource: ['srn:project/proj_A/collection/col_1'],
        },
      ],
    });
    expect(result.reports).toHaveLength(1);
  });

  test('a statement naming an unknown type is dropped and reported', () => {
    const result = rewrite([
      {
        effect: 'Allow',
        action: ['*'],
        resource: ['srn:project-group:pg_1:balance/*'],
      },
      { effect: 'Allow', action: ['*'], resource: ['srn:proj_A:*:*'] },
    ]);
    expect(result.value).toEqual({
      statement: [
        { effect: 'Allow', action: ['*'], resource: ['srn:project/proj_A'] },
      ],
    });
    expect(result.reports).toEqual([
      "policies row 1: statement dropped: project group type 'balance' is gone",
    ]);
  });

  test('a pattern nothing maps fails, naming its row', () => {
    expect(() => {
      return rewrite([{ effect: 'Allow', action: ['*'], resource: ['arn:x'] }]);
    }).toThrow('policies row 1');
  });

  describe("an action a parent's type gated before and its child's after", () => {
    const onType = (operator: string, type: string) => {
      return { [operator]: { 'iam:ResourceType': type } };
    };

    test('a condition on the parent also names the child for it', () => {
      const result = rewrite([
        {
          effect: 'Deny',
          action: ['orchestrations:GetRun', 'orchestrations:GetOrchestration'],
          resource: ['*'],
          condition: onType('StringLike', 'orch*'),
        },
      ]);
      expect(result.value).toEqual({
        statement: [
          {
            effect: 'Deny',
            action: [
              'orchestrations:GetRun',
              'orchestrations:GetOrchestration',
            ],
            resource: ['*'],
            condition: onType('StringLike', 'orch*'),
          },
        ],
      });
    });

    test('a condition matching the parent but not the child gains a sibling on the child', () => {
      const result = rewrite([
        {
          effect: 'Deny',
          action: ['orchestrations:*'],
          resource: ['*'],
          condition: {
            StringLike: { 'iam:ResourceType': 'orchestratio?' },
            StringEquals: { 'iam:ResourceTag/team': 'a' },
          },
        },
      ]);
      expect(result.reports).toEqual([]);
      expect(result.value).toEqual({
        statement: [
          {
            effect: 'Deny',
            action: ['orchestrations:*'],
            resource: ['*'],
            condition: {
              StringLike: { 'iam:ResourceType': 'orchestratio?' },
              StringEquals: { 'iam:ResourceTag/team': 'a' },
            },
          },
          {
            effect: 'Deny',
            action: [
              'orchestrations:CancelRun',
              'orchestrations:GetRun',
              'orchestrations:ListRuns',
              'orchestrations:PauseRun',
              'orchestrations:ResumeRun',
              'orchestrations:SubmitHumanInput',
            ],
            resource: ['*'],
            condition: {
              StringEquals: {
                'iam:ResourceTag/team': 'a',
                'iam:ResourceType': 'orchestration_run',
              },
            },
          },
        ],
      });
    });

    test('a negated condition on the child keeps the action through a sibling', () => {
      const result = rewrite([
        {
          effect: 'Allow',
          action: ['memories:GetMemory'],
          resource: ['*'],
          condition: onType('StringNotEquals', 'memory'),
        },
      ]);
      expect(result.value).toEqual({
        statement: [
          {
            effect: 'Allow',
            action: ['memories:GetMemory'],
            resource: ['*'],
            condition: onType('StringNotEquals', 'memory'),
          },
          {
            effect: 'Allow',
            action: ['memories:GetMemory'],
            resource: ['*'],
            condition: onType('StringEquals', 'memory'),
          },
        ],
      });
    });

    test('a negated condition on the parent cannot be kept from a glob action, and is reported', () => {
      const result = rewrite([
        {
          effect: 'Allow',
          action: ['triggers:*'],
          resource: ['*'],
          condition: onType('StringNotEquals', 'trigger'),
        },
      ]);
      expect(result.value).toEqual({
        statement: [
          {
            effect: 'Allow',
            action: ['triggers:*'],
            resource: ['*'],
            condition: onType('StringNotEquals', 'trigger'),
          },
        ],
      });
      expect(result.reports).toEqual([
        "policies row 1: statement's iam:ResourceType StringNotEquals 'trigger' now matches 'trigger_firing' for triggers:ListTriggerFirings",
      ]);
    });
  });

  test('a document already in the hierarchical form is unchanged', () => {
    const result = rewrite([
      { effect: 'Allow', action: ['*'], resource: ['srn:project/proj_A'] },
    ]);
    expect(result.changed).toBe(false);
  });
});

describe('the other stores', () => {
  test('event resources are widened, never narrowed', () => {
    const result = rewriteEventResources({
      resources: ['srn:proj_A:task:*', 'srn:proj_A:document:/a*b/c'],
      lookups,
      where: 'triggers row 1',
    });
    expect(result.value).toEqual([
      'srn:project/proj_A/workflow/*/task',
      'srn:project/proj_A/path/a*',
    ]);
  });

  test('a work authority rewrites its grant and every bound', () => {
    const deny = {
      effect: 'Deny',
      action: ['*'],
      resource: ['srn:proj_A:secret:*'],
    };
    const result = rewriteAuthority({
      authority: {
        project: 'proj_A',
        grant: {
          holder: 'agent',
          agent: 'agt_1',
          policy: { statement: [deny] },
        },
        caps: [
          { kind: 'bound', bound: { policy: { statement: [deny] } } },
          { kind: 'bound', bound: { policy_sets: [[{ statement: [deny] }]] } },
        ],
      },
      lookups,
      where: 'generations row 1 authority',
    });
    const rewritten = {
      statement: [{ ...deny, resource: ['srn:project/proj_A/secret'] }],
    };
    expect(result.value).toEqual({
      project: 'proj_A',
      grant: { holder: 'agent', agent: 'agt_1', policy: rewritten },
      caps: [
        { kind: 'bound', bound: { policy: rewritten } },
        { kind: 'bound', bound: { policy_sets: [[rewritten]] } },
      ],
    });
  });

  test('a formation template renames project_price and rewrites policy documents', () => {
    const result = rewriteFormationTemplate({
      template: {
        resources: {
          Price: { type: 'project_price', properties: { unit_price: 1 } },
          Policy: {
            type: 'policy',
            properties: {
              document: {
                statement: [
                  {
                    effect: 'Allow',
                    action: ['*'],
                    resource: ['srn:proj_A:tool:*'],
                  },
                ],
              },
            },
          },
        },
      },
      lookups,
      where: 'formations row 1',
    });
    expect(result.value).toEqual({
      resources: {
        Price: { type: 'price', properties: { unit_price: 1 } },
        Policy: {
          type: 'policy',
          properties: {
            document: {
              statement: [
                {
                  effect: 'Allow',
                  action: ['*'],
                  resource: ['srn:project/proj_A/tool'],
                },
              ],
            },
          },
        },
      },
    });
  });

  test.each([
    [
      'srn:proj_A:secret:sec_1',
      null,
      { name: 'srn:project/proj_A/secret/sec_1', path: null },
    ],
    [
      'soat:proj_A:secret:sec_1',
      null,
      { name: 'srn:project/proj_A/secret/sec_1', path: null },
    ],
    [
      'srn:proj_A:secret:*',
      'sec_2',
      { name: 'srn:project/proj_A/secret/sec_2', path: null },
    ],
    [
      'srn:proj_A:secret:*',
      null,
      { name: 'srn:project/proj_A/secret', path: null },
    ],
    ['srn:proj_A:*:sec_1', 'sec_1', { name: null, path: null }],
    ['srn:proj_A:*:*', null, { name: 'srn:project/proj_A', path: null }],
    [
      'srn:proj_A:task:task_1',
      'task_1',
      { name: 'srn:project/proj_A/workflow/wf_1/task/task_1', path: null },
    ],
    ['srn:proj_A:task:task_gone', 'task_gone', { name: null, path: null }],
    [
      'srn:proj_A:document:/a/b.txt',
      'doc_1',
      {
        name: 'srn:project/proj_A/document/doc_1',
        path: 'srn:project/proj_A/path/a/b.txt',
      },
    ],
    [
      'srn:project-group:pg_1:api_key/*',
      'key_1',
      { name: 'srn:project_group/pg_1/api_key/key_1', path: null },
    ],
    [
      'srn:project-group:pg_1:*',
      null,
      { name: 'srn:project_group/pg_1', path: null },
    ],
    ['srn:project-group:pg_1:balance/*', null, { name: null, path: null }],
  ])('audit %s (%s)', (srn, publicId, expected) => {
    expect(rewriteAuditName({ srn, publicId, lookups })).toEqual(expected);
  });
});
