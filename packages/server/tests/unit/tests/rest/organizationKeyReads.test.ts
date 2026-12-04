import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { load } from 'js-yaml';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { authenticatedTestClient, testClient } from '../../testClient';

const API_KEYS_SPEC = join(
  __dirname,
  '../../../../src/rest/openapi/v1/api-keys.yaml'
);

type Node = Record<string, unknown>;

const isNode = (value: unknown): value is Node => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};

/** The method the spec serves `updateApiKey` on, so the test follows the contract. */
const updateMethod = (): 'put' | 'patch' => {
  const spec = load(readFileSync(API_KEYS_SPEC, 'utf-8'));
  const item =
    isNode(spec) && isNode(spec.paths)
      ? spec.paths['/api/v1/api-keys/{api_key_id}']
      : undefined;
  if (!isNode(item)) throw new Error('api-keys item path missing');
  const method = (['put', 'patch'] as const).find((candidate) => {
    const operation = item[candidate];
    return isNode(operation) && operation.operationId === 'updateApiKey';
  });
  if (!method) throw new Error('updateApiKey missing');
  return method;
};

const READ_ACTIONS = [
  'organizations:ListProjects',
  'organizations:ListApiKeys',
  'organizations:GetApiKey',
  'organizations:UpdateApiKey',
];

describe('organization actions to list projects and list, read and update keys', () => {
  let adminToken: string;
  let ownerToken: string;
  let ownerId: string;
  let projectId: string;
  let organizationId: string;

  const organizationSrn = (type: string, id?: string) => {
    return `srn:organization/${organizationId}/${type}${id ? `/${id}` : ''}`;
  };

  const check = async (token: string, action: string, resource: string) => {
    const res = await authenticatedTestClient(token)
      .post('/api/v1/iam/check')
      .send({ action, resource });
    expect(res.status).toBe(200);
    return res.body.allowed as boolean;
  };

  const createPolicy = async (actions: string[]) => {
    const res = await authenticatedTestClient(adminToken)
      .post('/api/v1/policies')
      .send({
        document: { statement: [{ effect: 'Allow', action: actions }] },
      });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const mintKey = async (policyIds?: string[]) => {
    const res = await authenticatedTestClient(ownerToken)
      .post('/api/v1/api-keys')
      .send({
        name: 'organization key',
        organization_id: organizationId,
        ...(policyIds ? { policy_ids: policyIds } : {}),
      });
    expect(res.status).toBe(201);
    return res.body as { id: string; key: string };
  };

  const updateKey = (token: string, id: string, body: Node) => {
    return authenticatedTestClient(token)
      [updateMethod()](`/api/v1/api-keys/${id}`)
      .send(body);
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'orgkeyreads',
      policyActions: ['secrets:*', 'iam:*', 'policies:*'],
    });
    adminToken = setup.adminToken;
    ownerToken = setup.userToken;
    ownerId = setup.userId;
    projectId = setup.projectId;
    const created = await authenticatedTestClient(adminToken)
      .post('/api/v1/organizations')
      .send({ name: 'Readers', owner_id: ownerId });
    expect(created.status).toBe(201);
    organizationId = created.body.id;
    const added = await authenticatedTestClient(adminToken).put(
      `/api/v1/organizations/${organizationId}/projects/${projectId}`
    );
    expect(added.status).toBe(204);
  });

  describe('POST /api/v1/iam/check', () => {
    test('the owner holds each on its organization', async () => {
      expect(
        await check(
          ownerToken,
          'organizations:ListProjects',
          `srn:organization/${organizationId}`
        )
      ).toBe(true);
      expect(
        await check(
          ownerToken,
          'organizations:ListApiKeys',
          organizationSrn('api_key')
        )
      ).toBe(true);
      expect(
        await check(
          ownerToken,
          'organizations:GetApiKey',
          organizationSrn('api_key', 'key_V1StGXR8Z5jdHi6B')
        )
      ).toBe(true);
      expect(
        await check(
          ownerToken,
          'organizations:UpdateApiKey',
          organizationSrn('api_key', 'key_V1StGXR8Z5jdHi6B')
        )
      ).toBe(true);
    });

    test('a key narrowed to them holds them and nothing else', async () => {
      const { key } = await mintKey([await createPolicy(READ_ACTIONS)]);
      expect(
        await check(
          key,
          'organizations:ListApiKeys',
          organizationSrn('api_key')
        )
      ).toBe(true);
      expect(
        await check(
          key,
          'organizations:CreateApiKey',
          organizationSrn('api_key')
        )
      ).toBe(false);
    });
  });

  describe('GET /api/v1/api-keys', () => {
    test('401 without a credential', async () => {
      const res = await testClient.get('/api/v1/api-keys');
      expect(res.status).toBe(401);
    });

    test('an organization key holding ListApiKeys lists its keys', async () => {
      const { key, id } = await mintKey([await createPolicy(READ_ACTIONS)]);
      const res = await authenticatedTestClient(key).get('/api/v1/api-keys');
      expect(res.status).toBe(200);
      expect(
        res.body.data.map((listed: { id: string }) => {
          return listed.id;
        })
      ).toContain(id);
    });

    test('403 naming the action for an organization key without it', async () => {
      const { key } = await mintKey([
        await createPolicy(['organizations:GetOrganization']),
      ]);
      const res = await authenticatedTestClient(key).get('/api/v1/api-keys');
      expect(res.status).toBe(403);
      expect(res.body.error.meta.action).toBe('organizations:ListApiKeys');
    });
  });

  describe('GET /api/v1/projects', () => {
    test("an organization key holding ListProjects lists its organization's projects only", async () => {
      const outside = await authenticatedTestClient(adminToken)
        .post('/api/v1/projects')
        .send({ name: 'outside' });
      expect(outside.status).toBe(201);
      const { key } = await mintKey([await createPolicy(READ_ACTIONS)]);
      const res = await authenticatedTestClient(key).get('/api/v1/projects');
      expect(res.status).toBe(200);
      const ids = (res.body.data as { id: string }[]).map((project) => {
        return project.id;
      });
      expect(ids).toEqual([projectId]);
    });

    test('403 naming the action for an organization key without it', async () => {
      const { key } = await mintKey([
        await createPolicy(['organizations:GetOrganization']),
      ]);
      const res = await authenticatedTestClient(key).get('/api/v1/projects');
      expect(res.status).toBe(403);
      expect(res.body.error.meta.action).toBe('organizations:ListProjects');
    });
  });

  describe('GET /api/v1/api-keys/{api_key_id}', () => {
    test('the owner reads an organization key', async () => {
      const { id } = await mintKey();
      const res = await authenticatedTestClient(ownerToken).get(
        `/api/v1/api-keys/${id}`
      );
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(id);
      expect(res.body.key).toBeUndefined();
    });

    test('a key holding GetApiKey reads an organization key', async () => {
      const { key, id } = await mintKey([await createPolicy(READ_ACTIONS)]);
      const res = await authenticatedTestClient(key).get(
        `/api/v1/api-keys/${id}`
      );
      expect(res.status).toBe(200);
    });

    test('403 naming the action for a key without it', async () => {
      const { key, id } = await mintKey([
        await createPolicy(['organizations:ListApiKeys']),
      ]);
      const res = await authenticatedTestClient(key).get(
        `/api/v1/api-keys/${id}`
      );
      expect(res.status).toBe(403);
      expect(res.body.error.meta.action).toBe('organizations:GetApiKey');
    });
  });

  describe('updating an organization key', () => {
    test('a key holding UpdateApiKey renames an organization key', async () => {
      const { key, id } = await mintKey([await createPolicy(READ_ACTIONS)]);
      const res = await updateKey(key, id, { name: 'renamed' });
      expect(res.status).toBe(200);
      expect(res.body.name).toBe('renamed');
    });

    test('403 naming the action for a key without it', async () => {
      const { key, id } = await mintKey([
        await createPolicy(['organizations:GetApiKey']),
      ]);
      const res = await updateKey(key, id, { name: 'renamed' });
      expect(res.status).toBe(403);
      expect(res.body.error.meta.action).toBe('organizations:UpdateApiKey');
    });
  });
});
