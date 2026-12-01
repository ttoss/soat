import type { Server, ServerResponse } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { authenticatedTestClient, loginAs, testClient } from '../../testClient';

/**
 * A grantee project's own policies on a tool another project shares with it:
 * the accepted share links the grantee to the tool's own name for the type's
 * share-link actions only, and a `Deny` naming that name refuses its use.
 */
describe('Grantee policies on a shared tool', () => {
  let toolStub: Server;
  let adminToken: string;
  let publisherId: string;
  let granteeId: string;
  let sharedToolId: string;
  let unsharedToolId: string;

  const admin = () => {
    return authenticatedTestClient(adminToken);
  };

  const toolSrn = (id: string) => {
    return `srn:project/${publisherId}/tool/${id}`;
  };

  /** A grantee key under one grantee-project policy. */
  const granteeKeyUnder = async (
    statement: Record<string, unknown>[]
  ): Promise<string> => {
    const policy = await admin()
      .post('/api/v1/policies')
      .send({ project_id: granteeId, document: { statement } });
    expect(policy.status).toBe(201);
    const key = await admin()
      .post('/api/v1/api-keys')
      .send({
        name: `grantee key ${policy.body.id}`,
        project_id: granteeId,
        policy_ids: [policy.body.id],
      });
    expect(key.status).toBe(201);
    return key.body.key as string;
  };

  const createPublisherTool = async (args: { name: string; url: string }) => {
    const tool = await admin()
      .post('/api/v1/tools')
      .send({
        project_id: publisherId,
        name: args.name,
        type: 'http',
        parameters: { type: 'object', properties: {} },
        execute: { url: args.url, method: 'POST' },
      });
    expect(tool.status).toBe(201);
    return tool.body.id as string;
  };

  beforeAll(async () => {
    toolStub = createServer((req, res: ServerResponse) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      });
    });
    await new Promise<void>((resolve) => {
      toolStub.listen(0, '127.0.0.1', resolve);
    });
    const { port } = toolStub.address() as AddressInfo;
    const url = `http://127.0.0.1:${port}/hook`;

    await testClient
      .post('/api/v1/users/bootstrap')
      .send({ username: 'sharedpoladmin', password: 'supersecret' });
    adminToken = await loginAs('sharedpoladmin', 'supersecret');
    publisherId = (
      await admin().post('/api/v1/projects').send({ name: 'Publisher' })
    ).body.id;
    granteeId = (
      await admin().post('/api/v1/projects').send({ name: 'Grantee' })
    ).body.id;

    sharedToolId = await createPublisherTool({ name: 'sharedTool', url });
    unsharedToolId = await createPublisherTool({ name: 'unsharedTool', url });

    const share = await admin()
      .post('/api/v1/shares')
      .send({
        project_id: publisherId,
        resource: toolSrn(sharedToolId),
        grantee: granteeId,
      });
    expect(share.status).toBe(201);
    const accepted = await admin()
      .post(`/api/v1/shares/${share.body.id}/accept`)
      .send({ project_id: granteeId });
    expect(accepted.status).toBe(200);
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      toolStub.close(() => {
        return resolve();
      });
    });
  });

  describe('Allow tools:* in the grantee project', () => {
    let key: string;

    beforeAll(async () => {
      key = await granteeKeyUnder([{ effect: 'Allow', action: ['tools:*'] }]);
    });

    test('calls the shared tool', async () => {
      const res = await authenticatedTestClient(key)
        .post(`/api/v1/tools/${sharedToolId}/call`)
        .send({ input: {} });

      expect(res.status).toBe(200);
    });

    test('reads the shared tool', async () => {
      const res = await authenticatedTestClient(key).get(
        `/api/v1/tools/${sharedToolId}`
      );

      expect(res.status).toBe(200);
      expect(res.body.id).toBe(sharedToolId);
    });

    test('cannot update the shared tool', async () => {
      const res = await authenticatedTestClient(key)
        .patch(`/api/v1/tools/${sharedToolId}`)
        .send({ description: 'taken over' });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('API_KEY_PROJECT_SCOPE');
    });
  });

  test("an Allow naming another project's tool reaches nothing without a share", async () => {
    const key = await granteeKeyUnder([
      {
        effect: 'Allow',
        action: ['tools:*'],
        resource: [toolSrn(unsharedToolId)],
      },
    ]);

    const res = await authenticatedTestClient(key)
      .post(`/api/v1/tools/${unsharedToolId}/call`)
      .send({ input: {} });

    expect(res.status).toBe(404);
  });

  test("an Allow naming the shared tool by the publisher's name calls it", async () => {
    const key = await granteeKeyUnder([
      {
        effect: 'Allow',
        action: ['tools:CallTool'],
        resource: [toolSrn(sharedToolId)],
      },
    ]);

    const res = await authenticatedTestClient(key)
      .post(`/api/v1/tools/${sharedToolId}/call`)
      .send({ input: {} });

    expect(res.status).toBe(200);
  });

  test("a Deny naming the shared tool by the publisher's name denies its use", async () => {
    const key = await granteeKeyUnder([
      { effect: 'Allow', action: ['tools:*'] },
      {
        effect: 'Deny',
        action: ['tools:CallTool'],
        resource: [toolSrn(sharedToolId)],
      },
    ]);

    const res = await authenticatedTestClient(key)
      .post(`/api/v1/tools/${sharedToolId}/call`)
      .send({ input: {} });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  test('unauthenticated request returns 401', async () => {
    const res = await testClient
      .post(`/api/v1/tools/${sharedToolId}/call`)
      .send({ input: {} });

    expect(res.status).toBe(401);
  });
});
