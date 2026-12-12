import type { Test } from 'supertest';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { VERSIONED_RESOURCES } from '../../fixtures/versionedResources';
import { authenticatedTestClient } from '../../testClient';

/**
 * Every versioned resource claims its counter through one engine
 * (`resourceVersionStore.ts`), so a write response that disagrees with the
 * read after it is a defect in all of them at once. Each write here must answer
 * the `version` and `updated_at` the next `GET` returns, bump the version by
 * exactly one, and, where the resource archives its config, add exactly one
 * history row naming the caller as its author.
 */

type Write = {
  name: string;
  /** `extra` is merged into the body, so a write can carry a precondition. */
  send: (id: string, extra?: Record<string, unknown>) => Test;
};

type Driver = {
  path: string;
  /** Whether the resource keeps a `/versions` history. */
  archived: boolean;
  create: () => Promise<string>;
  /** Applied in order to one freshly created resource. */
  writes: Write[];
};

describe('versioned write contract', () => {
  let userToken: string;
  let userPolicyId: string;
  let userId: string;
  let key: { id: string; raw: string };
  // Every driver writes as this credential; one test swaps in the API key.
  let actingToken: string;
  let projectId: string;
  let aiProviderId: string;
  let seq = 0;
  const unique = (base: string) => {
    seq += 1;
    return `${base}-${seq}`;
  };

  const client = () => {
    return authenticatedTestClient(actingToken);
  };

  const createIn = async (path: string, body: Record<string, unknown>) => {
    const res = await client().post(path).send(body);
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const restore = (path: string, version: number): Write['send'] => {
    return (id) => {
      return client()
        .post(`${path}/${id}/versions/${version}/restore`)
        .send({});
    };
  };

  const drivers: Record<string, Driver> = {
    'Agent.ts': {
      path: '/api/v1/agents',
      archived: true,
      create: () => {
        return createIn('/api/v1/agents', {
          project_id: projectId,
          ai_provider_id: aiProviderId,
          name: 'Contract Agent',
        });
      },
      writes: [
        {
          name: 'updateAgent',
          send: (id, extra) => {
            return client()
              .put(`/api/v1/agents/${id}`)
              .send({ ...{ instructions: 'second' }, ...extra });
          },
        },
        {
          name: 'restoreAgentVersion',
          send: restore('/api/v1/agents', 1),
        },
      ],
    },
    'Decider.ts': {
      path: '/api/v1/deciders',
      archived: true,
      create: async () => {
        const agentId = await createIn('/api/v1/agents', {
          project_id: projectId,
          ai_provider_id: aiProviderId,
          name: unique('contract-judge'),
        });
        return createIn('/api/v1/deciders', {
          policy_ids: [userPolicyId],
          project_id: projectId,
          name: unique('contract-decider'),
          answerer: { type: 'agent', id: agentId },
          questions: [
            { type: 'predicate', name: 'escalate', instructions: 'Escalate?' },
          ],
        });
      },
      writes: [
        {
          name: 'updateDecider',
          send: (id, extra) => {
            return client()
              .patch(`/api/v1/deciders/${id}`)
              .send({
                questions: [
                  {
                    type: 'predicate',
                    name: 'escalate',
                    instructions: 'Escalate now?',
                  },
                ],
                ...extra,
              });
          },
        },
        {
          name: 'restoreDeciderVersion',
          send: restore('/api/v1/deciders', 1),
        },
      ],
    },
    'Guardrail.ts': {
      path: '/api/v1/guardrails',
      archived: true,
      create: () => {
        return createIn('/api/v1/guardrails', {
          project_id: projectId,
          name: 'Contract Guardrail',
          document: { class: 'C' },
        });
      },
      writes: [
        {
          name: 'updateGuardrail',
          send: (id, extra) => {
            return client()
              .patch(`/api/v1/guardrails/${id}`)
              .send({ ...{ document: { class: 'B' } }, ...extra });
          },
        },
        {
          name: 'restoreGuardrailVersion',
          send: restore('/api/v1/guardrails', 1),
        },
      ],
    },
    'Orchestration.ts': {
      path: '/api/v1/orchestrations',
      archived: true,
      create: () => {
        return createIn('/api/v1/orchestrations', {
          project_id: projectId,
          name: 'Contract Orchestration',
          nodes: [{ id: 'a', type: 'transform', expression: 'v1' }],
          edges: [],
        });
      },
      writes: [
        {
          name: 'updateOrchestration',
          send: (id, extra) => {
            return client()
              .patch(`/api/v1/orchestrations/${id}`)
              .send({
                nodes: [{ id: 'a', type: 'transform', expression: 'v2' }],
                edges: [],
                ...extra,
              });
          },
        },
        {
          name: 'restoreOrchestrationVersion',
          send: restore('/api/v1/orchestrations', 1),
        },
      ],
    },
    'Playbook.ts': {
      path: '/api/v1/playbooks',
      archived: true,
      create: () => {
        return createIn('/api/v1/playbooks', {
          policy_ids: [userPolicyId],
          project_id: projectId,
          name: unique('contract-playbook'),
          definition: {
            nodes: [
              { id: 'intake', title: 'Intake', kind: 'collect', inputs: [] },
            ],
          },
        });
      },
      writes: [
        {
          name: 'updatePlaybook',
          send: (id, extra) => {
            return client()
              .patch(`/api/v1/playbooks/${id}`)
              .send({
                definition: {
                  nodes: [
                    {
                      id: 'intake',
                      title: 'Intake v2',
                      kind: 'collect',
                      inputs: [],
                    },
                  ],
                },
                ...extra,
              });
          },
        },
        {
          name: 'restorePlaybookVersion',
          send: restore('/api/v1/playbooks', 1),
        },
      ],
    },
    'Workflow.ts': {
      path: '/api/v1/workflows',
      archived: true,
      create: () => {
        return createIn('/api/v1/workflows', {
          project_id: projectId,
          name: unique('contract-workflow'),
          states: [
            { name: 'triage', initial: true },
            { name: 'done', terminal: true },
          ],
          transitions: [{ name: 'finish', from: ['triage'], to: 'done' }],
        });
      },
      writes: [
        {
          name: 'updateWorkflow',
          send: (id, extra) => {
            return client()
              .patch(`/api/v1/workflows/${id}`)
              .send({ ...{ payload_schema: { type: 'object' } }, ...extra });
          },
        },
        {
          name: 'restoreWorkflowVersion',
          send: restore('/api/v1/workflows', 1),
        },
      ],
    },
    'Document.ts': {
      path: '/api/v1/documents',
      archived: true,
      create: () => {
        return createIn('/api/v1/documents', {
          project_id: projectId,
          content: 'First state.',
          filename: 'contract.txt',
          path: `/contract/${unique('doc')}.txt`,
        });
      },
      writes: [
        {
          name: 'updateDocument',
          send: (id, extra) => {
            return client()
              .patch(`/api/v1/documents/${id}`)
              .send({ ...{ content: 'Second state.' }, ...extra });
          },
        },
        {
          name: 'withdrawDocument',
          send: (id, extra) => {
            return client()
              .post(`/api/v1/documents/${id}/withdraw`)
              .send({ ...extra });
          },
        },
        {
          name: 'restoreDocumentVersion',
          send: restore('/api/v1/documents', 2),
        },
      ],
    },
    // An item has no public id: its "id" here is the path below the
    // collection, and it keeps no archived config.
    'CollectionItem.ts': {
      path: '/api/v1/collections',
      archived: false,
      create: async () => {
        const collectionId = await createIn('/api/v1/collections', {
          project_id: projectId,
          name: unique('contract-collection'),
        });
        const res = await client()
          .put(`/api/v1/collections/${collectionId}/items/k`)
          .send({ data: { n: 1 } });
        expect(res.status).toBe(201);
        return `${collectionId}/items/k`;
      },
      writes: [
        {
          name: 'putCollectionItem',
          send: (id, extra) => {
            return client()
              .put(`/api/v1/collections/${id}`)
              .send({ data: { n: 2 }, ...extra });
          },
        },
        {
          name: 'patchCollectionItem',
          send: (id, extra) => {
            return client()
              .patch(`/api/v1/collections/${id}`)
              .send({ data: { m: 3 }, ...extra });
          },
        },
      ],
    },
    // A memory keeps no archived config, so only the counter is checked.
    'Memory.ts': {
      path: '/api/v1/memories',
      archived: false,
      create: async () => {
        const storeId = await createIn('/api/v1/memory-stores', {
          project_id: projectId,
          name: 'Contract Store',
        });
        return createIn('/api/v1/memories', {
          memory_store_id: storeId,
          content: 'The office is in Lisbon',
        });
      },
      writes: [
        {
          name: 'updateMemory',
          send: (id, extra) => {
            return client()
              .put(`/api/v1/memories/${id}`)
              .send({ ...{ content: 'The office is in Porto' }, ...extra });
          },
        },
        {
          name: 'retractMemory',
          send: (id, extra) => {
            return client()
              .post(`/api/v1/memories/${id}/retract`)
              .send({ ...extra });
          },
        },
      ],
    },
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'verwrite',
      policyActions: [
        'agents:*',
        'tools:CallTool',
        'deciders:*',
        'guardrails:*',
        'orchestrations:*',
        'workflows:*',
        'playbooks:*',
        'documents:*',
        'memories:*',
        'collections:*',
      ],
    });
    userToken = setup.userToken;
    userPolicyId = setup.policyId;
    actingToken = userToken;
    userId = setup.userId;
    projectId = setup.projectId;

    const keyRes = await authenticatedTestClient(userToken)
      .post('/api/v1/api-keys')
      .send({ name: 'versioned-write-key' });
    expect(keyRes.status).toBe(201);
    key = { id: keyRes.body.id, raw: keyRes.body.key };

    const provider = await authenticatedTestClient(setup.adminToken)
      .post('/api/v1/ai-providers')
      .send({
        project_id: projectId,
        name: 'Contract Provider',
        provider: 'ollama',
        default_model: 'llama3.2',
      });
    expect(provider.status).toBe(201);
    aiProviderId = provider.body.id;
  }, 60_000);

  test('every versioned resource has a driver for each of its writes', () => {
    expect(Object.keys(drivers).sort()).toEqual(
      Object.keys(VERSIONED_RESOURCES).sort()
    );
    for (const [model, sites] of Object.entries(VERSIONED_RESOURCES)) {
      const driven = drivers[model].writes.map((write) => {
        return write.name;
      });
      expect({ model, driven }).toEqual({
        model,
        driven: expect.arrayContaining(
          sites.map((site) => {
            return site.update;
          })
        ),
      });
    }
  });

  const authorOf = (
    row:
      | {
          created_by_principal_type: string | null;
          created_by_principal_id: string | null;
        }
      | undefined
  ) => {
    return {
      type: row?.created_by_principal_type,
      id: row?.created_by_principal_id,
    };
  };

  const readState = async (driver: Driver, id: string) => {
    const res = await client().get(`${driver.path}/${id}`);
    expect(res.status).toBe(200);
    const history = driver.archived
      ? await client().get(`${driver.path}/${id}/versions`)
      : undefined;
    if (history) expect(history.status).toBe(200);
    return {
      version: res.body.version as number,
      updated_at: res.body.updated_at as string,
      history: history ? (history.body.data as unknown[]).length : undefined,
      author: history
        ? authorOf(
            (
              history.body.data as {
                created_by_principal_type: string | null;
                created_by_principal_id: string | null;
              }[]
            )[0]
          )
        : undefined,
    };
  };

  test.each(Object.keys(VERSIONED_RESOURCES).sort())(
    '%s: each write answers what the next read returns',
    async (model) => {
      const driver = drivers[model];
      const id = await driver.create();
      let previous = await readState(driver, id);
      if (driver.archived) {
        expect({ write: 'create', author: previous.author }).toEqual({
          write: 'create',
          author: { type: 'user', id: userId },
        });
      }

      for (const write of driver.writes) {
        const res = await write.send(id);
        expect({ write: write.name, status: res.status }).toEqual({
          write: write.name,
          status: 200,
        });

        const current = await readState(driver, id);
        expect({
          write: write.name,
          version: res.body.version,
          updated_at: res.body.updated_at,
        }).toEqual({
          write: write.name,
          version: current.version,
          updated_at: current.updated_at,
        });
        expect({ write: write.name, version: current.version }).toEqual({
          write: write.name,
          version: previous.version + 1,
        });
        if (driver.archived) {
          expect({ write: write.name, history: current.history }).toEqual({
            write: write.name,
            history: (previous.history as number) + 1,
          });
          expect({ write: write.name, author: current.author }).toEqual({
            write: write.name,
            author: { type: 'user', id: userId },
          });
        }
        previous = current;
      }
    }
  );

  test.each(
    Object.keys(VERSIONED_RESOURCES)
      .sort()
      .filter((model) => {
        return drivers[model].archived;
      })
  )('%s: a write through an API key names the key', async (model) => {
    const driver = drivers[model];
    actingToken = key.raw;
    try {
      const id = await driver.create();
      const res = await driver.writes[0].send(id);
      expect(res.status).toBe(200);

      const state = await readState(driver, id);
      expect(state.author).toEqual({ type: 'api_key', id: key.id });
    } finally {
      actingToken = userToken;
    }
  });

  /**
   * A refused write must leave nothing behind, including state kept outside
   * the row (a document's stored content, its chunks, its path): the `409`
   * tells the caller nothing changed.
   */
  test.each(Object.keys(VERSIONED_RESOURCES).sort())(
    '%s: a write refused by its precondition changes nothing',
    async (model) => {
      const driver = drivers[model];
      const guarded = VERSIONED_RESOURCES[model].map((site) => {
        return site.update;
      });

      for (const write of driver.writes) {
        if (!guarded.includes(write.name)) continue;
        const id = await driver.create();
        const before = await client().get(`${driver.path}/${id}`);

        const res = await write.send(id, { expected_version: 99 });
        expect({ write: write.name, status: res.status }).toEqual({
          write: write.name,
          status: 409,
        });

        const after = await client().get(`${driver.path}/${id}`);
        expect({ write: write.name, body: after.body }).toEqual({
          write: write.name,
          body: before.body,
        });
      }
    }
  );
});
