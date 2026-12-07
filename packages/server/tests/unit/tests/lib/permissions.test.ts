import type { DeniedPrincipal } from 'src/lib/authorizationDenial';
import type { OwnedPolicy } from 'src/lib/iam';
import { createPolicySetsIsAllowed } from 'src/lib/permissions';

const CREDENTIAL: DeniedPrincipal = { type: 'api_key', id: 'key_any' };

/**
 * The project guards and wiring naturali engine puts around `@ttoss/iam`'s authorizer;
 * the decision itself is the library's. No entry point can produce a check
 * naming no project on purpose, so it is covered here rather than through REST.
 */
describe('project authorizer rejects a check that names no project', () => {
  const cases: [string, string][] = [
    ['empty string', ''],
    // `doc.project_id!` on an object missing the field.
    ['undefined', undefined as unknown as string],
  ];

  // An admin's set — the most permissive there is, so a denial here can only
  // come from the missing project.
  const ADMIN: OwnedPolicy[] = [
    {
      owner: 'top',
      document: { statement: [{ effect: 'Allow', action: ['*'] }] },
    },
  ];

  describe.each([
    ['pinned to a project', 'prj_any'],
    ['bound to no project', undefined],
  ])('a credential %s', (_label, pinned) => {
    const isAllowed = createPolicySetsIsAllowed({
      principal: CREDENTIAL,
      projectPublicId: pinned,
      getSets: async () => {
        return [{ principal: { type: 'user', id: 'usr_any' }, sets: [ADMIN] }];
      },
      loadLinks: async () => {
        return [];
      },
    });

    test.each(cases)('denies with an %s project id', async (_case, value) => {
      await expect(
        isAllowed({ projectPublicId: value, action: 'documents:GetDocument' })
      ).resolves.toBe(false);
    });

    test('allows when the project is named', async () => {
      await expect(
        isAllowed({
          projectPublicId: 'prj_any',
          action: 'documents:GetDocument',
        })
      ).resolves.toBe(true);
    });
  });
});

const allowAll = (owner: OwnedPolicy['owner']): OwnedPolicy[] => {
  return [
    { owner, document: { statement: [{ effect: 'Allow', action: ['*'] }] } },
  ];
};

describe('project authorizer guards the project scope', () => {
  test('a refusal by the project scope names the credential with no denial', async () => {
    const isAllowed = createPolicySetsIsAllowed({
      principal: CREDENTIAL,
      projectPublicId: 'prj_any',
      getSets: async () => {
        return [
          {
            principal: { type: 'api_key', id: 'key_any' },
            sets: [allowAll({ type: 'project', id: 'prj_any' })],
          },
        ];
      },
      loadLinks: async () => {
        return [];
      },
    });

    await expect(
      isAllowed({ projectPublicId: 'prj_other', action: 'agents:GetAgent' })
    ).resolves.toBe(false);
    expect(
      isAllowed.refusedBy({ action: 'agents:GetAgent', resource: null })
    ).toEqual({ principal: CREDENTIAL, denial: null });
  });

  test('a check naming no resource is decided on the project', async () => {
    const own: OwnedPolicy[] = [
      {
        owner: { type: 'project', id: 'prj_a' },
        document: {
          statement: [
            { effect: 'Allow', action: ['*'], resource: ['srn:project/prj_a'] },
          ],
        },
      },
    ];
    const isAllowed = createPolicySetsIsAllowed({
      principal: CREDENTIAL,
      getSets: async () => {
        return [{ principal: { type: 'user', id: 'usr_any' }, sets: [own] }];
      },
      loadLinks: async () => {
        return [];
      },
    });
    await expect(
      isAllowed({ projectPublicId: 'prj_a', action: 'projects:GetProject' })
    ).resolves.toBe(true);
    await expect(
      isAllowed({ projectPublicId: 'prj_b', action: 'projects:GetProject' })
    ).resolves.toBe(false);
  });
});

describe('project authorizer loads links for the acting project', () => {
  const sharedTool = 'srn:project/prj_pub/tool/tol_1';
  const isAllowed = createPolicySetsIsAllowed({
    principal: CREDENTIAL,
    getSets: async () => {
      return [
        {
          principal: { type: 'user', id: 'usr_any' },
          sets: [allowAll({ type: 'project', id: 'prj_g' })],
        },
      ];
    },
    loadLinks: async ({ name, actingProjectPublicId, via }) => {
      return name === sharedTool &&
        actingProjectPublicId === 'prj_g' &&
        via === undefined
        ? [{ ancestor: 'srn:project/prj_g', actions: ['tools:CallTool'] }]
        : [];
    },
  });
  const check = { action: 'tools:CallTool', resource: sharedTool };

  test('reaches a shared resource through the acting project', async () => {
    await expect(
      isAllowed({ ...check, projectPublicId: 'prj_g' })
    ).resolves.toBe(true);
  });

  test('loads no link for another project', async () => {
    await expect(
      isAllowed({ ...check, projectPublicId: 'prj_other' })
    ).resolves.toBe(false);
  });
});
