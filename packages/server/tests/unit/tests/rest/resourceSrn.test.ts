import fs from 'node:fs';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { storageDir } from '../../setupTests';
import { authenticatedTestClient, loginAs } from '../../testClient';

/**
 * Every resource response carries its `srn`, and that string is a policy
 * resource reaching the resource and what sits under it, nothing else.
 */
describe('the srn a resource response carries', () => {
  let adminToken: string;
  let projectId: string;
  let granteeId: string;
  let userCount = 0;

  const admin = () => {
    return authenticatedTestClient(adminToken);
  };

  /** A user holding exactly `statement`. */
  const userWith = async (statement: unknown[]): Promise<string> => {
    userCount += 1;
    const username = `srnuser${userCount}`;
    const user = await admin()
      .post('/api/v1/users')
      .send({ username, password: `${username}pass` });
    const policy = await admin()
      .post('/api/v1/policies')
      .send({ document: { statement } });
    expect(policy.status).toBe(201);
    await admin()
      .put(`/api/v1/users/${user.body.id}/policies`)
      .send({ policy_ids: [policy.body.id] });
    return loginAs(username, `${username}pass`);
  };

  const allow = (action: string, resource: string) => {
    return userWith([
      { effect: 'Allow', action: [action], resource: [resource] },
    ]);
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'resourcesrn',
      policyActions: [],
      createOtherProject: true,
    });
    adminToken = setup.adminToken;
    projectId = setup.projectId;
    granteeId = setup.otherProjectId as string;
  });

  afterAll(() => {
    fs.rmSync(storageDir, { recursive: true, force: true });
  });

  describe('a flat type: secret', () => {
    const createSecret = async (name: string) => {
      const res = await admin()
        .post('/api/v1/secrets')
        .send({ project_id: projectId, name, value: 'v' });
      expect(res.status).toBe(201);
      return res.body as { id: string; srn: string };
    };

    test('a read, a list row and the create return the identity name', async () => {
      const created = await createSecret('srn-flat');
      expect(created.srn).toBe(`srn:project/${projectId}/secret/${created.id}`);
      const read = await admin().get(`/api/v1/secrets/${created.id}`);
      expect(read.body.srn).toBe(created.srn);
      const list = await admin()
        .get('/api/v1/secrets')
        .query({ project_id: projectId });
      expect(
        list.body.data.find((row: { id: string }) => {
          return row.id === created.id;
        }).srn
      ).toBe(created.srn);
    });

    test('a policy on the srn reaches that secret and no other', async () => {
      const mine = await createSecret('srn-flat-mine');
      const other = await createSecret('srn-flat-other');
      const token = await allow('secrets:GetSecret', mine.srn);
      const reached = await authenticatedTestClient(token).get(
        `/api/v1/secrets/${mine.id}`
      );
      expect(reached.status).toBe(200);
      const missed = await authenticatedTestClient(token).get(
        `/api/v1/secrets/${other.id}`
      );
      expect(missed.status).toBe(403);
    });

    test('a body naming srn is refused like any read-only field', async () => {
      const res = await admin()
        .post('/api/v1/secrets')
        .send({
          project_id: projectId,
          name: 'srn-in-body',
          value: 'v',
          srn: `srn:project/${projectId}/secret/sec_x`,
        });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('a tagged type: actor', () => {
    const createActor = async (name: string) => {
      const res = await admin()
        .post('/api/v1/actors')
        .send({ project_id: projectId, name });
      expect(res.status).toBe(201);
      const tagged = await admin()
        .put(`/api/v1/actors/${res.body.id}/tags`)
        .send({ team: 'support' });
      expect(tagged.status).toBe(200);
      return res.body as { id: string; srn: string };
    };

    test('a policy on the srn reaches that actor and no other', async () => {
      const mine = await createActor('srn-tagged-mine');
      const other = await createActor('srn-tagged-other');
      expect(mine.srn).toBe(`srn:project/${projectId}/actor/${mine.id}`);
      const token = await allow('actors:GetActor', mine.srn);
      const reached = await authenticatedTestClient(token).get(
        `/api/v1/actors/${mine.id}`
      );
      expect(reached.status).toBe(200);
      expect(reached.body.srn).toBe(mine.srn);
      const missed = await authenticatedTestClient(token).get(
        `/api/v1/actors/${other.id}`
      );
      expect(missed.status).toBe(403);
    });
  });

  describe('a child: collection item', () => {
    let collectionId: string;
    let collectionSrn: string;
    let otherCollectionId: string;

    const createCollection = async (name: string) => {
      const res = await admin()
        .post('/api/v1/collections')
        .send({ project_id: projectId, name });
      expect(res.status).toBe(201);
      return res.body as { id: string; srn: string };
    };

    const putItem = async (collection: string, key: string) => {
      const res = await admin()
        .put(`/api/v1/collections/${collection}/items/${key}`)
        .send({ data: { status: 'open' } });
      expect(res.status).toBe(201);
      return res.body as { key: string; srn: string };
    };

    const getItem = (token: string, collection: string, key: string) => {
      return authenticatedTestClient(token).get(
        `/api/v1/collections/${collection}/items/${key}`
      );
    };

    beforeAll(async () => {
      const collection = await createCollection('srn-child');
      collectionId = collection.id;
      collectionSrn = collection.srn;
      otherCollectionId = (await createCollection('srn-child-other')).id;
      await putItem(collectionId, 'k2');
      await putItem(otherCollectionId, 'k1');
    });

    test('an item is named under its collection', async () => {
      const item = await putItem(collectionId, 'k1');
      expect(item.srn).toBe(`${collectionSrn}/collection_item/k1`);
      const list = await admin().get(
        `/api/v1/collections/${collectionId}/items`
      );
      expect(
        list.body.data.find((row: { key: string }) => {
          return row.key === 'k1';
        }).srn
      ).toBe(item.srn);
    });

    test("a policy on an item's srn reaches that item only", async () => {
      const item = await getItem(adminToken, collectionId, 'k1');
      const token = await allow('collections:GetCollectionItem', item.body.srn);
      expect((await getItem(token, collectionId, 'k1')).status).toBe(200);
      expect((await getItem(token, collectionId, 'k2')).status).toBe(404);
    });

    test("a policy on the collection's srn reaches its items, not another's", async () => {
      const token = await allow('collections:GetCollectionItem', collectionSrn);
      expect((await getItem(token, collectionId, 'k1')).status).toBe(200);
      expect((await getItem(token, collectionId, 'k2')).status).toBe(200);
      expect((await getItem(token, otherCollectionId, 'k1')).status).toBe(404);
    });
  });

  describe('a path-addressed type: file', () => {
    const upload = async (prefix: string) => {
      const res = await admin()
        .post('/api/v1/files/upload')
        .attach('file', Buffer.from('srn'), {
          filename: 'note.txt',
          contentType: 'text/plain',
        })
        .field('project_id', projectId)
        .field('prefix', prefix);
      expect(res.status).toBe(201);
      return res.body as { id: string; srn: string };
    };

    test('the srn is the identity name, never the path alias', async () => {
      const file = await upload('/srn/a');
      expect(file.srn).toBe(`srn:project/${projectId}/file/${file.id}`);
      const read = await admin().get(`/api/v1/files/${file.id}`);
      expect(read.body.srn).toBe(file.srn);
      const list = await admin()
        .get('/api/v1/files')
        .query({ project_id: projectId, path_prefix: '/srn/a' });
      expect(
        list.body.data.map((row: { srn: string }) => {
          return row.srn;
        })
      ).toEqual([file.srn]);
    });

    test('a policy on the srn reaches that file and no other', async () => {
      const mine = await upload('/srn/mine');
      const other = await upload('/srn/other');
      const token = await allow('files:GetFile', mine.srn);
      const reached = await authenticatedTestClient(token).get(
        `/api/v1/files/${mine.id}`
      );
      expect(reached.status).toBe(200);
      const missed = await authenticatedTestClient(token).get(
        `/api/v1/files/${other.id}`
      );
      expect(missed.status).toBe(403);
    });
  });

  describe('a key: an organization key', () => {
    let ownerToken: string;
    let organizationId: string;

    const mintGroupKey = async () => {
      const res = await authenticatedTestClient(ownerToken)
        .post('/api/v1/api-keys')
        .send({ name: 'organization key', organization_id: organizationId });
      expect(res.status).toBe(201);
      return res.body as { id: string; srn: string };
    };

    beforeAll(async () => {
      ownerToken = await userWith([{ effect: 'Allow', action: ['iam:*'] }]);
      const me =
        await authenticatedTestClient(ownerToken).get('/api/v1/users/me');
      const group = await admin()
        .post('/api/v1/organizations')
        .send({ name: 'srn keys', owner_id: me.body.id });
      organizationId = group.body.id;
    });

    test('a key is named under its binding', async () => {
      const key = await mintGroupKey();
      expect(key.srn).toBe(
        `srn:organization/${organizationId}/api_key/${key.id}`
      );
      const read = await authenticatedTestClient(ownerToken).get(
        `/api/v1/api-keys/${key.id}`
      );
      expect(read.body.srn).toBe(key.srn);
    });

    test('an organization policy on the srn reaches that key and no other', async () => {
      const allowed = await mintGroupKey();
      const other = await mintGroupKey();
      const policy = await authenticatedTestClient(ownerToken)
        .post('/api/v1/policies')
        .send({
          organization_id: organizationId,
          document: {
            statement: [
              {
                effect: 'Allow',
                action: ['organizations:RevokeApiKey'],
                resource: [allowed.srn],
              },
            ],
          },
        });
      expect(policy.status).toBe(201);
      const attached = await admin()
        .patch(`/api/v1/organizations/${organizationId}`)
        .send({ policy_ids: [policy.body.id] });
      expect(attached.status).toBe(200);
      const refused = await authenticatedTestClient(ownerToken).delete(
        `/api/v1/api-keys/${other.id}`
      );
      expect(refused.status).toBe(403);
      const revoked = await authenticatedTestClient(ownerToken).delete(
        `/api/v1/api-keys/${allowed.id}`
      );
      expect(revoked.status).toBe(204);
    });
  });

  describe('a shared tool and its received share', () => {
    let toolId: string;
    let toolSrn: string;
    let shareId: string;
    let otherShareId: string;
    let granteeKey: string;

    const createTool = async (name: string) => {
      const res = await admin()
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name,
          type: 'client',
          parameters: { type: 'object', properties: {} },
        });
      expect(res.status).toBe(201);
      return res.body as { id: string; srn: string };
    };

    const shareTool = async (srn: string) => {
      const res = await admin()
        .post('/api/v1/shares')
        .send({
          project_id: projectId,
          resource: srn,
          actions: ['tools:GetTool'],
          grantee: granteeId,
        });
      expect(res.status).toBe(201);
      expect(res.body.srn).toBe(
        `srn:project/${projectId}/share/${res.body.id}`
      );
      const accepted = await authenticatedTestClient(granteeKey).post(
        `/api/v1/shares/${res.body.id}/accept`
      );
      expect(accepted.status).toBe(200);
      return res.body.id as string;
    };

    beforeAll(async () => {
      const key = await admin()
        .post('/api/v1/api-keys')
        .send({ name: 'srn grantee', project_id: granteeId });
      granteeKey = key.body.key;
      const tool = await createTool('srn-shared-tool');
      toolId = tool.id;
      toolSrn = tool.srn;
      shareId = await shareTool(toolSrn);
      otherShareId = await shareTool((await createTool('srn-other-tool')).srn);
    });

    test('publisher and grantee read the same srn', async () => {
      const publisher = await admin().get(`/api/v1/tools/${toolId}`);
      const grantee = await authenticatedTestClient(granteeKey).get(
        `/api/v1/tools/${toolId}`
      );
      expect(grantee.status).toBe(200);
      expect(publisher.body.srn).toBe(toolSrn);
      expect(grantee.body.srn).toBe(toolSrn);
    });

    test('the grantee reads the share as its received share', async () => {
      const read = await authenticatedTestClient(granteeKey).get(
        `/api/v1/shares/${shareId}`
      );
      expect(read.status).toBe(200);
      expect(read.body.srn).toBe(
        `srn:project/${granteeId}/received_share/${shareId}`
      );
      const list = await authenticatedTestClient(granteeKey)
        .get('/api/v1/shares')
        .query({ role: 'grantee' });
      expect(
        list.body.data.find((row: { id: string }) => {
          return row.id === shareId;
        }).srn
      ).toBe(read.body.srn);
    });

    test('a policy on the received share srn reaches that share only', async () => {
      const token = await allow(
        'shares:GetShare',
        `srn:project/${granteeId}/received_share/${shareId}`
      );
      const reached = await authenticatedTestClient(token)
        .get(`/api/v1/shares/${shareId}`)
        .query({ project_id: granteeId });
      expect(reached.status).toBe(200);
      expect(reached.body.srn).toBe(
        `srn:project/${granteeId}/received_share/${shareId}`
      );
      const missed = await authenticatedTestClient(token)
        .get(`/api/v1/shares/${otherShareId}`)
        .query({ project_id: granteeId });
      expect(missed.status).toBe(404);
    });
  });
});
