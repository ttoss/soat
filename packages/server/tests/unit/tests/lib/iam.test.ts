import {
  evaluateCondition,
  type OwnedPolicy,
  type PolicyDocument,
  type PolicyOwner,
  type PolicySets,
  policySetsConcernProject,
  validatePolicyDocument,
} from 'src/lib/iam';
import { extractProjectIdsFromPolicies } from 'src/lib/policyProjectIds';
import { bindPolicyVariables } from 'src/lib/policyVariables';
import { decideOnChain, type SrnLink } from 'src/lib/srnEvaluation';

const allowedOnStore = (document: PolicyDocument, owner: string): boolean => {
  return decideOnChain({
    policies: [{ owner: 'top', document }],
    chain: {
      name: 'srn:project/proj_A/memory_store/mst_1',
      links: [],
      tagBags: [{ owner }],
    },
    action: 'memories:GetMemoryStore',
  }).allowed;
};

describe('IAM', () => {
  describe('validatePolicyDocument', () => {
    test('a document in the deployment vocabulary passes', () => {
      const doc: PolicyDocument = {
        statement: [
          {
            effect: 'Allow',
            action: ['files:GetFile', 'files:*'],
            resource: ['srn:project/proj_ABC/file/*'],
            condition: {
              StringEquals: { 'iam:ResourceTag/env': 'prod' },
            },
          },
        ],
      };
      expect(validatePolicyDocument(doc).valid).toBe(true);
    });

    test.each(['Allow', 'Deny'])(
      'a type the registry does not know is rejected in an %s',
      (effect) => {
        const result = validatePolicyDocument({
          statement: [
            {
              effect,
              action: ['files:GetFile'],
              resource: ['srn:project/proj_123/fiel/*', 'srn:**/file/*'],
            },
          ],
        });
        expect(result.valid).toBe(false);
        expect(result.errors).toHaveLength(1);
        expect(result.errors[0]).toContain("'fiel'");
      }
    );

    test('the retired naturali-engine: resource prefix is rejected', () => {
      const result = validatePolicyDocument({
        statement: [
          {
            effect: 'Allow',
            action: ['files:GetFile'],
            resource: ['naturali-engine:proj_123:file:*'],
          },
        ],
      });
      expect(result.valid).toBe(false);
      expect(result.errors.join('\n')).toContain('srn:');
    });

    test('an action the catalog does not list is rejected', () => {
      const result = validatePolicyDocument({
        statement: [{ effect: 'Deny', action: ['files:NotARealAction'] }],
      });
      expect(result.valid).toBe(false);
      expect(result.errors.join('\n')).toContain('not a known action');
    });

    test('a built-in organization action is known', () => {
      expect(
        validatePolicyDocument({
          statement: [
            { effect: 'Allow', action: ['organizations:ListPolicies'] },
          ],
        }).valid
      ).toBe(true);
    });

    /**
     * A key the platform never supplies is absent from the evaluation
     * context: a typo in a `Deny` would silently stop denying.
     */
    const conditionDoc = (key: string) => {
      return {
        statement: [
          {
            effect: 'Allow',
            action: ['files:GetFile'],
            condition: { StringEquals: { [key]: 'prod' } },
          },
        ],
      };
    };

    test.each([
      'iam:ResourceType',
      'iam:ResourceTag/env',
      'iam:ResourceTag/cost_center',
      'iam:ResourceTag/costCenter',
    ])('the supplied condition key %s passes', (key) => {
      expect(validatePolicyDocument(conditionDoc(key)).valid).toBe(true);
    });

    test.each([
      ['iam:ResourceTags/env', 'a plural typo'],
      ['naturali-engine:resourcetype', 'the wrong case'],
      ['iam:ResourceTag', 'the tag prefix with no tag'],
      ['iam:ResourceTag/', 'an empty tag name'],
      ['naturali-engine:PrincipalTag/team', 'a key no resource supplies'],
      ['env', 'a key outside the namespace'],
    ])('the unknown condition key %s fails (%s)', (key) => {
      const result = validatePolicyDocument(conditionDoc(key));
      expect(result.valid).toBe(false);
      expect(result.errors.join('\n')).toContain(key);
    });
  });

  describe('policy variables', () => {
    const ownedBy = (value: string): PolicyDocument => {
      return {
        statement: [
          {
            effect: 'Allow',
            action: ['memories:GetMemoryStore'],
            condition: { StringEquals: { 'iam:ResourceTag/owner': value } },
          },
        ],
      };
    };

    test('a condition value may name ${iam:ActorId}', () => {
      expect(validatePolicyDocument(ownedBy('${iam:ActorId}')).valid).toBe(
        true
      );
    });

    test('a condition value naming an unknown variable is invalid', () => {
      const result = validatePolicyDocument(
        ownedBy('${naturali-engine:UserId}')
      );
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toContain('${naturali-engine:UserId}');
    });

    test('binding the actor makes the condition compare its id', () => {
      const bound = bindPolicyVariables({
        document: ownedBy('team-${iam:ActorId}'),
        actorId: 'act_1',
      });

      expect(bound.statement[0].condition).toEqual({
        StringEquals: { 'iam:ResourceTag/owner': 'team-act_1' },
      });
      expect(allowedOnStore(bound, 'team-act_1')).toBe(true);
    });

    test('binding keeps a statement with no condition as it is', () => {
      const unconditioned = {
        effect: 'Allow' as const,
        action: ['memories:ListMemoryStores'],
      };
      const document: PolicyDocument = {
        statement: [unconditioned, ...ownedBy('${iam:ActorId}').statement],
      };

      const bound = bindPolicyVariables({ document, actorId: 'act_1' });

      expect(bound.statement[0]).toBe(unconditioned);
      expect(bound.statement[1].condition).toEqual({
        StringEquals: { 'iam:ResourceTag/owner': 'act_1' },
      });
    });

    test('with no actor the variable stays unbound and grants nothing', () => {
      const bound = bindPolicyVariables({
        document: ownedBy('${iam:ActorId}'),
        actorId: null,
      });

      expect(allowedOnStore(bound, '${iam:ActorId}')).toBe(false);
    });
  });

  describe('evaluateCondition', () => {
    test.each([
      ['Allow', false],
      ['Deny', true],
    ] as const)(
      'a variable left unbound in an %s holds: %s, under every operator',
      (effect, holds) => {
        const context = { 'iam:ResourceTag/owner': '${iam:ActorId}' };
        for (const operator of [
          'StringEquals',
          'StringNotEquals',
          'StringLike',
        ] as const) {
          expect(
            evaluateCondition({
              effect,
              condition: {
                [operator]: { 'iam:ResourceTag/owner': '${iam:ActorId}' },
              },
              context,
            })
          ).toBe(holds);
        }
      }
    );

    test('a Deny still compares the keys that bind no variable', () => {
      expect(
        evaluateCondition({
          effect: 'Deny',
          condition: {
            StringEquals: {
              'iam:ResourceTag/owner': '${iam:ActorId}',
              'iam:ResourceTag/env': 'prod',
            },
          },
          context: { 'iam:ResourceTag/env': 'dev' },
        })
      ).toBe(false);
    });
  });

  describe('extractProjectIdsFromPolicies', () => {
    const allowOn = (owner: PolicyOwner, resource?: string[]): OwnedPolicy => {
      return {
        owner,
        document: {
          statement: [{ effect: 'Allow', action: ['files:GetFile'], resource }],
        },
      };
    };

    test('a project policy acts in its project, whatever it names', () => {
      expect(
        extractProjectIdsFromPolicies([
          allowOn({ type: 'project', id: 'proj_A' }, ['srn:project/proj_B']),
          allowOn({ type: 'project', id: 'proj_A' }),
        ])
      ).toEqual(['proj_A']);
    });

    test('an organization policy may act in any of its current projects', () => {
      expect(
        extractProjectIdsFromPolicies([
          allowOn({ type: 'organization', id: 'grp_G' }),
        ])
      ).toBeUndefined();
    });

    test('a top-level policy acts in the projects its patterns name', () => {
      expect(
        extractProjectIdsFromPolicies([
          allowOn('top', [
            'srn:project/proj_A/file/*',
            'srn:project/proj_B',
            'srn:user/usr_1',
          ]),
        ])
      ).toEqual(['proj_A', 'proj_B']);
    });

    test.each([
      '*',
      'srn:project/proj_?',
      'srn:**/file/*',
      'srn:organization/grp_G',
    ])('a top-level %s may act in any project', (pattern) => {
      expect(
        extractProjectIdsFromPolicies([allowOn('top', [pattern])])
      ).toBeUndefined();
    });

    test('a policy with only Deny statements acts nowhere', () => {
      expect(
        extractProjectIdsFromPolicies([
          {
            owner: 'top',
            document: { statement: [{ effect: 'Deny', action: ['*'] }] },
          },
        ])
      ).toEqual([]);
    });
  });

  describe('policySetsConcernProject', () => {
    const TOP: PolicyOwner = 'top';
    const naming = (...projects: string[]): OwnedPolicy[] => {
      return [
        {
          owner: TOP,
          document: {
            statement: [
              {
                effect: 'Allow',
                action: ['files:GetFile'],
                resource: projects.map((p) => {
                  return `srn:project/${p}/file/*`;
                }),
              },
            ],
          },
        },
      ];
    };
    const unrestricted: OwnedPolicy[] = [
      {
        owner: TOP,
        document: {
          statement: [{ effect: 'Allow', action: ['files:GetFile'] }],
        },
      },
    ];

    const concerns = (
      sets: PolicySets,
      projectPublicId: string,
      links: SrnLink[] = []
    ) => {
      return policySetsConcernProject({ sets, projectPublicId, links });
    };

    test('concerns a project every set names', () => {
      const sets = [naming('proj_A', 'proj_B'), naming('proj_B', 'proj_C')];
      expect(concerns(sets, 'proj_B')).toBe(true);
      expect(concerns(sets, 'proj_A')).toBe(false);
    });

    test('an unrestricted set leaves the others to decide', () => {
      const sets = [unrestricted, naming('proj_A')];
      expect(concerns(sets, 'proj_A')).toBe(true);
      expect(concerns(sets, 'proj_B')).toBe(false);
    });

    test('concerns every project when every set is unrestricted', () => {
      expect(concerns([unrestricted, unrestricted], 'proj_A')).toBe(true);
    });

    test('a glob project segment concerns the projects it matches', () => {
      const sets = [naming('proj_A*')];
      expect(concerns(sets, 'proj_AB')).toBe(true);
      expect(concerns(sets, 'proj_B')).toBe(false);
    });

    test('a project policy concerns only its own project', () => {
      const own: OwnedPolicy[] = [
        {
          owner: { type: 'project', id: 'proj_A' },
          document: { statement: [{ effect: 'Allow', action: ['*'] }] },
        },
      ];
      expect(concerns([own], 'proj_A')).toBe(true);
      expect(concerns([own], 'proj_B')).toBe(false);
    });

    test("an organization policy concerns the organization's current projects", () => {
      const group: OwnedPolicy[] = [
        {
          owner: { type: 'organization', id: 'grp_G' },
          document: { statement: [{ effect: 'Allow', action: ['*'] }] },
        },
      ];
      const link = { ancestor: 'srn:organization/grp_G' };
      expect(concerns([group], 'proj_A', [link])).toBe(true);
      expect(concerns([group], 'proj_A')).toBe(false);
    });

    test('a set with only Deny statements concerns no project', () => {
      const denyOnly: OwnedPolicy[] = [
        {
          owner: TOP,
          document: {
            statement: [
              {
                effect: 'Deny',
                action: ['files:GetFile'],
                resource: ['srn:project/proj_A/file/*'],
              },
            ],
          },
        },
      ];
      expect(concerns([denyOnly], 'proj_A')).toBe(false);
    });

    test('no set concerns no project', () => {
      expect(concerns([], 'proj_A')).toBe(false);
    });
  });
});
