import { isolateMemory } from '../../fixtures/memoryWrites';
import { SRN_PATTERN_CASES } from '../../fixtures/srnPatternCases';
import { authenticatedTestClient, loginAs, testClient } from '../../testClient';

/**
 * A memory is `srn:project/<pid>/memory_store/<sid>/memory/<id>`: reading it
 * by id and finding it in its store's list answer alike for every pattern of
 * the shared table, as an `Allow` and as a `Deny`.
 */
describe('a memory is named under its store', () => {
  const ACTIONS = ['memories:GetMemory', 'memories:ListMemories'];
  let adminToken: string;
  let userToken: string;
  let policyId: string;
  let projectId: string;
  let memoryStoreId: string;
  let memoryId: string;

  beforeAll(async () => {
    await testClient
      .post('/api/v1/users/bootstrap')
      .send({ username: 'memnestedadmin', password: 'supersecret' });
    adminToken = await loginAs('memnestedadmin', 'supersecret');
    const admin = authenticatedTestClient(adminToken);

    const project = await admin
      .post('/api/v1/projects')
      .send({ name: 'Memory nested names' });
    projectId = project.body.id;
    const store = await admin
      .post('/api/v1/memory-stores')
      .send({ project_id: projectId, name: 'nested', tags: { team: 'eng' } });
    expect(store.status).toBe(201);
    memoryStoreId = store.body.id;
    const memory = await admin
      .post('/api/v1/memories')
      .send({ memory_store_id: memoryStoreId, content: 'A nested fact.' });
    expect(memory.status).toBe(201);
    memoryId = memory.body.id;
    await isolateMemory({ memoryId });

    const policy = await admin.post('/api/v1/policies').send({
      document: { statement: [{ effect: 'Allow', action: ACTIONS }] },
    });
    expect(policy.status).toBe(201);
    policyId = policy.body.id;
    const user = await admin
      .post('/api/v1/users')
      .send({ username: 'memnesteduser', password: 'memnestedpass' });
    await admin
      .put(`/api/v1/users/${user.body.id}/policies`)
      .send({ policy_ids: [policyId] });
    userToken = await loginAs('memnesteduser', 'memnestedpass');
  });

  /** The table's pattern, naming this test's project, store and memory. */
  const named = (pattern: string): string => {
    return pattern
      .replace(/prj_a(?=\/|$)/g, projectId)
      .replace(/mst_1(?=\/|$)/g, memoryStoreId)
      .replace(/mem_1(?=\/|$)/g, memoryId);
  };

  const statements = (effect: 'Allow' | 'Deny', pattern: string) => {
    return effect === 'Allow'
      ? [{ effect, action: ACTIONS, resource: [pattern] }]
      : [
          { effect: 'Allow', action: ACTIONS },
          { effect, action: ACTIONS, resource: [pattern] },
        ];
  };

  const patterns = [
    ...new Set(
      SRN_PATTERN_CASES.map(({ pattern }) => {
        return pattern;
      })
    ),
  ];

  describe.each(['Allow', 'Deny'] as const)('as an %s', (effect) => {
    test.each(patterns)('%s', async (pattern) => {
      const updated = await authenticatedTestClient(adminToken)
        .put(`/api/v1/policies/${policyId}`)
        .send({ document: { statement: statements(effect, named(pattern)) } });
      // A pattern policy validation refuses grants nothing to compare.
      if (updated.status !== 200) {
        expect(updated.status).toBe(400);
        return;
      }

      const user = authenticatedTestClient(userToken);
      const read = await user.get(`/api/v1/memories/${memoryId}`);
      const list = await user.get(
        `/api/v1/memories?memory_store_id=${memoryStoreId}`
      );
      const listed =
        list.status === 200 &&
        list.body.data.some((entry: { id: string }) => {
          return entry.id === memoryId;
        });

      expect([200, 403, 404]).toContain(read.status);
      expect(read.status === 200).toBe(listed);
    });
  });

  test('a policy on the store reaches its memory', async () => {
    const updated = await authenticatedTestClient(adminToken)
      .put(`/api/v1/policies/${policyId}`)
      .send({
        document: {
          statement: statements(
            'Allow',
            `srn:project/${projectId}/memory_store/${memoryStoreId}`
          ),
        },
      });
    expect(updated.status).toBe(200);

    const read = await authenticatedTestClient(userToken).get(
      `/api/v1/memories/${memoryId}`
    );

    expect(read.status).toBe(200);
    expect(read.body.id).toBe(memoryId);
  });

  test('a Deny on the memory name refuses it under a store Allow', async () => {
    const updated = await authenticatedTestClient(adminToken)
      .put(`/api/v1/policies/${policyId}`)
      .send({
        document: {
          statement: [
            {
              effect: 'Allow',
              action: ACTIONS,
              resource: [
                `srn:project/${projectId}/memory_store/${memoryStoreId}`,
              ],
            },
            {
              effect: 'Deny',
              action: ACTIONS,
              resource: [
                `srn:project/${projectId}/memory_store/${memoryStoreId}/memory/${memoryId}`,
              ],
            },
          ],
        },
      });
    expect(updated.status).toBe(200);

    const read = await authenticatedTestClient(userToken).get(
      `/api/v1/memories/${memoryId}`
    );

    expect(read.status).toBe(403);
  });

  test('returns 401 without a token', async () => {
    const read = await testClient.get(`/api/v1/memories/${memoryId}`);
    expect(read.status).toBe(401);
  });
});
