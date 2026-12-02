import { Op } from '@ttoss/postgresdb';
import type { OwnedPolicy } from 'src/lib/iam';
import {
  compilePolicy,
  registerResourceFieldMap,
} from 'src/lib/policyCompiler';
import { compileAcrossPolicySets } from 'src/lib/scopePolicySets';

registerResourceFieldMap({
  resourceType: 'read_policy_resource',
  publicIdColumn: { column: 'publicId' },
  pathColumn: { column: 'path' },
  tagsColumn: { column: 'tags' },
});

const ACTION = 'documents:ListDocuments';

const allowAll: OwnedPolicy = {
  owner: { kind: 'top' },
  document: {
    statement: [{ effect: 'Allow', action: [ACTION], resource: ['*'] }],
  },
};

const denyPrivate: OwnedPolicy = {
  owner: { kind: 'top' },
  document: {
    statement: [
      { effect: 'Allow', action: [ACTION], resource: ['*'] },
      {
        effect: 'Deny',
        action: [ACTION],
        resource: ['srn:project/proj_b/path/private/*'],
      },
    ],
  },
};

const compile = (
  policySets: Parameters<typeof compileAcrossPolicySets>[0]['policySets']
) => {
  return compileAcrossPolicySets({
    policySets,
    action: ACTION,
    resourceType: 'read_policy_resource',
  });
};

describe('compileAcrossPolicySets', () => {
  test('no policy set leaves the read unrestricted', () => {
    expect(compile([])).toEqual({ where: {}, hasAccess: true });
  });

  test('one set without access denies the whole read', () => {
    expect(
      compile([
        { projectPublicId: 'proj_a', links: [], policies: [[allowAll]] },
        { projectPublicId: 'proj_b', links: [], policies: [] },
      ])
    ).toEqual({ where: {}, hasAccess: false });
  });

  test('distinct sets require every row to pass each set', () => {
    const denyWhere = compilePolicy({
      policies: [[denyPrivate]],
      action: ACTION,
      resourceType: 'read_policy_resource',
      projectPublicId: 'proj_b',
      links: [],
    }).where;

    const result = compile([
      { projectPublicId: 'proj_a', links: [], policies: [[allowAll]] },
      { projectPublicId: 'proj_b', links: [], policies: [[denyPrivate]] },
    ]);

    expect(result.hasAccess).toBe(true);
    expect(result.where).toEqual({ [Op.and]: [{}, denyWhere] });
  });

  test("an owner set's Deny holds though the key set allows the row", () => {
    const denyWhere = compilePolicy({
      policies: [[denyPrivate]],
      action: ACTION,
      resourceType: 'read_policy_resource',
      projectPublicId: 'proj_b',
      links: [],
    }).where;

    const result = compile([
      {
        projectPublicId: 'proj_b',
        links: [],
        policies: [[denyPrivate], [allowAll]],
      },
    ]);

    expect(result.hasAccess).toBe(true);
    expect(result.where).toEqual(denyWhere);
  });
});
