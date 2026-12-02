import { isolateMemory } from '../../fixtures/memoryWrites';
import { authenticatedTestClient, loginAs, testClient } from '../../testClient';

/**
 * Memory stores and memories evaluate `iam:ResourceTag/<key>` conditions the
 * way every other tagged resource does. Two tag bags meet on the entry routes:
 * the entry's own, and its memory store's — an entry is never more visible than the
 * memory store holding it, so a condition that hides a memory store hides its entries too.
 */
describe('Tag conditions on memoryStores and memories', () => {
  let adminToken: string;
  let restrictedToken: string;
  let projectId: string;
  let financeMemoryStoreId: string;
  let engMemoryStoreId: string;
  let engEntryId: string;
  let financeTaggedEntryId: string;

  const createMemoryStore = async (args: {
    name: string;
    tags: Record<string, string>;
  }) => {
    const res = await authenticatedTestClient(adminToken)
      .post('/api/v1/memory-stores')
      .send({ project_id: projectId, name: args.name, tags: args.tags });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const createEntry = async (args: {
    memoryStoreId: string;
    content: string;
    tags?: Record<string, string>;
  }) => {
    const res = await authenticatedTestClient(adminToken)
      .post('/api/v1/memories')
      .send({
        memory_store_id: args.memoryStoreId,
        content: args.content,
        tags: args.tags,
      });
    expect(res.status).toBe(201);
    // The test embedding server answers every text with the same vector, so
    // without this every second entry in a memory store is a "duplicate".
    await isolateMemory({ memoryId: res.body.id as string });
    return res.body.id as string;
  };

  beforeAll(async () => {
    await testClient
      .post('/api/v1/users/bootstrap')
      .send({ username: 'memtagadmin', password: 'supersecret' });
    adminToken = await loginAs('memtagadmin', 'supersecret');

    const projectRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/projects')
      .send({ name: 'MemoryStore Tag Conditions' });
    projectId = projectRes.body.id;

    financeMemoryStoreId = await createMemoryStore({
      name: 'payroll-notes',
      tags: { team: 'finance' },
    });
    engMemoryStoreId = await createMemoryStore({
      name: 'oncall-notes',
      tags: { team: 'eng' },
    });

    await createEntry({
      memoryStoreId: financeMemoryStoreId,
      content: 'Payroll runs on the 25th of each month.',
    });
    engEntryId = await createEntry({
      memoryStoreId: engMemoryStoreId,
      content: 'The on-call rotation changes every Monday.',
    });
    // Lives in the eng memory store but carries the excluded tag itself, which is
    // what separates entry-level matching from container-level matching.
    financeTaggedEntryId = await createEntry({
      memoryStoreId: engMemoryStoreId,
      content: 'Contractor invoices are approved by finance.',
      tags: { team: 'finance' },
    });

    const userRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/users')
      .send({ username: 'memtagrestricted', password: 'memtagpass' });

    const policyRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/policies')
      .send({
        document: {
          statement: [
            {
              effect: 'Allow',
              action: [
                'memories:ListMemoryStores',
                'memories:GetMemoryStore',
                'memories:ListMemories',
                'memories:ExportMemories',
                'memories:GetMemory',
                'knowledge:SearchKnowledge',
              ],
              resource: [`srn:project/${projectId}`],
              condition: {
                StringNotEquals: { 'iam:ResourceTag/team': 'finance' },
              },
            },
          ],
        },
      });
    expect(policyRes.status).toBe(201);

    await authenticatedTestClient(adminToken)
      .put(`/api/v1/users/${userRes.body.id}/policies`)
      .send({ policy_ids: [policyRes.body.id] });

    restrictedToken = await loginAs('memtagrestricted', 'memtagpass');
  });

  describe('GET /api/v1/memory-stores', () => {
    test('omits a memoryStore the condition excludes', async () => {
      const response = await authenticatedTestClient(restrictedToken)
        .get('/api/v1/memory-stores')
        .query({ project_id: projectId });

      expect(response.status).toBe(200);
      const ids = response.body.data.map((m: { id: string }) => {
        return m.id;
      });
      expect(ids).toContain(engMemoryStoreId);
      expect(ids).not.toContain(financeMemoryStoreId);
    });

    test('admin sees both, so the omission above is the policy', async () => {
      const response = await authenticatedTestClient(adminToken)
        .get('/api/v1/memory-stores')
        .query({ project_id: projectId });

      const ids = response.body.data.map((m: { id: string }) => {
        return m.id;
      });
      expect(ids).toEqual(
        expect.arrayContaining([engMemoryStoreId, financeMemoryStoreId])
      );
    });
  });

  describe('GET /api/v1/memory-stores/:memory_store_id', () => {
    test('returns the permitted memoryStore', async () => {
      const response = await authenticatedTestClient(restrictedToken).get(
        `/api/v1/memory-stores/${engMemoryStoreId}`
      );

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(engMemoryStoreId);
    });

    test('403s on the excluded memoryStore', async () => {
      const response = await authenticatedTestClient(restrictedToken).get(
        `/api/v1/memory-stores/${financeMemoryStoreId}`
      );

      expect(response.status).toBe(403);
    });
  });

  describe('GET /api/v1/memories', () => {
    test('omits an entry whose own tags the condition excludes', async () => {
      const response = await authenticatedTestClient(restrictedToken)
        .get('/api/v1/memories')
        .query({ memory_store_id: engMemoryStoreId });

      expect(response.status).toBe(200);
      const ids = response.body.data.map((e: { id: string }) => {
        return e.id;
      });
      expect(ids).toContain(engEntryId);
      expect(ids).not.toContain(financeTaggedEntryId);
    });

    test('403s on an excluded memoryStore, so its entries stay unreachable', async () => {
      const response = await authenticatedTestClient(restrictedToken)
        .get('/api/v1/memories')
        .query({ memory_store_id: financeMemoryStoreId });

      expect(response.status).toBe(403);
    });
  });

  describe('GET /api/v1/memory-stores/:memory_store_id/export', () => {
    test('the file holds the rows the listing holds, not the store', async () => {
      const response = await authenticatedTestClient(restrictedToken)
        .get(`/api/v1/memory-stores/${engMemoryStoreId}/export`)
        .buffer(true)
        .parse((raw, callback) => {
          let text = '';
          raw.on('data', (chunk: Buffer) => {
            text += chunk.toString('utf8');
          });
          raw.on('end', () => {
            callback(null, text);
          });
        });

      expect(response.status).toBe(200);
      const ids = String(response.body)
        .split('\n')
        .filter((line) => {
          return line.trim().length > 0;
        })
        .map((line) => {
          return (JSON.parse(line) as { id: string }).id;
        });
      expect(ids).toContain(engEntryId);
      expect(ids).not.toContain(financeTaggedEntryId);
    });
  });

  describe('GET /api/v1/memories/:memory_id', () => {
    test('403s on an entry carrying the excluded tag', async () => {
      const response = await authenticatedTestClient(restrictedToken).get(
        `/api/v1/memories/${financeTaggedEntryId}`
      );

      expect(response.status).toBe(403);
    });

    test('returns a permitted entry', async () => {
      const response = await authenticatedTestClient(restrictedToken).get(
        `/api/v1/memories/${engEntryId}`
      );

      expect(response.status).toBe(200);
    });
  });

  describe('POST /api/v1/knowledge/search', () => {
    const searchBody = () => {
      return { project_id: projectId, memory_store_ids: [] as string[] };
    };

    test('returns only entries the policy permits', async () => {
      const response = await authenticatedTestClient(restrictedToken)
        .post('/api/v1/knowledge/search')
        .send({
          ...searchBody(),
          memory_store_ids: [financeMemoryStoreId, engMemoryStoreId],
          limit: 50,
        });

      expect(response.status).toBe(200);
      const ids = response.body.results.map((r: { memory_id: string }) => {
        return r.memory_id;
      });
      expect(ids).toContain(engEntryId);
      expect(ids).not.toContain(financeTaggedEntryId);
    });

    test('admin, same query, sees every entry', async () => {
      const response = await authenticatedTestClient(adminToken)
        .post('/api/v1/knowledge/search')
        .send({
          ...searchBody(),
          memory_store_ids: [financeMemoryStoreId, engMemoryStoreId],
          limit: 50,
        });

      const ids = response.body.results.map((r: { memory_id: string }) => {
        return r.memory_id;
      });
      expect(ids).toEqual(
        expect.arrayContaining([engEntryId, financeTaggedEntryId])
      );
      expect(response.body.results.length).toBe(3);
    });
  });

  /**
   * Each memory's chain decides its store's bag under the memory's own type,
   * so an `Allow` reaching every store by type opens the listing route while
   * a tag `Allow` still has to hold for the store each memory sits in.
   */
  describe('GET /api/v1/memories with an Allow conditioned on a store tag', () => {
    let storeTagToken: string;
    let taggedStoreId: string;
    let otherStoreId: string;
    let inTaggedStoreId: string;
    let inOtherStoreId: string;

    beforeAll(async () => {
      const project = await authenticatedTestClient(adminToken)
        .post('/api/v1/projects')
        .send({ name: 'Store Tag Allow' });
      const storeProjectId = project.body.id as string;
      const store = async (tags: Record<string, string>) => {
        const res = await authenticatedTestClient(adminToken)
          .post('/api/v1/memory-stores')
          .send({ project_id: storeProjectId, name: tags.team, tags });
        expect(res.status).toBe(201);
        return res.body.id as string;
      };
      taggedStoreId = await store({ team: 'ops' });
      otherStoreId = await store({ team: 'sales' });
      inTaggedStoreId = await createEntry({
        memoryStoreId: taggedStoreId,
        content: 'Deploys freeze on Fridays.',
        tags: { team: 'ops' },
      });
      inOtherStoreId = await createEntry({
        memoryStoreId: otherStoreId,
        content: 'Quotes expire after thirty days.',
        tags: { team: 'ops' },
      });

      const user = await authenticatedTestClient(adminToken)
        .post('/api/v1/users')
        .send({ username: 'memstoretag', password: 'memstoretagpass' });
      const resource = [`srn:project/${storeProjectId}`];
      const policy = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [
              {
                effect: 'Allow',
                action: ['memories:ListMemories'],
                resource,
                condition: {
                  StringEquals: { 'iam:ResourceType': 'memory_store' },
                },
              },
              {
                effect: 'Allow',
                action: ['memories:ListMemories'],
                resource,
                condition: { StringEquals: { 'iam:ResourceTag/team': 'ops' } },
              },
            ],
          },
        });
      expect(policy.status).toBe(201);
      await authenticatedTestClient(adminToken)
        .put(`/api/v1/users/${user.body.id}/policies`)
        .send({ policy_ids: [policy.body.id] });
      storeTagToken = await loginAs('memstoretag', 'memstoretagpass');
    });

    const listIds = async (memoryStoreId: string) => {
      const response = await authenticatedTestClient(storeTagToken)
        .get('/api/v1/memories')
        .query({ memory_store_id: memoryStoreId });
      expect(response.status).toBe(200);
      return response.body.data.map((e: { id: string }) => {
        return e.id;
      });
    };

    test('lists the memories of a store carrying the tag', async () => {
      expect(await listIds(taggedStoreId)).toEqual([inTaggedStoreId]);
    });

    test('lists none of a store without it, whatever its memories carry', async () => {
      expect(await listIds(otherStoreId)).not.toContain(inOtherStoreId);
    });
  });

  /**
   * A search spanning stores decides each memory's store bag under the
   * memory's type, as `GET /memories/{id}` does: it returns exactly the
   * memories that route allows, and probes only from one it allows.
   */
  describe.each([
    {
      name: 'an Allow on the store type and a tag Allow',
      username: 'memsearchallow',
      statements: [
        {
          effect: 'Allow',
          condition: { StringEquals: { 'iam:ResourceType': 'memory_store' } },
        },
        {
          effect: 'Allow',
          condition: { StringEquals: { 'iam:ResourceTag/team': 'ops' } },
        },
      ],
      readable: ['opsA', 'opsB'],
    },
    {
      name: 'a Deny on the memory type and a store tag',
      username: 'memsearchdeny',
      statements: [
        { effect: 'Allow' },
        {
          effect: 'Deny',
          condition: {
            StringEquals: {
              'iam:ResourceType': 'memory',
              'iam:ResourceTag/team': 'sales',
            },
          },
        },
      ],
      readable: ['opsA', 'opsB'],
    },
  ])(
    'POST /api/v1/knowledge/search with $name',
    ({ username, statements, readable }) => {
      let token: string;
      let searchProjectId: string;
      const ids: Record<string, string> = {};

      beforeAll(async () => {
        const project = await authenticatedTestClient(adminToken)
          .post('/api/v1/projects')
          .send({ name: 'Store Tag Search' });
        searchProjectId = project.body.id as string;
        const store = async (team: string) => {
          const res = await authenticatedTestClient(adminToken)
            .post('/api/v1/memory-stores')
            .send({ project_id: searchProjectId, name: team, tags: { team } });
          expect(res.status).toBe(201);
          return res.body.id as string;
        };
        const opsStoreId = await store('ops');
        const salesStoreId = await store('sales');
        const memoryIn = (memoryStoreId: string, content: string) => {
          return createEntry({ memoryStoreId, content, tags: { team: 'ops' } });
        };
        ids.opsA = await memoryIn(opsStoreId, 'Deploys freeze on Fridays.');
        ids.opsB = await memoryIn(opsStoreId, 'Rollbacks need two approvers.');
        ids.sales = await memoryIn(salesStoreId, 'Quotes expire in a month.');

        const user = await authenticatedTestClient(adminToken)
          .post('/api/v1/users')
          .send({ username, password: 'memsearchpass' });
        const policy = await authenticatedTestClient(adminToken)
          .post('/api/v1/policies')
          .send({
            document: {
              statement: [
                ...statements.map((statement) => {
                  return {
                    ...statement,
                    action: ['knowledge:SearchKnowledge', 'memories:GetMemory'],
                    resource: [`srn:project/${searchProjectId}`],
                  };
                }),
                // A search reads documents too.
                {
                  effect: 'Allow',
                  action: ['knowledge:SearchKnowledge'],
                  resource: [`srn:project/${searchProjectId}/document`],
                },
              ],
            },
          });
        expect(policy.status).toBe(201);
        await authenticatedTestClient(adminToken)
          .put(`/api/v1/users/${user.body.id}/policies`)
          .send({ policy_ids: [policy.body.id] });
        token = await loginAs(username, 'memsearchpass');
      });

      const gettable = async () => {
        const names: string[] = [];
        for (const [name, id] of Object.entries(ids)) {
          const res = await authenticatedTestClient(token).get(
            `/api/v1/memories/${id}`
          );
          if (res.status === 200) names.push(name);
        }
        return names.sort();
      };

      const searched = async (body: Record<string, unknown>) => {
        const res = await authenticatedTestClient(token)
          .post('/api/v1/knowledge/search')
          .send({ project_id: searchProjectId, limit: 50, ...body });
        return res;
      };

      const namesOf = (results: { memory_id?: string }[]) => {
        return Object.entries(ids)
          .filter(([, id]) => {
            return results.some((result) => {
              return result.memory_id === id;
            });
          })
          .map(([name]) => {
            return name;
          })
          .sort();
      };

      test('GET /api/v1/memories/{id} allows the memories of the ops store', async () => {
        expect(await gettable()).toEqual(readable);
      });

      test('the search returns exactly the memories GET allows', async () => {
        const res = await searched({ tags: { team: 'ops' } });
        expect(res.status).toBe(200);
        expect(namesOf(res.body.results)).toEqual(await gettable());
      });

      test('similar_to_memory_id returns exactly the other memories GET allows', async () => {
        const res = await searched({ similar_to_memory_id: ids.opsA });
        expect(res.status).toBe(200);
        const others = (await gettable()).filter((name) => {
          return name !== 'opsA';
        });
        expect(namesOf(res.body.results)).toEqual(others);
      });

      test('similar_to_memory_id from a memory GET refuses is 404', async () => {
        const res = await searched({ similar_to_memory_id: ids.sales });
        expect(res.status).toBe(404);
      });
    }
  );
});
