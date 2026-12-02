import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { authenticatedTestClient, testClient } from '../../testClient';

const PLAN = {
  statement: [
    { effect: 'Allow', action: ['*'], resource: ['*'] },
    {
      effect: 'Deny',
      action: ['organizations:GetUsage', 'secrets:CreateSecret'],
      resource: ['*'],
    },
  ],
};

describe('groups', () => {
  let adminToken: string;
  let ownerToken: string;
  let ownerId: string;
  let noPermToken: string;
  let projectId: string;
  let otherProjectId: string;
  let organizationId: string;
  let planPolicyId: string;

  const admin = () => {
    return authenticatedTestClient(adminToken);
  };

  const createPolicy = async (args: {
    token?: string;
    document: unknown;
    projectId?: string;
  }) => {
    const res = await authenticatedTestClient(args.token ?? adminToken)
      .post('/api/v1/policies')
      .send({
        document: args.document,
        ...(args.projectId ? { project_id: args.projectId } : {}),
      });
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

  const organizationSrn = (type?: string) => {
    return type
      ? `srn:organization/${organizationId}/${type}`
      : `srn:organization/${organizationId}`;
  };

  const mintKey = async (body: Record<string, unknown>, token = ownerToken) => {
    const res = await authenticatedTestClient(token)
      .post('/api/v1/api-keys')
      .send({ name: 'organization key', ...body });
    expect(res.status).toBe(201);
    return res.body as {
      id: string;
      key: string;
      organization_id: string | null;
    };
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'groups',
      policyActions: ['secrets:*', 'iam:*', 'policies:*'],
      createOtherProject: true,
    });
    adminToken = setup.adminToken;
    ownerToken = setup.userToken;
    ownerId = setup.userId;
    noPermToken = setup.noPermToken!;
    projectId = setup.projectId;
    otherProjectId = setup.otherProjectId!;
  });

  describe('POST /api/v1/organizations', () => {
    test('401 without a credential', async () => {
      const res = await testClient
        .post('/api/v1/organizations')
        .send({ name: 'x' });
      expect(res.status).toBe(401);
    });

    test('403 for anyone but the admin', async () => {
      const res = await authenticatedTestClient(ownerToken)
        .post('/api/v1/organizations')
        .send({ name: 'Acme', owner_id: ownerId });
      expect(res.status).toBe(403);
    });

    test('400 for an owner that is no user', async () => {
      const res = await admin()
        .post('/api/v1/organizations')
        .send({ name: 'Acme', owner_id: 'user_missing' });
      expect(res.status).toBe(400);
    });

    test('the admin creates an organization for its owner', async () => {
      const res = await admin()
        .post('/api/v1/organizations')
        .send({ name: 'Acme', owner_id: ownerId });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        name: 'Acme',
        owner_id: ownerId,
        policy_ids: [],
        control_policy_ids: [],
        project_ids: [],
      });
      organizationId = res.body.id;
      const added = await admin().put(
        `/api/v1/organizations/${organizationId}/projects/${projectId}`
      );
      expect(added.status).toBe(204);
    });

    test('an organization being created takes no project policy', async () => {
      const scoped = await createPolicy({
        document: { statement: [{ effect: 'Deny', action: ['files:*'] }] },
        projectId: otherProjectId,
      });
      const res = await admin()
        .post('/api/v1/organizations')
        .send({ name: 'Acme', owner_id: ownerId, policy_ids: [scoped] });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('POLICY_OUTSIDE_PROJECT');
    });
  });

  describe('reading an organization', () => {
    test('its owner reads it, and lists it', async () => {
      const res = await authenticatedTestClient(ownerToken).get(
        `/api/v1/organizations/${organizationId}`
      );
      expect(res.status).toBe(200);
      expect(res.body.project_ids).toEqual([projectId]);
      const list = await authenticatedTestClient(ownerToken).get(
        '/api/v1/organizations'
      );
      expect(list.status).toBe(200);
      expect(
        list.body.data.map((group: { id: string }) => {
          return group.id;
        })
      ).toEqual([organizationId]);
    });

    test('an organization that does not exist is 404', async () => {
      const res = await admin().get('/api/v1/organizations/org_missing');
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('RESOURCE_NOT_FOUND');
    });

    test('anyone else gets 404, and an empty list', async () => {
      const res = await authenticatedTestClient(noPermToken).get(
        `/api/v1/organizations/${organizationId}`
      );
      expect(res.status).toBe(404);
      const list = await authenticatedTestClient(noPermToken).get(
        '/api/v1/organizations'
      );
      expect(list.body.data).toEqual([]);
    });
  });

  describe('POST /api/v1/iam/check on an organization', () => {
    test('the owner holds every organization action on its organization', async () => {
      expect(
        await check(
          ownerToken,
          'organizations:CreateApiKey',
          organizationSrn('api_key')
        )
      ).toBe(true);
      expect(
        await check(
          ownerToken,
          'organizations:GetUsage',
          organizationSrn('usage')
        )
      ).toBe(true);
    });

    test('anyone else holds none', async () => {
      expect(
        await check(
          noPermToken,
          'organizations:CreateApiKey',
          organizationSrn('api_key')
        )
      ).toBe(false);
    });

    test('400 for an organization action off its organization, or a type it is not on', async () => {
      const client = authenticatedTestClient(ownerToken);
      const offOrganization = await client.post('/api/v1/iam/check').send({
        action: 'organizations:CreateApiKey',
        resource: `srn:project/${projectId}/api_key`,
      });
      expect(offOrganization.status).toBe(400);
      const projectAction = await client.post('/api/v1/iam/check').send({
        action: 'secrets:ListSecrets',
        resource: organizationSrn('api_key'),
      });
      expect(projectAction.status).toBe(400);
      const wrongType = await client.post('/api/v1/iam/check').send({
        action: 'organizations:CreateApiKey',
        resource: organizationSrn('member'),
      });
      expect(wrongType.status).toBe(400);
    });
  });

  describe('the control policy', () => {
    beforeAll(async () => {
      planPolicyId = await createPolicy({ document: PLAN });
      const res = await admin()
        .patch(`/api/v1/organizations/${organizationId}`)
        .send({ control_policy_ids: [planPolicyId] });
      expect(res.status).toBe(200);
      expect(res.body.control_policy_ids).toEqual([planPolicyId]);
    });

    test('denies an organization action on the organization', async () => {
      expect(
        await check(
          ownerToken,
          'organizations:GetUsage',
          organizationSrn('usage')
        )
      ).toBe(false);
      expect(
        await check(
          ownerToken,
          'organizations:CreateApiKey',
          organizationSrn('api_key')
        )
      ).toBe(true);
    });

    test('caps every project in the organization, and none outside it', async () => {
      expect(
        await check(
          ownerToken,
          'secrets:CreateSecret',
          `srn:project/${projectId}/secret`
        )
      ).toBe(false);
      expect(
        await check(
          ownerToken,
          'secrets:CreateSecret',
          `srn:project/${otherProjectId}/secret`
        )
      ).toBe(true);
    });

    test('a capped project still lists what the cap allows', async () => {
      const res = await authenticatedTestClient(ownerToken).get(
        `/api/v1/secrets?project_id=${projectId}`
      );
      expect(res.status).toBe(200);
    });

    test('the cap refuses the route, naming the organization', async () => {
      const res = await authenticatedTestClient(ownerToken)
        .post('/api/v1/secrets')
        .send({ project_id: projectId, name: 'capped', value: 'v' });
      expect(res.status).toBe(403);
      expect(res.body.error.meta.denied_by).toEqual({
        type: 'organization',
        id: organizationId,
      });
    });

    test('the owner can neither detach nor edit it', async () => {
      const detach = await authenticatedTestClient(ownerToken)
        .patch(`/api/v1/organizations/${organizationId}`)
        .send({ control_policy_ids: [] });
      expect(detach.status).toBe(403);
      const edit = await authenticatedTestClient(ownerToken)
        .put(`/api/v1/policies/${planPolicyId}`)
        .send({ document: { statement: [] } });
      expect(edit.status).toBe(404);
      const group = await admin().get(
        `/api/v1/organizations/${organizationId}`
      );
      expect(group.body.control_policy_ids).toEqual([planPolicyId]);
    });

    test('a policy an organization names cannot be deleted', async () => {
      const res = await admin().delete(`/api/v1/policies/${planPolicyId}`);
      expect(res.status).toBe(409);
      expect(res.body.error.meta).toMatchObject({
        organizations: 1,
        organization_sample: [organizationId],
      });
    });

    test('a project policy is refused as fixed', async () => {
      const scoped = await createPolicy({
        document: { statement: [{ effect: 'Allow', action: ['*'] }] },
        projectId,
      });
      const res = await admin()
        .patch(`/api/v1/organizations/${organizationId}`)
        .send({ control_policy_ids: [planPolicyId, scoped] });
      expect(res.status).toBe(400);
    });
  });

  describe("the owner's policies", () => {
    test('a deny the owner attaches denies the organization action', async () => {
      const denyKeys = await createPolicy({
        token: ownerToken,
        document: {
          statement: [
            { effect: 'Deny', action: ['organizations:CreateApiKey'] },
          ],
        },
        projectId,
      });
      const attached = await authenticatedTestClient(ownerToken)
        .patch(`/api/v1/organizations/${organizationId}`)
        .send({ policy_ids: [denyKeys] });
      expect(attached.status).toBe(200);
      expect(
        await check(
          ownerToken,
          'organizations:CreateApiKey',
          organizationSrn('api_key')
        )
      ).toBe(false);
      const detached = await authenticatedTestClient(ownerToken)
        .patch(`/api/v1/organizations/${organizationId}`)
        .send({ policy_ids: [] });
      expect(detached.status).toBe(200);
      expect(
        await check(
          ownerToken,
          'organizations:CreateApiKey',
          organizationSrn('api_key')
        )
      ).toBe(true);
    });

    test('the owner attaches no grant it does not hold', async () => {
      const wide = await createPolicy({
        document: { statement: [{ effect: 'Allow', action: ['agents:*'] }] },
      });
      const res = await authenticatedTestClient(ownerToken)
        .patch(`/api/v1/organizations/${organizationId}`)
        .send({ policy_ids: [wide] });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('POLICY_GRANT_NOT_HELD');
    });

    test('a policy of a project outside the organization is refused', async () => {
      const outside = await createPolicy({
        document: { statement: [{ effect: 'Deny', action: ['files:*'] }] },
        projectId: otherProjectId,
      });
      const res = await authenticatedTestClient(ownerToken)
        .patch(`/api/v1/organizations/${organizationId}`)
        .send({ policy_ids: [outside] });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('POLICY_OUTSIDE_PROJECT');
    });
  });

  describe('organization keys', () => {
    test('anyone else may not create one', async () => {
      const res = await authenticatedTestClient(noPermToken)
        .post('/api/v1/api-keys')
        .send({ name: 'k', organization_id: organizationId });
      expect(res.status).toBe(403);
    });

    test('an organization key acts in its organization and its projects only', async () => {
      const { key, organization_id: keyOrganization } = await mintKey({
        organization_id: organizationId,
      });
      expect(keyOrganization).toBe(organizationId);
      expect(
        await check(key, 'organizations:GetOrganization', organizationSrn())
      ).toBe(true);
      expect(
        await check(
          key,
          'secrets:ListSecrets',
          `srn:project/${projectId}/secret`
        )
      ).toBe(true);
      expect(
        await check(
          key,
          'secrets:ListSecrets',
          `srn:project/${otherProjectId}/secret`
        )
      ).toBe(false);
      const inside = await authenticatedTestClient(key).get(
        `/api/v1/secrets?project_id=${projectId}`
      );
      expect(inside.status).toBe(200);
    });

    test('narrowed by policy_ids, it cannot reach an organization action they deny', async () => {
      const narrow = await createPolicy({
        document: {
          statement: [
            {
              effect: 'Allow',
              action: ['organizations:GetOrganization', 'iam:*'],
            },
          ],
        },
      });
      const { key } = await mintKey({
        organization_id: organizationId,
        policy_ids: [narrow],
      });
      expect(
        await check(key, 'organizations:GetOrganization', organizationSrn())
      ).toBe(true);
      expect(
        await check(
          key,
          'organizations:CreateApiKey',
          organizationSrn('api_key')
        )
      ).toBe(false);
      const res = await authenticatedTestClient(key)
        .post('/api/v1/api-keys')
        .send({ name: 'k', organization_id: organizationId });
      expect(res.status).toBe(403);
    });

    test('it manages no key outside its organization', async () => {
      const { key } = await mintKey({ organization_id: organizationId });
      const unscoped = await authenticatedTestClient(key)
        .post('/api/v1/api-keys')
        .send({ name: 'escape' });
      expect(unscoped.status).toBe(403);
      const outside = await authenticatedTestClient(key)
        .post('/api/v1/api-keys')
        .send({ name: 'escape', project_id: otherProjectId });
      expect(outside.status).toBe(403);
      const inside = await authenticatedTestClient(key)
        .post('/api/v1/api-keys')
        .send({ name: 'inside', project_id: projectId });
      expect(inside.status).toBe(201);
      const list = await authenticatedTestClient(key).get('/api/v1/api-keys');
      expect(list.status).toBe(200);
      for (const listed of list.body.data) {
        expect(
          listed.organization_id === organizationId ||
            listed.project_id === projectId
        ).toBe(true);
      }
    });

    test('a token minted from it still acts in one project', async () => {
      const { key } = await mintKey({ organization_id: organizationId });
      const mint = (body: Record<string, unknown>) => {
        return authenticatedTestClient(key)
          .post('/api/v1/iam/tokens')
          .send({
            policy: { statement: [{ effect: 'Allow', action: ['*'] }] },
            ...body,
          });
      };
      expect((await mint({})).status).toBe(403);
      expect((await mint({ project_id: otherProjectId })).status).toBe(403);
      const minted = await mint({ project_id: projectId });
      expect(minted.status).toBe(201);
      const token = minted.body.token as string;
      expect(
        await check(
          token,
          'secrets:ListSecrets',
          `srn:project/${projectId}/secret`
        )
      ).toBe(true);
      expect(
        await check(token, 'organizations:GetOrganization', organizationSrn())
      ).toBe(false);
    });

    test('its owner revokes it', async () => {
      const { id } = await mintKey({ organization_id: organizationId });
      const res = await authenticatedTestClient(ownerToken).delete(
        `/api/v1/api-keys/${id}`
      );
      expect(res.status).toBe(204);
    });
  });

  describe('projects of an organization', () => {
    test('the owner creates a project in its organization', async () => {
      const res = await authenticatedTestClient(ownerToken)
        .post(`/api/v1/organizations/${organizationId}/projects`)
        .send({ name: 'In group' });
      expect(res.status).toBe(201);
      const group = await admin().get(
        `/api/v1/organizations/${organizationId}`
      );
      expect(group.body.project_ids).toContain(res.body.id);
    });

    test('anyone else gets 404', async () => {
      const res = await authenticatedTestClient(noPermToken)
        .post(`/api/v1/organizations/${organizationId}/projects`)
        .send({ name: 'Nope' });
      expect(res.status).toBe(404);
    });

    test('only the admin moves a project in or out', async () => {
      const res = await authenticatedTestClient(ownerToken).put(
        `/api/v1/organizations/${organizationId}/projects/${otherProjectId}`
      );
      expect(res.status).toBe(403);
    });

    test('creating a project is checked on the organization itself', async () => {
      expect(
        await check(
          ownerToken,
          'organizations:CreateProject',
          organizationSrn()
        )
      ).toBe(true);
      const onProjects = await authenticatedTestClient(ownerToken)
        .post('/api/v1/iam/check')
        .send({
          action: 'organizations:CreateProject',
          resource: organizationSrn('project'),
        });
      expect(onProjects.status).toBe(400);
    });

    const newOrganization = async (name: string) => {
      const res = await admin()
        .post('/api/v1/organizations')
        .send({ name, owner_id: ownerId });
      expect(res.status).toBe(201);
      return res.body.id as string;
    };

    const projectIdsOf = async (groupId: string) => {
      const res = await admin().get(`/api/v1/organizations/${groupId}`);
      expect(res.status).toBe(200);
      return res.body.project_ids as string[];
    };

    test('a project moves between organizations in one step', async () => {
      const target = await newOrganization('Move target');
      const moved = await admin().put(
        `/api/v1/organizations/${target}/projects/${projectId}`
      );
      expect(moved.status).toBe(204);
      expect(await projectIdsOf(organizationId)).not.toContain(projectId);
      expect(await projectIdsOf(target)).toContain(projectId);

      const back = await admin().put(
        `/api/v1/organizations/${organizationId}/projects/${projectId}`
      );
      expect(back.status).toBe(204);
      expect(await projectIdsOf(target)).toEqual([]);
      expect(
        (await admin().delete(`/api/v1/organizations/${target}`)).status
      ).toBe(204);
    });

    test('removing a project from an organization it is not in is 404 and leaves it', async () => {
      const other = await newOrganization('Not holding it');
      const res = await admin().delete(
        `/api/v1/organizations/${other}/projects/${projectId}`
      );
      expect(res.status).toBe(404);
      expect(await projectIdsOf(organizationId)).toContain(projectId);
      expect(
        (await admin().delete(`/api/v1/organizations/${other}`)).status
      ).toBe(204);
    });

    test('an organization deleted while a project moves in never strands it', async () => {
      const doomed = await newOrganization('Doomed');
      const [deleted, moved] = await Promise.all([
        admin().delete(`/api/v1/organizations/${doomed}`),
        admin().put(
          `/api/v1/organizations/${doomed}/projects/${otherProjectId}`
        ),
      ]);
      if (moved.status === 204) {
        expect(deleted.status).toBe(409);
        expect(await projectIdsOf(doomed)).toContain(otherProjectId);
        await admin().delete(
          `/api/v1/organizations/${doomed}/projects/${otherProjectId}`
        );
        await admin().delete(`/api/v1/organizations/${doomed}`);
      } else {
        expect(deleted.status).toBe(204);
        expect(moved.status).toBe(404);
      }
    });

    test('an organization holding projects is not deleted', async () => {
      const refused = await admin().delete(
        `/api/v1/organizations/${organizationId}`
      );
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe('ORGANIZATION_HAS_PROJECTS');
      const group = await admin().get(
        `/api/v1/organizations/${organizationId}`
      );
      for (const project of group.body.project_ids as string[]) {
        const removed = await admin().delete(
          `/api/v1/organizations/${organizationId}/projects/${project}`
        );
        expect(removed.status).toBe(204);
      }
      const deleted = await admin().delete(
        `/api/v1/organizations/${organizationId}`
      );
      expect(deleted.status).toBe(204);
    });
  });
});
