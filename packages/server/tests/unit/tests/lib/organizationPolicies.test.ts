/**
 * A pure algorithm: resource patterns × owners. Validation refuses an `Allow`
 * beyond its owner's reach; evaluation then confines it live
 * (`srnEvaluation.test.ts`).
 */
import type { PolicyDocument } from 'src/lib/iam';
import { validateOrganizationPolicyDocument } from 'src/lib/organizationPolicies';
import { findAllowResourcesOutsideReach } from 'src/lib/policyProjectIds';

const allowOn = (resource: string[]): PolicyDocument => {
  return { statement: [{ effect: 'Allow', action: ['*'], resource }] };
};

describe('findAllowResourcesOutsideReach', () => {
  test('an organization policy reaches its own subtree and any project, never another organization', () => {
    expect(
      findAllowResourcesOutsideReach({
        owner: { kind: 'organization', id: 'org_a' },
        document: allowOn([
          '*',
          'srn:organization/org_a/billing',
          'srn:project/*/agent/*',
          'srn:project/proj_in/secret/*',
          'srn:organization/org_b',
          'srn:user/usr_1',
        ]),
      })
    ).toEqual(['srn:organization/org_b', 'srn:user/usr_1']);
  });

  test("a project policy reaches its subtree and another project's shareable resource", () => {
    expect(
      findAllowResourcesOutsideReach({
        owner: { kind: 'project', id: 'proj_a' },
        document: allowOn([
          'srn:project/proj_a',
          'srn:project/proj_a/agent/agt_1',
          'srn:project/proj_b/tool/tol_1',
          'srn:project/proj_b/secret/sec_1',
          'srn:project/*',
        ]),
      })
    ).toEqual(['srn:project/proj_b/secret/sec_1', 'srn:project/*']);
  });

  test('a top-level policy reaches everything; a Deny is never refused', () => {
    expect(
      findAllowResourcesOutsideReach({
        owner: { kind: 'top' },
        document: allowOn(['srn:**/agent/*']),
      })
    ).toEqual([]);
    expect(
      findAllowResourcesOutsideReach({
        owner: { kind: 'project', id: 'proj_a' },
        document: {
          statement: [
            { effect: 'Deny', action: ['*'], resource: ['srn:project/proj_b'] },
          ],
        },
      })
    ).toEqual([]);
  });
});

describe('validateOrganizationPolicyDocument', () => {
  test('names each Allow resource beyond the organization', () => {
    const errors = validateOrganizationPolicyDocument({
      organizationPublicId: 'org_a',
      document: allowOn(['srn:organization/org_b/api_key/*']),
    });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("'srn:organization/org_b/api_key/*'");
  });

  test('accepts a policy on the agents of every project in the organization', () => {
    expect(
      validateOrganizationPolicyDocument({
        organizationPublicId: 'org_a',
        document: allowOn(['srn:project/*/agent/*']),
      })
    ).toEqual([]);
  });
});
