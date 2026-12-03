import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { authenticatedTestClient, testClient } from '../../testClient';

describe('policies of an organization', () => {
  let adminToken: string;
  let ownerToken: string;
  let ownerId: string;
  let noPermToken: string;
  let projectId: string;
  let otherProjectId: string;
  let organizationId: string;
  let otherOrganizationId: string;

  const admin = () => {
    return authenticatedTestClient(adminToken);
  };

  const createGroupPolicy = (args: {
    token?: string;
    document: unknown;
    organizationId?: string;
    projectId?: string;
  }) => {
    return authenticatedTestClient(args.token ?? ownerToken)
      .post('/api/v1/policies')
      .send({
        organization_id: args.organizationId ?? organizationId,
        ...(args.projectId ? { project_id: args.projectId } : {}),
        document: args.document,
      });
  };

  const groupPolicy = async (document: unknown, token?: string) => {
    const res = await createGroupPolicy({ document, token });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const check = async (token: string, action: string, resource: string) => {
    const res = await authenticatedTestClient(token)
      .post('/api/v1/iam/check')
      .send({ action, resource });
    expect(res.status).toBe(200);
    return res.body.allowed as boolean;
  };

  const groupSrn = (type?: string) => {
    return type
      ? `srn:organization/${organizationId}/${type}`
      : `srn:organization/${organizationId}`;
  };

  const mintKey = async (body: Record<string, unknown>, token = ownerToken) => {
    return authenticatedTestClient(token)
      .post('/api/v1/api-keys')
      .send({ name: 'organization key', ...body });
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'grouppolicies',
      policyActions: ['secrets:*', 'iam:*', 'policies:*'],
      createOtherProject: true,
    });
    adminToken = setup.adminToken;
    ownerToken = setup.userToken;
    ownerId = setup.userId;
    noPermToken = setup.noPermToken!;
    projectId = setup.projectId;
    otherProjectId = setup.otherProjectId!;
    const group = await admin()
      .post('/api/v1/organizations')
      .send({ name: 'Acme', owner_id: ownerId });
    organizationId = group.body.id;
    await admin().put(
      `/api/v1/organizations/${organizationId}/projects/${projectId}`
    );
    const other = await admin()
      .post('/api/v1/organizations')
      .send({ name: 'Other', owner_id: ownerId });
    otherOrganizationId = other.body.id;
  });

  describe('POST /api/v1/policies with organization_id', () => {
    test('401 without a credential', async () => {
      const res = await testClient.post('/api/v1/policies').send({
        organization_id: organizationId,
        document: { statement: [{ effect: 'Allow', action: ['*'] }] },
      });
      expect(res.status).toBe(401);
    });

    test('the owner creates one, belonging to the organization', async () => {
      const res = await createGroupPolicy({
        document: {
          statement: [
            { effect: 'Allow', action: ['secrets:ListSecrets'] },
            {
              effect: 'Allow',
              action: ['organizations:GetOrganization'],
              resource: [groupSrn()],
            },
          ],
        },
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        project_id: null,
        organization_id: organizationId,
      });
    });

    test('the owner holds organizations:CreatePolicy on the organization policies', async () => {
      expect(
        await check(
          ownerToken,
          'organizations:CreatePolicy',
          groupSrn('policy')
        )
      ).toBe(true);
      expect(
        await check(
          noPermToken,
          'organizations:CreatePolicy',
          groupSrn('policy')
        )
      ).toBe(false);
    });

    test('404 for anyone who may not read the organization', async () => {
      const res = await createGroupPolicy({
        token: noPermToken,
        document: { statement: [{ effect: 'Allow', action: ['*'] }] },
      });
      expect(res.status).toBe(404);
    });

    test('403 when an organization policy denies CreatePolicy to its owner', async () => {
      const deny = await groupPolicy({
        statement: [
          { effect: 'Allow', action: ['*'] },
          { effect: 'Deny', action: ['organizations:CreatePolicy'] },
        ],
      });
      const { key } = (
        await mintKey({ organization_id: organizationId, policy_ids: [deny] })
      ).body;
      const res = await createGroupPolicy({
        token: key,
        document: { statement: [{ effect: 'Allow', action: ['*'] }] },
      });
      expect(res.status).toBe(403);
    });

    test('400 naming both project_id and organization_id', async () => {
      const res = await createGroupPolicy({
        projectId,
        document: { statement: [{ effect: 'Allow', action: ['*'] }] },
      });
      expect(res.status).toBe(400);
    });

    test('an Allow on `*` or on project names is within reach, read live', async () => {
      for (const resource of [
        '*',
        `srn:project/${otherProjectId}/secret`,
        'srn:project/*/secret',
      ]) {
        const res = await createGroupPolicy({
          document: {
            statement: [
              { effect: 'Allow', action: ['secrets:*'], resource: [resource] },
            ],
          },
        });
        expect(res.status).toBe(201);
      }
    });

    test('400 for an Allow resource outside the organization', async () => {
      for (const resource of [
        `srn:organization/${otherOrganizationId}`,
        `srn:organization/${otherOrganizationId}/policy`,
        'srn:user',
      ]) {
        const res = await createGroupPolicy({
          document: {
            statement: [
              { effect: 'Allow', action: ['secrets:*'], resource: [resource] },
            ],
          },
        });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_FAILED');
      }
    });

    test("the organization's own resources and its projects' are inside", async () => {
      const res = await createGroupPolicy({
        document: {
          statement: [
            {
              effect: 'Allow',
              action: ['secrets:*', 'organizations:GetUsage'],
              resource: [`srn:project/${projectId}/secret`, groupSrn('usage')],
            },
          ],
        },
      });
      expect(res.status).toBe(201);
    });

    test('a project-scoped key creates none', async () => {
      const { key } = (await mintKey({ project_id: projectId })).body;
      const res = await createGroupPolicy({
        token: key,
        document: { statement: [{ effect: 'Allow', action: ['*'] }] },
      });
      expect([403, 404]).toContain(res.status);
    });
  });

  describe('reading, listing, updating and deleting one', () => {
    let policyId: string;

    beforeAll(async () => {
      policyId = await groupPolicy({
        statement: [{ effect: 'Allow', action: ['secrets:ListSecrets'] }],
      });
    });

    test('the owner lists the organization policies, and only them', async () => {
      const res = await authenticatedTestClient(ownerToken).get(
        `/api/v1/policies?organization_id=${organizationId}`
      );
      expect(res.status).toBe(200);
      const ids = res.body.data.map((policy: { id: string }) => {
        return policy.id;
      });
      expect(ids).toContain(policyId);
      for (const policy of res.body.data) {
        expect(policy.organization_id).toBe(organizationId);
      }
    });

    test('anyone else gets 404 listing them', async () => {
      const res = await authenticatedTestClient(noPermToken).get(
        `/api/v1/policies?organization_id=${organizationId}`
      );
      expect(res.status).toBe(404);
    });

    test('a project listing holds no organization policy', async () => {
      const res = await admin().get(`/api/v1/policies?project_id=${projectId}`);
      expect(res.status).toBe(200);
      expect(
        res.body.data.some((policy: { id: string }) => {
          return policy.id === policyId;
        })
      ).toBe(false);
    });

    test('the owner reads it; anyone else gets 404', async () => {
      const res = await authenticatedTestClient(ownerToken).get(
        `/api/v1/policies/${policyId}`
      );
      expect(res.status).toBe(200);
      expect(res.body.organization_id).toBe(organizationId);
      const hidden = await authenticatedTestClient(noPermToken).get(
        `/api/v1/policies/${policyId}`
      );
      expect(hidden.status).toBe(404);
    });

    test('an update stays inside the organization', async () => {
      const outside = await authenticatedTestClient(ownerToken)
        .put(`/api/v1/policies/${policyId}`)
        .send({
          document: {
            statement: [
              {
                effect: 'Allow',
                action: ['secrets:*'],
                resource: [`srn:organization/${otherOrganizationId}`],
              },
            ],
          },
        });
      expect(outside.status).toBe(400);
      const inside = await authenticatedTestClient(ownerToken)
        .put(`/api/v1/policies/${policyId}`)
        .send({
          document: {
            statement: [{ effect: 'Allow', action: ['secrets:GetSecret'] }],
          },
        });
      expect(inside.status).toBe(200);
      expect(inside.body.organization_id).toBe(organizationId);
    });

    test('anyone else updates and deletes nothing', async () => {
      const update = await authenticatedTestClient(noPermToken)
        .put(`/api/v1/policies/${policyId}`)
        .send({
          document: { statement: [{ effect: 'Allow', action: ['*'] }] },
        });
      expect(update.status).toBe(404);
      const remove = await authenticatedTestClient(noPermToken).delete(
        `/api/v1/policies/${policyId}`
      );
      expect(remove.status).toBe(404);
    });

    test('the owner deletes it', async () => {
      const res = await authenticatedTestClient(ownerToken).delete(
        `/api/v1/policies/${policyId}`
      );
      expect(res.status).toBe(204);
    });
  });

  describe('where it may be attached', () => {
    let policyId: string;

    beforeAll(async () => {
      policyId = await groupPolicy({
        statement: [
          {
            effect: 'Allow',
            action: ['secrets:ListSecrets', 'organizations:GetOrganization'],
          },
        ],
      });
    });

    test('a key of the organization acts under it, inside the organization', async () => {
      const res = await mintKey({
        organization_id: organizationId,
        policy_ids: [policyId],
      });
      expect(res.status).toBe(201);
      const { key } = res.body;
      expect(
        await check(
          key,
          'secrets:ListSecrets',
          `srn:project/${projectId}/secret`
        )
      ).toBe(true);
      expect(
        await check(key, 'organizations:GetOrganization', groupSrn())
      ).toBe(true);
      expect(
        await check(key, 'organizations:CreateApiKey', groupSrn('api_key'))
      ).toBe(false);
      expect(
        await check(
          key,
          'secrets:ListSecrets',
          `srn:project/${otherProjectId}/secret`
        )
      ).toBe(false);
    });

    test("the organization's own policy_ids take it, held by its owner", async () => {
      const deny = await groupPolicy({
        statement: [
          { effect: 'Allow', action: ['organizations:*', 'secrets:*'] },
          { effect: 'Deny', action: ['organizations:GetUsage'] },
        ],
      });
      const res = await authenticatedTestClient(ownerToken)
        .patch(`/api/v1/organizations/${organizationId}`)
        .send({ policy_ids: [deny] });
      expect(res.status).toBe(200);
      expect(
        await check(ownerToken, 'organizations:GetUsage', groupSrn('usage'))
      ).toBe(false);
      const detached = await authenticatedTestClient(ownerToken)
        .patch(`/api/v1/organizations/${organizationId}`)
        .send({ policy_ids: [] });
      expect(detached.status).toBe(200);
    });

    test('an attached one cannot be deleted', async () => {
      await mintKey({
        organization_id: organizationId,
        policy_ids: [policyId],
      });
      const res = await authenticatedTestClient(ownerToken).delete(
        `/api/v1/policies/${policyId}`
      );
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('POLICY_HAS_DEPENDENTS');
    });

    test('another organization, a project key, an unscoped key or a user takes none of it', async () => {
      const otherGroup = await authenticatedTestClient(ownerToken)
        .patch(`/api/v1/organizations/${otherOrganizationId}`)
        .send({ policy_ids: [policyId] });
      expect(otherGroup.status).toBe(400);
      expect(otherGroup.body.error.code).toBe('POLICY_OUTSIDE_PROJECT');
      const otherGroupKey = await mintKey({
        organization_id: otherOrganizationId,
        policy_ids: [policyId],
      });
      expect(otherGroupKey.status).toBe(400);
      const projectKey = await mintKey({
        project_id: projectId,
        policy_ids: [policyId],
      });
      expect(projectKey.status).toBe(400);
      const unscoped = await mintKey({ policy_ids: [policyId] });
      expect(unscoped.status).toBe(400);
      const user = await admin()
        .put(`/api/v1/users/${ownerId}/policies`)
        .send({ policy_ids: [policyId] });
      expect(user.status).toBe(400);
      const fixed = await admin()
        .patch(`/api/v1/organizations/${organizationId}`)
        .send({ control_policy_ids: [policyId] });
      expect(fixed.status).toBe(400);
    });
  });

  describe("an organization key's policy_ids", () => {
    const projectPolicy = async (project: string) => {
      const res = await admin()
        .post('/api/v1/policies')
        .send({
          project_id: project,
          document: {
            statement: [{ effect: 'Allow', action: ['secrets:ListSecrets'] }],
          },
        });
      expect(res.status).toBe(201);
      return res.body.id as string;
    };

    test.each([
      [
        'a project in it',
        () => {
          return projectId;
        },
      ],
      [
        'a project outside it',
        () => {
          return otherProjectId;
        },
      ],
    ])('take no policy of %s on create', async (_, project) => {
      const policyId = await projectPolicy(project());
      const res = await mintKey({
        organization_id: organizationId,
        policy_ids: [policyId],
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('POLICY_OUTSIDE_PROJECT');
    });

    test('take no project policy on update', async () => {
      const created = await mintKey({ organization_id: organizationId });
      expect(created.status).toBe(201);
      const policyId = await projectPolicy(otherProjectId);
      const res = await authenticatedTestClient(ownerToken)
        .patch(`/api/v1/api-keys/${created.body.id}`)
        .send({ policy_ids: [policyId] });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('POLICY_OUTSIDE_PROJECT');
    });
  });

  describe('a key narrowed by policy_ids', () => {
    let narrowId: string;
    let key: string;

    beforeAll(async () => {
      narrowId = await groupPolicy({
        statement: [
          {
            effect: 'Allow',
            action: [
              'organizations:GetOrganization',
              'organizations:CreatePolicy',
              'organizations:UpdatePolicy',
              'organizations:CreateApiKey',
              'secrets:ListSecrets',
            ],
          },
        ],
      });
      const res = await mintKey({
        organization_id: organizationId,
        policy_ids: [narrowId],
      });
      expect(res.status).toBe(201);
      key = res.body.key;
    });

    test('cannot widen the policy narrowing it', async () => {
      const res = await authenticatedTestClient(key)
        .put(`/api/v1/policies/${narrowId}`)
        .send({
          document: { statement: [{ effect: 'Allow', action: ['*'] }] },
        });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('POLICY_GRANT_NOT_HELD');
    });

    test('writes no key under a policy outside its policy_ids', async () => {
      const created = await createGroupPolicy({
        token: key,
        document: { statement: [{ effect: 'Allow', action: ['*'] }] },
      });
      expect(created.status).toBe(201);
      const res = await mintKey(
        { organization_id: organizationId, policy_ids: [created.body.id] },
        key
      );
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('API_KEY_POLICY_BOUNDARY');
    });
  });

  describe('organizations:GetStatement on one statement', () => {
    const statementSrn = (id: string) => {
      return groupSrn(`statement/${id}`);
    };

    const narrowedKey = async (statement: unknown[]) => {
      const policyId = await groupPolicy({ statement });
      const res = await mintKey({
        organization_id: organizationId,
        policy_ids: [policyId],
      });
      expect(res.status).toBe(201);
      return res.body.key as string;
    };

    test('a policy granting it allows it on any statement', async () => {
      const key = await narrowedKey([
        {
          effect: 'Allow',
          action: ['organizations:GetStatement'],
          resource: [statementSrn('*')],
        },
      ]);
      expect(
        await check(key, 'organizations:GetStatement', statementSrn('stmt_a'))
      ).toBe(true);
    });

    test('a policy without it refuses it', async () => {
      const key = await narrowedKey([
        { effect: 'Allow', action: ['organizations:ListStatements'] },
      ]);
      expect(
        await check(key, 'organizations:GetStatement', statementSrn('stmt_a'))
      ).toBe(false);
    });

    test('a grant on one statement id reaches only that statement', async () => {
      const key = await narrowedKey([
        {
          effect: 'Allow',
          action: ['organizations:GetStatement'],
          resource: [statementSrn('stmt_a')],
        },
      ]);
      expect(
        await check(key, 'organizations:GetStatement', statementSrn('stmt_a'))
      ).toBe(true);
      expect(
        await check(key, 'organizations:GetStatement', statementSrn('stmt_b'))
      ).toBe(false);
    });
  });

  describe('a refusal on an organization', () => {
    let groupKey: string;
    let otherGroupKey: string;

    beforeAll(async () => {
      const narrow = await groupPolicy({
        statement: [{ effect: 'Allow', action: ['secrets:ListSecrets'] }],
      });
      const res = await mintKey({
        organization_id: organizationId,
        policy_ids: [narrow],
      });
      expect(res.status).toBe(201);
      groupKey = res.body.key;
      const other = await mintKey({ organization_id: otherOrganizationId });
      expect(other.status).toBe(201);
      otherGroupKey = other.body.key;
    });

    test('is 403 naming the action for a key of the organization', async () => {
      const list = await authenticatedTestClient(groupKey).get(
        `/api/v1/policies?organization_id=${organizationId}`
      );
      expect(list.status).toBe(403);
      expect(list.body.error.code).toBe('FORBIDDEN');
      expect(list.body.error.message).toContain('organizations:ListPolicies');
      const read = await authenticatedTestClient(groupKey).get(
        `/api/v1/organizations/${organizationId}`
      );
      expect(read.status).toBe(403);
      expect(read.body.error.message).toContain(
        'organizations:GetOrganization'
      );
    });

    test('is 404 for a key of another organization', async () => {
      const list = await authenticatedTestClient(otherGroupKey).get(
        `/api/v1/policies?organization_id=${organizationId}`
      );
      expect(list.status).toBe(404);
      const read = await authenticatedTestClient(otherGroupKey).get(
        `/api/v1/organizations/${organizationId}`
      );
      expect(read.status).toBe(404);
    });

    test('is 404 for a project key and for a user it names nothing for', async () => {
      const projectKey = await mintKey({ project_id: projectId });
      expect(projectKey.status).toBe(201);
      for (const token of [projectKey.body.key, noPermToken]) {
        const res = await authenticatedTestClient(token).get(
          `/api/v1/policies?organization_id=${organizationId}`
        );
        expect(res.status).toBe(404);
      }
    });

    test('is 403 naming the action for the owner an attached policy denies', async () => {
      const third = await admin()
        .post('/api/v1/organizations')
        .send({ name: 'Third', owner_id: ownerId });
      expect(third.status).toBe(201);
      const deny = await createGroupPolicy({
        organizationId: third.body.id,
        document: {
          statement: [
            { effect: 'Allow', action: ['organizations:*'] },
            { effect: 'Deny', action: ['organizations:ListPolicies'] },
          ],
        },
      });
      expect(deny.status).toBe(201);
      const attached = await authenticatedTestClient(ownerToken)
        .patch(`/api/v1/organizations/${third.body.id}`)
        .send({ policy_ids: [deny.body.id] });
      expect(attached.status).toBe(200);
      const res = await authenticatedTestClient(ownerToken).get(
        `/api/v1/policies?organization_id=${third.body.id}`
      );
      expect(res.status).toBe(403);
      expect(res.body.error.message).toContain('organizations:ListPolicies');
    });

    test('lets the owner through', async () => {
      const res = await authenticatedTestClient(ownerToken).get(
        `/api/v1/policies?organization_id=${organizationId}`
      );
      expect(res.status).toBe(200);
    });
  });
});
