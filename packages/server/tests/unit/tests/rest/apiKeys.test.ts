import { authenticatedTestClient, loginAs, testClient } from '../../testClient';

describe('API Keys', () => {
  let adminToken: string;
  let aliceToken: string;
  let aliceId: string;
  let bobToken: string;
  let projectId: string;
  let policyId: string;

  beforeAll(async () => {
    await testClient
      .post('/api/v1/users/bootstrap')
      .send({ username: 'admin', password: 'supersecret' });

    adminToken = await loginAs('admin', 'supersecret');

    const aliceRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/users')
      .send({ username: 'akeyalice', password: 'alicepass' });

    aliceId = aliceRes.body.id;
    aliceToken = await loginAs('akeyalice', 'alicepass');

    await authenticatedTestClient(adminToken)
      .post('/api/v1/users')
      .send({ username: 'akeybob', password: 'bobpass' });

    bobToken = await loginAs('akeybob', 'bobpass');

    const projRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/projects')
      .send({ name: 'API Key Test Project' });

    projectId = projRes.body.id;

    const policyRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/policies')
      .send({
        document: {
          statement: [{ effect: 'Allow', action: ['files:GetFile'] }],
        },
      });

    policyId = policyRes.body.id;
  });

  describe('POST /api/v1/api-keys', () => {
    test('unauthenticated request returns 401', async () => {
      const response = await testClient
        .post('/api/v1/api-keys')
        .send({ name: 'Test' });

      expect(response.status).toBe(401);
    });

    test('missing name returns 400', async () => {
      const response = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({});

      expect(response.status).toBe(400);
    });

    test('omitting project_id creates an unscoped key (201)', async () => {
      const response = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({ name: 'No Project Key' });

      expect(response.status).toBe(201);
      expect(response.body.id).toMatch(/^key_/);
      expect(response.body.key).toMatch(/^sk_/);
    });

    test('explicit null project_id creates an unscoped key (201)', async () => {
      const response = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Null Project Key', project_id: null });

      expect(response.status).toBe(201);
      expect(response.body.id).toMatch(/^key_/);
    });

    test('invalid project_id returns 400', async () => {
      const response = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Test', project_id: 'proj_nonexistent12345' });

      expect(response.status).toBe(400);
    });

    test('invalid policy_ids returns 400', async () => {
      const response = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({
          name: 'Test',
          project_id: projectId,
          policy_ids: ['pol_nonexistent12345'],
        });

      expect(response.status).toBe(400);
    });

    test('an empty policy id is 400 VALIDATION_FAILED', async () => {
      const response = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Test', project_id: projectId, policy_ids: [''] });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('user can create an API key with project and policy', async () => {
      const response = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({
          name: 'Alice Key',
          project_id: projectId,
          policy_ids: [policyId],
        });

      expect(response.status).toBe(201);
      expect(response.body.id).toMatch(/^key_/);
      expect(response.body.name).toBe('Alice Key');
      expect(response.body.key).toMatch(/^sk_/);
      expect(response.body.key_prefix).toBeDefined();
      expect(response.body.key_prefix).toBe(response.body.key.slice(0, 8));
      expect(response.body.created_at).toBeDefined();
      expect(response.body.updated_at).toBeDefined();
      expect(response.body.user_id).toBe(aliceId);
      expect(response.body.project_id).toBe(projectId);
      expect(response.body.policy_ids).toEqual([policyId]);
    });

    /**
     * The create response is the only one that ever carries the raw key, so it
     * is the only chance a caller has to confirm the blast radius of the
     * credential it just minted. An absent `project_id` is `undefined`, which a
     * caller cannot distinguish from the `null` that means "unscoped, spans
     * every project the owner can reach" — the failure direction reads as less
     * confinement than reality.
     *
     * The spec has always promised these fields: the 201 is `ApiKeyCreated`,
     * which is `allOf[ApiKeyRecord, {key}]`, and `ApiKeyRecord` declares
     * `user_id` / `project_id` / `policy_ids`. `GET` and `LIST` return them;
     * only create omitted them, because it spread the 5-field base mapper.
     */
    test('a scoped key reports its scope on the create response', async () => {
      const response = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Scope Echo Key', project_id: projectId });

      expect(response.status).toBe(201);
      expect(response.body.project_id).toBe(projectId);
      expect(response.body.user_id).toBe(aliceId);
      expect(response.body.policy_ids).toEqual([]);
    });

    test('an unscoped key reports a null project_id on create, not an absent one', async () => {
      const response = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Unscoped Echo Key' });

      expect(response.status).toBe(201);
      expect(response.body).toHaveProperty('project_id');
      expect(response.body.project_id).toBeNull();
    });

    test('user can create a minimal API key with just name and project', async () => {
      const response = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Minimal Key', project_id: projectId });

      expect(response.status).toBe(201);
      expect(response.body.id).toMatch(/^key_/);
      expect(response.body.key).toMatch(/^sk_/);
    });

    test('empty policy_ids array creates a policy-less key', async () => {
      const response = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({
          name: 'No Policies Key',
          project_id: projectId,
          policy_ids: [],
        });

      expect(response.status).toBe(201);
      expect(response.body.id).toMatch(/^key_/);
    });

    test('admin can also create an API key', async () => {
      const response = await authenticatedTestClient(adminToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Admin Key', project_id: projectId });

      expect(response.status).toBe(201);
      expect(response.body.key).toMatch(/^sk_/);
    });
  });

  describe('GET /api/v1/api-keys/:id', () => {
    let keyId: string;
    let rawKey: string;

    beforeAll(async () => {
      const res = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({
          name: 'Get Test Key',
          project_id: projectId,
          policy_ids: [policyId],
        });

      keyId = res.body.id;
      rawKey = res.body.key;
    });

    test('unauthenticated request returns 401', async () => {
      const response = await testClient.get(`/api/v1/api-keys/${keyId}`);

      expect(response.status).toBe(401);
    });

    test('non-existent key returns 404', async () => {
      const response = await authenticatedTestClient(aliceToken).get(
        '/api/v1/api-keys/key_nonexistent12345'
      );

      expect(response.status).toBe(404);
    });

    test('other user returns 403', async () => {
      const response = await authenticatedTestClient(bobToken).get(
        `/api/v1/api-keys/${keyId}`
      );

      expect(response.status).toBe(403);
    });

    test('owner can get key details', async () => {
      const response = await authenticatedTestClient(aliceToken).get(
        `/api/v1/api-keys/${keyId}`
      );

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(keyId);
      expect(response.body.name).toBe('Get Test Key');
      expect(response.body.key_prefix).toBeDefined();
      expect(response.body.user_id).toBe(aliceId);
      expect(response.body.project_id).toBe(projectId);
      expect(response.body.policy_ids).toContain(policyId);
      expect(response.body.created_at).toBeDefined();
      expect(response.body.updated_at).toBeDefined();
    });

    test('raw key is never returned in GET response', async () => {
      const response = await authenticatedTestClient(aliceToken).get(
        `/api/v1/api-keys/${keyId}`
      );

      expect(response.body.key).toBeUndefined();
    });

    test('admin can get any key', async () => {
      const response = await authenticatedTestClient(adminToken).get(
        `/api/v1/api-keys/${keyId}`
      );

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(keyId);
    });

    test('api key bearer auth works with raw key', async () => {
      const response = await authenticatedTestClient(rawKey).get(
        `/api/v1/api-keys/${keyId}`
      );

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(keyId);
    });
  });

  describe('PUT /api/v1/api-keys/:id', () => {
    let keyId: string;

    beforeAll(async () => {
      const res = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Put Test Key', project_id: projectId });

      keyId = res.body.id;
    });

    test('unauthenticated request returns 401', async () => {
      const response = await testClient
        .put(`/api/v1/api-keys/${keyId}`)
        .send({ name: 'Updated' });

      expect(response.status).toBe(401);
    });

    test('non-existent key returns 404', async () => {
      const response = await authenticatedTestClient(aliceToken)
        .put('/api/v1/api-keys/key_nonexistent12345')
        .send({ name: 'Updated' });

      expect(response.status).toBe(404);
    });

    test('other user returns 403', async () => {
      const response = await authenticatedTestClient(bobToken)
        .put(`/api/v1/api-keys/${keyId}`)
        .send({ name: 'Updated' });

      expect(response.status).toBe(403);
    });

    test('owner can update key name', async () => {
      const response = await authenticatedTestClient(aliceToken)
        .put(`/api/v1/api-keys/${keyId}`)
        .send({ name: 'Updated Key Name' });

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(keyId);
      expect(response.body.name).toBe('Updated Key Name');
      expect(response.body.key).toBeUndefined();
    });

    test('owner can attach policies via update', async () => {
      const response = await authenticatedTestClient(aliceToken)
        .put(`/api/v1/api-keys/${keyId}`)
        .send({ policy_ids: [policyId] });

      expect(response.status).toBe(200);
      expect(response.body.policy_ids).toContain(policyId);
    });

    test('owner can re-scope key to a different project via update', async () => {
      const otherProj = await authenticatedTestClient(adminToken)
        .post('/api/v1/projects')
        .send({ name: 'Put Re-scope Project' });

      const response = await authenticatedTestClient(aliceToken)
        .put(`/api/v1/api-keys/${keyId}`)
        .send({ project_id: otherProj.body.id });

      expect(response.status).toBe(200);
      expect(response.body.project_id).toBe(otherProj.body.id);
    });

    test('owner can clear project scope with project_id null', async () => {
      const response = await authenticatedTestClient(aliceToken)
        .put(`/api/v1/api-keys/${keyId}`)
        .send({ project_id: null });

      expect(response.status).toBe(200);
      expect(response.body.project_id).toBeNull();
    });

    test('owner can re-scope an unscoped key back to a project', async () => {
      // The previous test cleared this key's scope; set it back to a project.
      const response = await authenticatedTestClient(aliceToken)
        .put(`/api/v1/api-keys/${keyId}`)
        .send({ project_id: projectId });

      expect(response.status).toBe(200);
      expect(response.body.project_id).toBe(projectId);
    });

    test('invalid policy_ids on update returns 400', async () => {
      const response = await authenticatedTestClient(aliceToken)
        .put(`/api/v1/api-keys/${keyId}`)
        .send({ policy_ids: ['pol_nonexistent12345'] });

      expect(response.status).toBe(400);
    });
  });

  describe('DELETE /api/v1/api-keys/:id', () => {
    test('unauthenticated request returns 401', async () => {
      const createRes = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Delete Unauth', project_id: projectId });

      const response = await testClient.delete(
        `/api/v1/api-keys/${createRes.body.id}`
      );

      expect(response.status).toBe(401);
    });

    test('other user returns 403', async () => {
      const createRes = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Delete Other', project_id: projectId });

      const response = await authenticatedTestClient(bobToken).delete(
        `/api/v1/api-keys/${createRes.body.id}`
      );

      expect(response.status).toBe(403);
    });

    test('non-existent key returns 404', async () => {
      const response = await authenticatedTestClient(aliceToken).delete(
        '/api/v1/api-keys/key_nonexistent12345'
      );

      expect(response.status).toBe(404);
    });

    test('owner can delete their key', async () => {
      const createRes = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Delete Me', project_id: projectId });

      const keyId = createRes.body.id;

      const deleteRes = await authenticatedTestClient(aliceToken).delete(
        `/api/v1/api-keys/${keyId}`
      );

      expect(deleteRes.status).toBe(204);

      const getRes = await authenticatedTestClient(aliceToken).get(
        `/api/v1/api-keys/${keyId}`
      );

      expect(getRes.status).toBe(404);
    });

    test('admin can delete any key', async () => {
      const createRes = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Admin Delete Me', project_id: projectId });

      const keyId = createRes.body.id;

      const deleteRes = await authenticatedTestClient(adminToken).delete(
        `/api/v1/api-keys/${keyId}`
      );

      expect(deleteRes.status).toBe(204);
    });
  });

  describe('GET /api/v1/api-keys', () => {
    let aliceKeyId: string;
    let bobKeyId: string;
    let scopedProjectId: string;
    let scopedKeyId: string;
    let rawScopedKey: string;
    let bobScopedKeyId: string;

    beforeAll(async () => {
      const aliceKeyRes = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Alice List Key', project_id: projectId });

      aliceKeyId = aliceKeyRes.body.id;

      const bobKeyRes = await authenticatedTestClient(bobToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Bob List Key', project_id: projectId });

      bobKeyId = bobKeyRes.body.id;

      const projRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/projects')
        .send({ name: 'List Keys Project' });

      scopedProjectId = projRes.body.id;

      const scopedKeyRes = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Scoped List Key', project_id: scopedProjectId });

      scopedKeyId = scopedKeyRes.body.id;
      rawScopedKey = scopedKeyRes.body.key;

      const bobScopedKeyRes = await authenticatedTestClient(bobToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Bob Scoped List Key', project_id: scopedProjectId });

      bobScopedKeyId = bobScopedKeyRes.body.id;
    });

    test('unauthenticated request returns 401', async () => {
      const response = await testClient.get('/api/v1/api-keys');

      expect(response.status).toBe(401);
    });

    test('admin can list all API keys', async () => {
      const response =
        await authenticatedTestClient(adminToken).get('/api/v1/api-keys');

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.data)).toBe(true);
      const ids = response.body.data.map((k: { id: string }) => {
        return k.id;
      });
      expect(ids).toContain(aliceKeyId);
      expect(ids).toContain(bobKeyId);
      expect(ids).toContain(scopedKeyId);
    });

    test('regular user sees only their own API keys', async () => {
      const response =
        await authenticatedTestClient(aliceToken).get('/api/v1/api-keys');

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.data)).toBe(true);
      const ids = response.body.data.map((k: { id: string }) => {
        return k.id;
      });
      expect(ids).toContain(aliceKeyId);
      expect(ids).toContain(scopedKeyId);
      expect(ids).not.toContain(bobKeyId);
    });

    test('API key scoped to a project only sees keys scoped to that project', async () => {
      const response =
        await authenticatedTestClient(rawScopedKey).get('/api/v1/api-keys');

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.data)).toBe(true);
      const ids = response.body.data.map((k: { id: string }) => {
        return k.id;
      });
      expect(ids).toContain(scopedKeyId);
      expect(ids).not.toContain(aliceKeyId);
      expect(ids).not.toContain(bobKeyId);
    });

    // Confinement to a project is not the same as authority over it. Every
    // item route on this module is owner-or-admin, and a credential holding
    // none of that authority listed the whole project's key inventory —
    // prefixes, owners and policy attachments for everyone in it.
    test("a scoped key does not see another user's key in the same project", async () => {
      const response =
        await authenticatedTestClient(rawScopedKey).get('/api/v1/api-keys');

      expect(response.status).toBe(200);
      const ids = response.body.data.map((k: { id: string }) => {
        return k.id;
      });
      expect(ids).toContain(scopedKeyId);
      expect(ids).not.toContain(bobScopedKeyId);
    });

    // The narrowing is a default, not a ceiling: a principal actually granted
    // the project-wide list action still gets the inventory it is entitled to.
    test('a scoped key granted the list action sees the whole project', async () => {
      const listPolicyRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [
              {
                effect: 'Allow',
                action: ['api-keys:ListApiKeys'],
                resource: [`srn:project/${scopedProjectId}`],
              },
            ],
          },
        });

      // A key is bounded by its owner's permissions, so the grant has to exist
      // on both — the key's own policy alone would be intersected away. Its own
      // user, so no other test's principal is altered.
      const listerRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/users')
        .send({ username: 'akeylister', password: 'listerpass' });
      await authenticatedTestClient(adminToken)
        .put(`/api/v1/users/${listerRes.body.id}/policies`)
        .send({ policy_ids: [listPolicyRes.body.id] });
      const listerToken = await loginAs('akeylister', 'listerpass');

      const listerKeyRes = await authenticatedTestClient(listerToken)
        .post('/api/v1/api-keys')
        .send({
          name: 'Project Lister Key',
          project_id: scopedProjectId,
          policy_ids: [listPolicyRes.body.id],
        });

      const response = await authenticatedTestClient(listerKeyRes.body.key).get(
        '/api/v1/api-keys'
      );

      expect(response.status).toBe(200);
      const ids = response.body.data.map((k: { id: string }) => {
        return k.id;
      });
      expect(ids).toContain(bobScopedKeyId);
      expect(ids).not.toContain(aliceKeyId);
    });

    test('response includes expected fields', async () => {
      const response =
        await authenticatedTestClient(aliceToken).get('/api/v1/api-keys');

      expect(response.status).toBe(200);
      const key = response.body.data.find((k: { id: string }) => {
        return k.id === scopedKeyId;
      });
      expect(key).toBeDefined();
      expect(key.id).toMatch(/^key_/);
      expect(key.name).toBe('Scoped List Key');
      expect(key.key_prefix).toBeDefined();
      expect(key.user_id).toBeDefined();
      expect(key.project_id).toBe(scopedProjectId);
      expect(Array.isArray(key.policy_ids)).toBe(true);
      expect(key.created_at).toBeDefined();
      expect(key.updated_at).toBeDefined();
      expect(key.key).toBeUndefined();
    });
  });

  describe('API key project scoping', () => {
    let projectAId: string;
    let rawKey: string;

    beforeAll(async () => {
      const projARes = await authenticatedTestClient(adminToken)
        .post('/api/v1/projects')
        .send({ name: 'Scope Project A' });

      projectAId = projARes.body.id;

      await authenticatedTestClient(adminToken)
        .post('/api/v1/projects')
        .send({ name: 'Scope Project B' });

      // Give alice a policy that allows listing projects and files
      const listPolicyRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [
              {
                effect: 'Allow',
                action: ['projects:ListProjects', 'files:GetFile'],
              },
            ],
          },
        });

      await authenticatedTestClient(adminToken)
        .put(`/api/v1/users/${aliceId}/policies`)
        .send({ policy_ids: [listPolicyRes.body.id] });

      const keyRes = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Scoped Key', project_id: projectAId });

      rawKey = keyRes.body.key;
    });

    test('api key scoped to project only sees that project when listing', async () => {
      const response =
        await authenticatedTestClient(rawKey).get('/api/v1/projects');

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.data)).toBe(true);
      expect(response.body.data.length).toBe(1);
      expect(response.body.data[0].id).toBe(projectAId);
    });

    test('a policy-less key falls back to the owning user policies for getPolicies', async () => {
      // The key itself has no policy_ids, so files.ts's `authUser.getPolicies`
      // call reads alice's own user-level policies alone (no cap narrows them)
      // to evaluate `files:GetFile` access.
      const response = await authenticatedTestClient(rawKey).get(
        `/api/v1/files?project_id=${projectAId}`
      );

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.data)).toBe(true);
    });

    afterAll(async () => {
      // Detach alice's project-listing policy so it doesn't bleed into other tests
      await authenticatedTestClient(adminToken)
        .put(`/api/v1/users/${aliceId}/policies`)
        .send({ policy_ids: [] });
    });
  });

  describe('Unscoped API keys (no project scope)', () => {
    let projX: string;
    let projY: string;
    let listAllPolicyId: string;

    beforeAll(async () => {
      const xRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/projects')
        .send({ name: 'Unscoped Project X' });
      projX = xRes.body.id;

      const yRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/projects')
        .send({ name: 'Unscoped Project Y' });
      projY = yRes.body.id;

      // A user-level policy allowing alice to list projects everywhere.
      const listAllRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [{ effect: 'Allow', action: ['projects:ListProjects'] }],
          },
        });
      listAllPolicyId = listAllRes.body.id;

      await authenticatedTestClient(adminToken)
        .put(`/api/v1/users/${aliceId}/policies`)
        .send({ policy_ids: [listAllPolicyId] });
    });

    afterAll(async () => {
      await authenticatedTestClient(adminToken)
        .put(`/api/v1/users/${aliceId}/policies`)
        .send({ policy_ids: [] });
    });

    test('GET on an unscoped key reports project_id null', async () => {
      const create = await authenticatedTestClient(adminToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Unscoped GET Key' });

      const get = await authenticatedTestClient(adminToken).get(
        `/api/v1/api-keys/${create.body.id}`
      );

      expect(get.status).toBe(200);
      expect(get.body.project_id).toBeNull();
    });

    test('list shows unscoped keys with project_id null', async () => {
      const create = await authenticatedTestClient(adminToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Unscoped List Key' });

      const list =
        await authenticatedTestClient(adminToken).get('/api/v1/api-keys');
      const found = list.body.data.find((k: { id: string }) => {
        return k.id === create.body.id;
      });
      expect(found).toBeDefined();
      expect(found.project_id).toBeNull();
    });

    test('unscoped admin key can reach more than one project', async () => {
      const create = await authenticatedTestClient(adminToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Unscoped Admin Span Key' });
      const raw = create.body.key;

      const res = await authenticatedTestClient(raw).get('/api/v1/projects');

      expect(res.status).toBe(200);
      const ids = res.body.data.map((p: { id: string }) => {
        return p.id;
      });
      expect(ids).toContain(projX);
      expect(ids).toContain(projY);
    });

    test('unscoped key owned by a regular user spans the projects the user can access', async () => {
      const create = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Unscoped Alice Span Key' });
      const raw = create.body.key;

      const res = await authenticatedTestClient(raw).get('/api/v1/projects');

      expect(res.status).toBe(200);
      const ids = res.body.data.map((p: { id: string }) => {
        return p.id;
      });
      expect(ids).toContain(projX);
      expect(ids).toContain(projY);
    });

    test('a key policy narrows an unscoped key to the intersection with owner policies', async () => {
      // Key policy allows ListProjects only on project X. Intersected with
      // alice's allow-everywhere ListProjects, the key can see X but not Y.
      const keyPolicyRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [
              {
                effect: 'Allow',
                action: ['projects:ListProjects'],
                resource: [`srn:project/${projX}`],
              },
            ],
          },
        });

      const create = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({
          name: 'Unscoped Narrowed Key',
          policy_ids: [keyPolicyRes.body.id],
        });
      const raw = create.body.key;

      const res = await authenticatedTestClient(raw).get('/api/v1/projects');

      expect(res.status).toBe(200);
      const ids = res.body.data.map((p: { id: string }) => {
        return p.id;
      });
      expect(ids).toContain(projX);
      expect(ids).not.toContain(projY);
    });

    test('an unscoped key cannot exceed an owner who has no permissions', async () => {
      // bob is a regular user with no attached policies.
      const create = await authenticatedTestClient(bobToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Unscoped Bob Key' });
      const raw = create.body.key;

      const res = await authenticatedTestClient(raw).get('/api/v1/projects');

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(0);
    });
  });

  /**
   * Every resource route honours a scoped credential's project binding,
   * but key management itself did not. `POST /api-keys` is self-service — it
   * runs `requireAuth` and nothing else — so a credential confined to project A
   * could mint a **new unscoped key** for the same owning user and walk out of
   * its own boundary in one call. The item routes had the mirror hole: they gate
   * on owner-or-admin only, so a scoped credential could read, re-scope, or
   * delete its owner's keys in any other project.
   *
   * That is the whole boundary, not a message-quality issue: a fronting service
   * holding a per-tenant key is only confined if it cannot mint its way out.
   */
  describe('credential project scope confines api-key management', () => {
    let projectA: string;
    let projectB: string;
    let scopedKey: string;
    let scopedKeyId: string;
    let projectBKeyId: string;
    let unscopedKeyId: string;

    beforeAll(async () => {
      const projARes = await authenticatedTestClient(adminToken)
        .post('/api/v1/projects')
        .send({ name: 'Key Scope Project A' });
      projectA = projARes.body.id;

      const projBRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/projects')
        .send({ name: 'Key Scope Project B' });
      projectB = projBRes.body.id;

      const scopedRes = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Scope A Key', project_id: projectA });
      scopedKey = scopedRes.body.key;
      scopedKeyId = scopedRes.body.id;

      const projectBKeyRes = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Scope B Key', project_id: projectB });
      projectBKeyId = projectBKeyRes.body.id;

      const unscopedRes = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Alice Unscoped Key' });
      unscopedKeyId = unscopedRes.body.id;
    });

    describe('POST /api/v1/api-keys', () => {
      test('a scoped key cannot mint a key for another project', async () => {
        const res = await authenticatedTestClient(scopedKey)
          .post('/api/v1/api-keys')
          .send({ name: 'Escape To B', project_id: projectB });

        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('API_KEY_PROJECT_SCOPE');
        expect(res.body.error.meta.scoped_project).toBe(projectA);
        expect(res.body.error.meta.requested_project).toBe(projectB);
      });

      test('a scoped key cannot mint an unscoped key', async () => {
        const res = await authenticatedTestClient(scopedKey)
          .post('/api/v1/api-keys')
          .send({ name: 'Escape Unscoped', project_id: null });

        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('API_KEY_PROJECT_SCOPE');
        expect(res.body.error.meta.scoped_project).toBe(projectA);
        expect(res.body.error.meta.requested_project).toBeNull();
      });

      test('omitting project_id mints a key scoped to the credential project', async () => {
        const res = await authenticatedTestClient(scopedKey)
          .post('/api/v1/api-keys')
          .send({ name: 'Rotated A Key' });

        expect(res.status).toBe(201);
        expect(res.body.project_id).toBe(projectA);
        expect(res.body.key).toBeDefined();
      });

      test('naming the credential own project is accepted', async () => {
        const res = await authenticatedTestClient(scopedKey)
          .post('/api/v1/api-keys')
          .send({ name: 'Explicit A Key', project_id: projectA });

        expect(res.status).toBe(201);
        expect(res.body.project_id).toBe(projectA);
      });
    });

    describe('GET /api/v1/api-keys/:api_key_id', () => {
      test('a scoped key cannot read its owner key in another project', async () => {
        const res = await authenticatedTestClient(scopedKey).get(
          `/api/v1/api-keys/${projectBKeyId}`
        );

        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('API_KEY_PROJECT_SCOPE');
        expect(res.body.error.meta.requested_project).toBe(projectB);
      });

      test('a scoped key cannot read its owner unscoped key', async () => {
        const res = await authenticatedTestClient(scopedKey).get(
          `/api/v1/api-keys/${unscopedKeyId}`
        );

        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('API_KEY_PROJECT_SCOPE');
        expect(res.body.error.meta.requested_project).toBeNull();
      });

      test('a scoped key can read a key in its own project', async () => {
        const res = await authenticatedTestClient(scopedKey).get(
          `/api/v1/api-keys/${scopedKeyId}`
        );

        expect(res.status).toBe(200);
        expect(res.body.id).toBe(scopedKeyId);
        expect(res.body.project_id).toBe(projectA);
      });
    });

    describe('PUT /api/v1/api-keys/:api_key_id', () => {
      test('a scoped key cannot clear its own project binding', async () => {
        const res = await authenticatedTestClient(scopedKey)
          .put(`/api/v1/api-keys/${scopedKeyId}`)
          .send({ project_id: null });

        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('API_KEY_PROJECT_SCOPE');
        expect(res.body.error.meta.requested_project).toBeNull();

        const check = await authenticatedTestClient(aliceToken).get(
          `/api/v1/api-keys/${scopedKeyId}`
        );
        expect(check.body.project_id).toBe(projectA);
      });

      test('a scoped key cannot re-scope its own key to another project', async () => {
        const res = await authenticatedTestClient(scopedKey)
          .put(`/api/v1/api-keys/${scopedKeyId}`)
          .send({ project_id: projectB });

        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('API_KEY_PROJECT_SCOPE');
        expect(res.body.error.meta.requested_project).toBe(projectB);
      });

      test('a scoped key cannot update a key in another project', async () => {
        const res = await authenticatedTestClient(scopedKey)
          .put(`/api/v1/api-keys/${projectBKeyId}`)
          .send({ name: 'Renamed From A' });

        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('API_KEY_PROJECT_SCOPE');
        expect(res.body.error.meta.requested_project).toBe(projectB);
      });

      test('a scoped key can rename a key in its own project', async () => {
        const res = await authenticatedTestClient(scopedKey)
          .put(`/api/v1/api-keys/${scopedKeyId}`)
          .send({ name: 'Scope A Key Renamed' });

        expect(res.status).toBe(200);
        expect(res.body.name).toBe('Scope A Key Renamed');
        expect(res.body.project_id).toBe(projectA);
      });
    });

    describe('DELETE /api/v1/api-keys/:api_key_id', () => {
      test('a scoped key cannot delete a key in another project', async () => {
        const res = await authenticatedTestClient(scopedKey).delete(
          `/api/v1/api-keys/${projectBKeyId}`
        );

        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('API_KEY_PROJECT_SCOPE');

        const check = await authenticatedTestClient(aliceToken).get(
          `/api/v1/api-keys/${projectBKeyId}`
        );
        expect(check.status).toBe(200);
      });

      test('a scoped key can delete a key in its own project', async () => {
        const create = await authenticatedTestClient(aliceToken)
          .post('/api/v1/api-keys')
          .send({ name: 'Disposable A Key', project_id: projectA });

        const res = await authenticatedTestClient(scopedKey).delete(
          `/api/v1/api-keys/${create.body.id}`
        );

        expect(res.status).toBe(204);
      });
    });

    test('an unscoped credential is unaffected', async () => {
      const create = await authenticatedTestClient(aliceToken)
        .post('/api/v1/api-keys')
        .send({ name: 'Alice Unscoped Minter' });

      const res = await authenticatedTestClient(create.body.key)
        .post('/api/v1/api-keys')
        .send({ name: 'Minted From Unscoped', project_id: projectB });

      expect(res.status).toBe(201);
      expect(res.body.project_id).toBe(projectB);
    });
  });
});
