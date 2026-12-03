import {
  evaluateCondition,
  type OwnedPolicy,
  type PolicyDocument,
  type PolicyOwner,
  type PolicySets,
  policySetsConcernProject,
  validatePolicyActions,
  validatePolicyDocument,
} from 'src/lib/iam';
import { extractProjectIdsFromPolicies } from 'src/lib/policyProjectIds';
import { bindPolicyVariables } from 'src/lib/policyVariables';
import { decideOnChain, type SrnLink } from 'src/lib/srnEvaluation';

const allowedOnStore = (document: PolicyDocument, owner: string): boolean => {
  return decideOnChain({
    policies: [{ owner: { kind: 'top' }, document }],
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
    test('valid document with Allow statement passes', () => {
      const doc: PolicyDocument = {
        statement: [
          {
            effect: 'Allow',
            action: ['files:GetFile'],
          },
        ],
      };
      const result = validatePolicyDocument(doc);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    test('valid document with all fields passes', () => {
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
      const result = validatePolicyDocument(doc);
      expect(result.valid).toBe(true);
    });

    test('invalid effect fails', () => {
      const doc = {
        statement: [{ effect: 'Grant', action: ['files:GetFile'] }],
      };
      const result = validatePolicyDocument(doc);
      expect(result.valid).toBe(false);
      expect(
        result.errors.some((e) => {
          return e.includes('effect');
        })
      ).toBe(true);
    });

    test('empty action array fails', () => {
      const doc = { statement: [{ effect: 'Allow', action: [] }] };
      const result = validatePolicyDocument(doc);
      expect(result.valid).toBe(false);
      expect(
        result.errors.some((e) => {
          return e.includes('action');
        })
      ).toBe(true);
    });

    test('invalid action format fails', () => {
      const doc = {
        statement: [{ effect: 'Allow', action: ['invalid-action'] }],
      };
      const result = validatePolicyDocument(doc);
      expect(result.valid).toBe(false);
    });

    test('wildcard * action passes', () => {
      const doc = { statement: [{ effect: 'Allow', action: ['*'] }] };
      const result = validatePolicyDocument(doc);
      expect(result.valid).toBe(true);
    });

    test('module:* action passes', () => {
      const doc = { statement: [{ effect: 'Allow', action: ['files:*'] }] };
      const result = validatePolicyDocument(doc);
      expect(result.valid).toBe(true);
    });

    test('invalid SRN format fails', () => {
      const doc = {
        statement: [
          { effect: 'Allow', action: ['files:GetFile'], resource: ['invalid'] },
        ],
      };
      const result = validatePolicyDocument(doc);
      expect(result.valid).toBe(false);
      expect(
        result.errors.some((e) => {
          return e.includes('resource');
        })
      ).toBe(true);
    });

    test('valid SRN with wildcard passes', () => {
      const doc = {
        statement: [
          {
            effect: 'Allow',
            action: ['files:GetFile'],
            resource: ['srn:project/proj_123/file/*'],
          },
        ],
      };
      const result = validatePolicyDocument(doc);
      expect(result.valid).toBe(true);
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

    test('the retired soat: resource prefix is rejected', () => {
      const doc = {
        statement: [
          {
            effect: 'Allow',
            action: ['files:GetFile'],
            resource: ['soat:proj_123:file:*'],
          },
        ],
      };
      const result = validatePolicyDocument(doc);
      expect(result.valid).toBe(false);
      expect(
        result.errors.some((e) => {
          return e.includes('srn:');
        })
      ).toBe(true);
    });

    test('invalid condition operator fails', () => {
      const doc = {
        statement: [
          {
            effect: 'Allow',
            action: ['files:GetFile'],
            condition: { InvalidOp: { 'soat:tag:env': 'prod' } },
          },
        ],
      };
      const result = validatePolicyDocument(doc);
      expect(result.valid).toBe(false);
      expect(
        result.errors.some((e) => {
          return e.includes('operator');
        })
      ).toBe(true);
    });

    test('condition key not starting with soat: fails', () => {
      const doc = {
        statement: [
          {
            effect: 'Allow',
            action: ['files:GetFile'],
            condition: { StringEquals: { env: 'prod' } },
          },
        ],
      };
      const result = validatePolicyDocument(doc);
      expect(result.valid).toBe(false);
    });

    /**
     * A condition key the platform never supplies is absent from the
     * evaluation context, so the statement it sits on can never match: an
     * `Allow` silently stops granting and a `Deny` silently stops denying.
     * The second is fail-open from a typo, so the key set is checked at
     * authoring time rather than the `soat:` prefix alone.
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

    test.each(['iam:ResourceType', 'iam:ResourceTag/env'])(
      'the supplied condition key %s passes',
      (key) => {
        expect(validatePolicyDocument(conditionDoc(key)).valid).toBe(true);
      }
    );

    test('a tag key is opaque, so any spelling after the slash passes', () => {
      expect(
        validatePolicyDocument(conditionDoc('iam:ResourceTag/cost_center'))
          .valid
      ).toBe(true);
      expect(
        validatePolicyDocument(conditionDoc('iam:ResourceTag/costCenter')).valid
      ).toBe(true);
    });

    test.each([
      ['iam:ResourceTags/env', 'a plural typo'],
      ['soat:resourcetype', 'the wrong case'],
      ['iam:ResourceTag', 'the tag prefix with no tag'],
      ['iam:ResourceTag/', 'an empty tag name'],
      ['soat:PrincipalTag/team', 'a key no resource supplies'],
    ])('the unknown condition key %s fails (%s)', (key) => {
      const result = validatePolicyDocument(conditionDoc(key));
      expect(result.valid).toBe(false);
      expect(result.errors.join('\n')).toContain(key);
    });

    test('the error names the keys a condition may use', () => {
      const result = validatePolicyDocument(
        conditionDoc('iam:ResourceTags/env')
      );
      const message = result.errors.join('\n');
      expect(message).toContain('iam:ResourceType');
      expect(message).toContain('iam:ResourceTag/');
    });

    test('non-object input fails', () => {
      const result = validatePolicyDocument('invalid');
      expect(result.valid).toBe(false);
    });

    test('missing statement array fails', () => {
      const result = validatePolicyDocument({ foo: 'bar' });
      expect(result.valid).toBe(false);
      expect(
        result.errors.some((e) => {
          return e.includes('statement');
        })
      ).toBe(true);
    });

    test('resource present but not an array fails', () => {
      const doc = {
        statement: [
          { effect: 'Allow', action: ['files:GetFile'], resource: 'nope' },
        ],
      };
      const result = validatePolicyDocument(doc);
      expect(result.valid).toBe(false);
      expect(
        result.errors.some((e) => {
          return e.includes('resource');
        })
      ).toBe(true);
    });

    test('empty resource array fails', () => {
      const doc = {
        statement: [
          { effect: 'Allow', action: ['files:GetFile'], resource: [] },
        ],
      };
      const result = validatePolicyDocument(doc);
      expect(result.valid).toBe(false);
      expect(
        result.errors.some((e) => {
          return e.includes('resource');
        })
      ).toBe(true);
    });

    test('condition operator block that is not an object fails', () => {
      const doc = {
        statement: [
          {
            effect: 'Allow',
            action: ['files:GetFile'],
            condition: { StringEquals: 'not-an-object' },
          },
        ],
      };
      const result = validatePolicyDocument(doc);
      expect(result.valid).toBe(false);
      expect(
        result.errors.some((e) => {
          return e.includes('must be an object');
        })
      ).toBe(true);
    });

    test('condition that is an array fails', () => {
      const doc = {
        statement: [
          {
            effect: 'Allow',
            action: ['files:GetFile'],
            condition: ['not-an-object'],
          },
        ],
      };
      const result = validatePolicyDocument(doc);
      expect(result.valid).toBe(false);
      expect(
        result.errors.some((e) => {
          return e.includes('condition');
        })
      ).toBe(true);
    });

    test('statement entry that is not an object fails', () => {
      const doc = { statement: ['not-an-object', null] };
      const result = validatePolicyDocument(doc);
      expect(result.valid).toBe(false);
      expect(
        result.errors.some((e) => {
          return e.includes('must be an object');
        })
      ).toBe(true);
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
      const result = validatePolicyDocument(ownedBy('${soat:UserId}'));
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toContain('${soat:UserId}');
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

  describe('validatePolicyActions', () => {
    test('non-object document is treated as valid (no actions to check)', () => {
      expect(validatePolicyActions(null).valid).toBe(true);
      expect(validatePolicyActions([]).valid).toBe(true);
    });

    test('document without a statement array is valid', () => {
      expect(validatePolicyActions({ foo: 'bar' }).valid).toBe(true);
    });

    test('statement entry that is not an object is skipped', () => {
      const result = validatePolicyActions({ statement: ['nope', null] });
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    test('statement with a non-array action is skipped', () => {
      const result = validatePolicyActions({
        statement: [{ effect: 'Allow', action: 'files:GetFile' }],
      });
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    test('unknown action produces an error', () => {
      const result = validatePolicyActions({
        statement: [{ effect: 'Allow', action: ['files:NotARealAction'] }],
      });
      expect(result.valid).toBe(false);
      expect(
        result.errors.some((e) => {
          return e.includes('not a known action');
        })
      ).toBe(true);
    });

    test('known action passes', () => {
      const result = validatePolicyActions({
        statement: [{ effect: 'Allow', action: ['*'] }],
      });
      expect(result.valid).toBe(true);
    });
  });

  describe('evaluateCondition', () => {
    test('StringEquals passes when values match', () => {
      expect(
        evaluateCondition({
          condition: { StringEquals: { 'iam:ResourceTag/env': 'prod' } },
          context: { 'iam:ResourceTag/env': 'prod' },
          effect: 'Allow',
        })
      ).toBe(true);
    });

    test('StringEquals fails when values differ', () => {
      expect(
        evaluateCondition({
          condition: { StringEquals: { 'iam:ResourceTag/env': 'prod' } },
          context: { 'iam:ResourceTag/env': 'dev' },
          effect: 'Allow',
        })
      ).toBe(false);
    });

    test('StringNotEquals passes when values differ', () => {
      expect(
        evaluateCondition({
          condition: { StringNotEquals: { 'iam:ResourceTag/env': 'prod' } },
          context: { 'iam:ResourceTag/env': 'dev' },
          effect: 'Allow',
        })
      ).toBe(true);
    });

    test('StringLike with glob matches', () => {
      expect(
        evaluateCondition({
          condition: { StringLike: { 'iam:ResourceTag/env': 'prod*' } },
          context: { 'iam:ResourceTag/env': 'production' },
          effect: 'Allow',
        })
      ).toBe(true);
    });

    test('multiple operators require all to pass (AND logic)', () => {
      expect(
        evaluateCondition({
          condition: {
            StringEquals: { 'iam:ResourceTag/env': 'prod' },
            StringNotEquals: { 'iam:ResourceTag/region': 'us-east-1' },
          },
          context: {
            'iam:ResourceTag/env': 'prod',
            'iam:ResourceTag/region': 'eu-west-1',
          },
          effect: 'Allow',
        })
      ).toBe(true);

      expect(
        evaluateCondition({
          condition: {
            StringEquals: { 'iam:ResourceTag/env': 'prod' },
            StringNotEquals: { 'iam:ResourceTag/region': 'us-east-1' },
          },
          context: {
            'iam:ResourceTag/env': 'prod',
            'iam:ResourceTag/region': 'us-east-1',
          },
          effect: 'Allow',
        })
      ).toBe(false);
    });

    test('StringLike with a missing context key compares against empty string', () => {
      // actual is undefined → falls back to '' inside evaluateConditionForKey
      expect(
        evaluateCondition({
          condition: { StringLike: { 'iam:ResourceTag/env': '*' } },
          context: {},
          effect: 'Allow',
        })
      ).toBe(true);
      expect(
        evaluateCondition({
          condition: { StringLike: { 'iam:ResourceTag/env': 'prod*' } },
          context: {},
          effect: 'Allow',
        })
      ).toBe(false);
    });

    test('a falsy operator block is skipped', () => {
      expect(
        evaluateCondition({
          // StringEquals block is undefined → the loop continues past it
          condition: { StringEquals: undefined },
          context: {},
          effect: 'Allow',
        })
      ).toBe(true);
    });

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

    test('an absent action key denies in a Deny and grants nothing in an Allow', () => {
      const condition = { StringNotEquals: { 'tasks:Transition': 'close' } };
      expect(
        evaluateCondition({ condition, context: {}, effect: 'Deny' })
      ).toBe(true);
      expect(
        evaluateCondition({ condition, context: {}, effect: 'Allow' })
      ).toBe(false);
      expect(
        evaluateCondition({
          condition,
          context: { 'tasks:Transition': 'start' },
          effect: 'Allow',
        })
      ).toBe(true);
    });

    test('an unrecognized operator is treated as a pass', () => {
      expect(
        evaluateCondition({
          // Unknown operators fall through evaluateConditionForKey to `true`.
          condition: {
            DateGreaterThan: { 'iam:ResourceTag/env': 'prod' },
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any,
          context: { 'iam:ResourceTag/env': 'dev' },
          effect: 'Allow',
        })
      ).toBe(true);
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
          allowOn({ kind: 'project', id: 'proj_A' }, ['srn:project/proj_B']),
          allowOn({ kind: 'project', id: 'proj_A' }),
        ])
      ).toEqual(['proj_A']);
    });

    test('an organization policy may act in any of its current projects', () => {
      expect(
        extractProjectIdsFromPolicies([
          allowOn({ kind: 'organization', id: 'grp_G' }),
        ])
      ).toBeUndefined();
    });

    test('a top-level policy acts in the projects its patterns name', () => {
      expect(
        extractProjectIdsFromPolicies([
          allowOn({ kind: 'top' }, [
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
        extractProjectIdsFromPolicies([allowOn({ kind: 'top' }, [pattern])])
      ).toBeUndefined();
    });

    test('a policy with only Deny statements acts nowhere', () => {
      expect(
        extractProjectIdsFromPolicies([
          {
            owner: { kind: 'top' },
            document: { statement: [{ effect: 'Deny', action: ['*'] }] },
          },
        ])
      ).toEqual([]);
    });
  });

  describe('policySetsConcernProject', () => {
    const TOP: PolicyOwner = { kind: 'top' };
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
          owner: { kind: 'project', id: 'proj_A' },
          document: { statement: [{ effect: 'Allow', action: ['*'] }] },
        },
      ];
      expect(concerns([own], 'proj_A')).toBe(true);
      expect(concerns([own], 'proj_B')).toBe(false);
    });

    test("an organization policy concerns the organization's current projects", () => {
      const group: OwnedPolicy[] = [
        {
          owner: { kind: 'organization', id: 'grp_G' },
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
