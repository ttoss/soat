import { globCovers, globOverlaps } from 'src/lib/globUnits';
import type { OwnedPolicy, PolicyDocument, PolicyOwner } from 'src/lib/iam';
import { findUncoveredGrants } from 'src/lib/policyGrantCoverage';

const allow = (
  action: string[],
  resource?: string[],
  condition?: PolicyDocument['statement'][number]['condition']
): PolicyDocument => {
  return {
    statement: [
      {
        effect: 'Allow',
        action,
        ...(resource ? { resource } : {}),
        ...(condition ? { condition } : {}),
      },
    ],
  };
};

const PROJECT_A: PolicyOwner = { kind: 'project', id: 'proj_a' };

const uncovered = (args: {
  writer: PolicyDocument[][];
  granted: PolicyDocument;
  grantedOwner?: PolicyOwner;
  writerOwner?: PolicyOwner;
  projectPublicId?: string;
  members?: Map<string, string[]>;
}) => {
  return findUncoveredGrants({
    writerSets: args.writer.map((set) => {
      return set.map((document): OwnedPolicy => {
        return { owner: args.writerOwner ?? PROJECT_A, document };
      });
    }),
    policies: [
      {
        policyId: 'pol_x',
        owner: args.grantedOwner ?? PROJECT_A,
        document: args.granted,
      },
    ],
    projectPublicId: args.projectPublicId ?? 'proj_a',
    members: args.members ?? new Map(),
  });
};

describe('policyGrantCoverage', () => {
  describe('globCovers', () => {
    test.each([
      ['*', 'agents:GetAgent', true],
      ['agents:*', 'agents:GetAgent', true],
      ['agents:*', 'agents:*', true],
      ['agents:GetAgent', 'agents:*', false],
      ['agents:*', '*', false],
      ['a?', 'a*', false],
      ['a*', 'a?', true],
      ['a?', 'ab', true],
    ])('%s covers %s: %s', (outer, inner, expected) => {
      expect(globCovers({ outer, inner })).toBe(expected);
    });
  });

  describe('globOverlaps', () => {
    test.each([
      ['agents:DeleteAgent', 'agents:*', true],
      ['agents:DeleteAgent', 'chats:*', false],
      ['agents:Get?', 'agents:*', true],
      ['agents:Get?', 'chats:*', false],
      ['*', 'anything', true],
    ])('%s overlaps %s: %s', (a, b, expected) => {
      expect(globOverlaps({ a, b })).toBe(expected);
    });
  });

  describe('findUncoveredGrants', () => {
    test('an admin wildcard covers any grant', () => {
      expect(
        uncovered({
          writer: [[allow(['*'], ['*'])]],
          granted: allow(['*']),
        })
      ).toEqual([]);
    });

    test('a narrower writer does not cover a module wildcard', () => {
      expect(
        uncovered({
          writer: [[allow(['agents:GetAgent', 'agents:ListAgents'])]],
          granted: allow(['agents:*']),
        })
      ).toEqual([
        {
          policy_id: 'pol_x',
          statement: 0,
          action: 'agents:*',
          resource: 'srn:project/proj_a',
        },
      ]);
    });

    test('a grant on `*` is read as the trigger project', () => {
      expect(
        uncovered({
          writer: [[allow(['agents:GetAgent'], ['srn:project/proj_a'])]],
          granted: allow(['agents:GetAgent']),
        })
      ).toEqual([]);
    });

    test('a grant naming another project is out of reach and ignored', () => {
      expect(
        uncovered({
          writer: [[allow(['agents:GetAgent'], ['srn:project/proj_a'])]],
          granted: allow(['agents:*'], ['srn:project/proj_b']),
        })
      ).toEqual([]);
    });

    test('a writer resource narrower than the grant does not cover it', () => {
      expect(
        uncovered({
          writer: [
            [allow(['agents:GetAgent'], ['srn:project/proj_a/agent/agt_1'])],
          ],
          granted: allow(['agents:GetAgent']),
        })
      ).toHaveLength(1);
    });

    test('a writer Deny overlapping the grant leaves it uncovered', () => {
      const writer: PolicyDocument = {
        statement: [
          { effect: 'Allow', action: ['agents:*'] },
          {
            effect: 'Deny',
            action: ['agents:DeleteAgent'],
            resource: ['srn:project/proj_a/agent/agt_1'],
          },
        ],
      };
      expect(
        uncovered({ writer: [[writer]], granted: allow(['agents:*']) })
      ).toHaveLength(1);
    });

    test('every policy set of the writer must cover the grant', () => {
      expect(
        uncovered({
          writer: [[allow(['*'])], [allow(['triggers:ListTriggers'])]],
          granted: allow(['agents:GetAgent']),
        })
      ).toHaveLength(1);
    });

    test('a writer with no policy set covers nothing', () => {
      expect(
        uncovered({ writer: [], granted: allow(['agents:GetAgent']) })
      ).toHaveLength(1);
    });

    test('a conditioned writer Allow covers only the same condition', () => {
      const condition = { StringEquals: { 'iam:ResourceTag/team': 'red' } };
      const writer = [[allow(['agents:GetAgent'], undefined, condition)]];
      expect(
        uncovered({
          writer,
          granted: allow(['agents:GetAgent'], undefined, condition),
        })
      ).toEqual([]);
      expect(
        uncovered({ writer, granted: allow(['agents:GetAgent']) })
      ).toHaveLength(1);
    });

    test('Deny statements in the granted policy need no cover', () => {
      expect(
        uncovered({
          writer: [[allow(['agents:GetAgent'])]],
          granted: {
            statement: [
              { effect: 'Allow', action: ['agents:GetAgent'] },
              { effect: 'Deny', action: ['*'] },
            ],
          },
        })
      ).toEqual([]);
    });

    test("a writer's Allow acts only within its owner's reach", () => {
      expect(
        uncovered({
          writer: [[allow(['*'])]],
          writerOwner: { kind: 'project', id: 'proj_b' },
          granted: allow(['agents:GetAgent']),
        })
      ).toHaveLength(1);
    });

    test('an organization grant reaches the members it has when written', () => {
      const members = new Map([['grp_g', ['proj_a', 'proj_c']]]);
      expect(
        uncovered({
          writer: [[allow(['agents:*'], ['srn:project/proj_a'])]],
          writerOwner: { kind: 'top' },
          granted: allow(['agents:GetAgent'], ['srn:project/*/agent/*']),
          grantedOwner: { kind: 'organization', id: 'grp_g' },
          projectPublicId: '*',
          members,
        })
      ).toEqual([
        {
          policy_id: 'pol_x',
          statement: 0,
          action: 'agents:GetAgent',
          resource: 'srn:project/proj_c/agent/*',
        },
      ]);
    });

    test("an organization writer holds its members' resources", () => {
      expect(
        uncovered({
          writer: [[allow(['agents:*'])]],
          writerOwner: { kind: 'organization', id: 'grp_g' },
          granted: allow(['agents:GetAgent'], ['srn:project/proj_a/agent/*']),
          members: new Map([['grp_g', ['proj_a']]]),
        })
      ).toEqual([]);
    });
  });
});
