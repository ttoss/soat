import type { OwnedPolicy } from 'src/lib/iam';
import { createPolicySetsIsAllowed } from 'src/lib/permissions';

/**
 * Direct tests for the authorizer every project authorization in the codebase
 * funnels through. It is the security-critical decision point and the only
 * place that can give "the route resolved no project" a single, safe outcome
 * for every module at once — and no entry point can produce that input on
 * purpose, which is why it is covered here rather than through REST.
 *
 * The input arises when a lib mapper hands a permission check an object whose
 * `project_id` is absent (a camelCase twin holds the value) or empty (an
 * association the query forgot to `include`). Both are undetectable by types:
 * `projectPublicId: string` is satisfied by a `!`-asserted `undefined`.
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
      owner: { kind: 'top' },
      document: { statement: [{ effect: 'Allow', action: ['*'] }] },
    },
  ];

  describe.each([
    ['pinned to a project', 'prj_any'],
    ['bound to no project', undefined],
  ])('a credential %s', (_label, pinned) => {
    const isAllowed = createPolicySetsIsAllowed({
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

describe('project authorizer names the set that refused', () => {
  const allow = (action: string): OwnedPolicy[] => {
    return [
      {
        owner: { kind: 'project', id: 'prj_any' },
        document: { statement: [{ effect: 'Allow', action: [action] }] },
      },
    ];
  };
  const key = { type: 'api_key', id: 'key_any' } as const;
  const bound = { type: 'iam_token', id: 'jti_any' } as const;
  const isAllowed = createPolicySetsIsAllowed({
    projectPublicId: 'prj_any',
    getSets: async () => {
      return [
        { principal: key, sets: [allow('documents:*')] },
        { principal: bound, sets: [allow('documents:GetDocument')] },
      ];
    },
    loadLinks: async () => {
      return [];
    },
  });
  const resource = 'srn:project/prj_any/document/doc_any';

  test('names the bound where only the bound refuses', async () => {
    await isAllowed({
      projectPublicId: 'prj_any',
      action: 'documents:DeleteDocument',
      resource,
    });

    expect(
      isAllowed.refusedBy({ action: 'documents:DeleteDocument', resource })
    ).toEqual({ principal: bound, denial: null });
  });

  test('names the first refusing set where both refuse', async () => {
    await isAllowed({ projectPublicId: 'prj_any', action: 'tools:GetTool' });

    expect(
      isAllowed.refusedBy({ action: 'tools:GetTool', resource: null })
    ).toEqual({ principal: key, denial: null });
  });

  test('names none for a refusal by the project scope', async () => {
    await isAllowed({
      projectPublicId: 'prj_other',
      action: 'agents:GetAgent',
    });

    expect(
      isAllowed.refusedBy({ action: 'agents:GetAgent', resource: null })
    ).toBeUndefined();
  });
});

describe('project authorizer decides on the chain', () => {
  const groupPolicy: OwnedPolicy[] = [
    {
      owner: { kind: 'organization', id: 'grp_g' },
      document: {
        statement: [
          {
            effect: 'Allow',
            action: ['agents:*'],
            resource: ['srn:project/*/agent/*'],
          },
        ],
      },
    },
  ];
  const authorizer = (links: { ancestor: string }[]) => {
    return createPolicySetsIsAllowed({
      getSets: async () => {
        return [
          { principal: { type: 'user', id: 'usr_any' }, sets: [groupPolicy] },
        ];
      },
      loadLinks: async () => {
        return links;
      },
    });
  };

  test("an organization policy reaches an agent of the organization's current project", async () => {
    await expect(
      authorizer([{ ancestor: 'srn:organization/grp_g' }])({
        projectPublicId: 'prj_a',
        action: 'agents:GetAgent',
        resource: 'srn:project/prj_a/agent/agt_1',
      })
    ).resolves.toBe(true);
  });

  test('stops once the project leaves the organization', async () => {
    await expect(
      authorizer([])({
        projectPublicId: 'prj_a',
        action: 'agents:GetAgent',
        resource: 'srn:project/prj_a/agent/agt_1',
      })
    ).resolves.toBe(false);
  });

  test('a check naming no resource is decided on the project', async () => {
    const own: OwnedPolicy[] = [
      {
        owner: { kind: 'project', id: 'prj_a' },
        document: {
          statement: [
            { effect: 'Allow', action: ['*'], resource: ['srn:project/prj_a'] },
          ],
        },
      },
    ];
    const isAllowed = createPolicySetsIsAllowed({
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

  test('one tag bag per tagged node must each allow', async () => {
    const tagDeny: OwnedPolicy[] = [
      {
        owner: { kind: 'project', id: 'prj_a' },
        document: {
          statement: [
            { effect: 'Allow', action: ['*'] },
            {
              effect: 'Deny',
              action: ['*'],
              condition: { StringEquals: { 'iam:ResourceTag/secret': 'yes' } },
            },
          ],
        },
      },
    ];
    const isAllowed = createPolicySetsIsAllowed({
      getSets: async () => {
        return [
          { principal: { type: 'user', id: 'usr_any' }, sets: [tagDeny] },
        ];
      },
      loadLinks: async () => {
        return [];
      },
    });
    const check = {
      projectPublicId: 'prj_a',
      action: 'memories:GetMemory',
      resource: 'srn:project/prj_a/memory_store/mst_1/memory/mem_1',
    };
    await expect(
      isAllowed({ ...check, tagBags: [{ secret: 'yes' }, {}] })
    ).resolves.toBe(false);
    await expect(
      isAllowed({ ...check, tagBags: [{ secret: 'no' }, {}] })
    ).resolves.toBe(true);
  });
});

describe('project authorizer reaches a shared resource through its share link', () => {
  const sharedTool = 'srn:project/prj_pub/tool/tol_1';
  const shareLink = {
    ancestor: 'srn:project/prj_g',
    actions: ['tools:CallTool', 'tools:GetTool'],
  };
  const authorizer = (args: {
    statement: OwnedPolicy['document']['statement'];
    links: { ancestor: string; actions?: readonly string[] }[];
  }) => {
    const policies: OwnedPolicy[] = [
      {
        owner: { kind: 'project', id: 'prj_g' },
        document: { statement: args.statement },
      },
    ];
    return createPolicySetsIsAllowed({
      getSets: async () => {
        return [
          { principal: { type: 'user', id: 'usr_any' }, sets: [policies] },
        ];
      },
      loadLinks: async ({ name, actingProjectPublicId }) => {
        return name === sharedTool && actingProjectPublicId === 'prj_g'
          ? args.links
          : [];
      },
    });
  };
  const check = (action: string) => {
    return { projectPublicId: 'prj_g', action, resource: sharedTool };
  };

  test("an Allow on another project's tool is refused without a share", async () => {
    const isAllowed = authorizer({
      statement: [
        { effect: 'Allow', action: ['tools:*'], resource: [sharedTool] },
      ],
      links: [],
    });
    await expect(isAllowed(check('tools:CallTool'))).resolves.toBe(false);
  });

  test("with a share it grants only the type's link actions", async () => {
    const isAllowed = authorizer({
      statement: [
        { effect: 'Allow', action: ['tools:*'], resource: [sharedTool] },
      ],
      links: [shareLink],
    });
    await expect(isAllowed(check('tools:CallTool'))).resolves.toBe(true);
    await expect(isAllowed(check('tools:UpdateTool'))).resolves.toBe(false);
  });

  test("a grantee's Allow tools:* calls and reads the shared tool and cannot update it", async () => {
    const isAllowed = authorizer({
      statement: [{ effect: 'Allow', action: ['tools:*'] }],
      links: [shareLink],
    });
    await expect(isAllowed(check('tools:CallTool'))).resolves.toBe(true);
    await expect(isAllowed(check('tools:GetTool'))).resolves.toBe(true);
    await expect(isAllowed(check('tools:UpdateTool'))).resolves.toBe(false);
  });

  test("a Deny naming the shared tool by the publisher's name denies its use", async () => {
    const isAllowed = authorizer({
      statement: [
        { effect: 'Allow', action: ['tools:*'] },
        { effect: 'Deny', action: ['tools:CallTool'], resource: [sharedTool] },
      ],
      links: [shareLink],
    });
    await expect(isAllowed(check('tools:CallTool'))).resolves.toBe(false);
    await expect(isAllowed(check('tools:GetTool'))).resolves.toBe(true);
  });

  test('the link is loaded for the acting project only', async () => {
    const isAllowed = authorizer({
      statement: [{ effect: 'Allow', action: ['tools:*'] }],
      links: [shareLink],
    });
    await expect(
      isAllowed({ ...check('tools:CallTool'), projectPublicId: 'prj_other' })
    ).resolves.toBe(false);
  });
});
