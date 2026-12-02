import { testGrant } from '../../fixtures/bootstrap';
import { createPlaybookCase } from '../../fixtures/playbookCase';
import { authenticatedTestClient, loginAs, testClient } from '../../testClient';

/**
 * A run reaches a shared resource through more than head definitions: the
 * agent version a release serves, the workflow version an open task is pinned
 * to, the orchestration version an unfinished run and the playbook version a
 * case is pinned to, a guardrail's context tool and a tool's preset parameters.
 */
describe('Share references through served versions and attachments', () => {
  let adminToken: string;
  let publisherId: string;
  let granteeId: string;
  let granteeKey: string;
  let granteeProvider: string;

  const admin = () => {
    return authenticatedTestClient(adminToken);
  };

  const grantee = () => {
    return authenticatedTestClient(granteeKey);
  };

  const createIn = async (
    projectId: string,
    path: string,
    body: Record<string, unknown>
  ) => {
    const res = await admin()
      .post(path)
      .send({ project_id: projectId, ...body });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const update = async (
    method: 'put' | 'patch',
    path: string,
    body: Record<string, unknown>
  ) => {
    const res = await admin()[method](path).send(body);
    expect(res.status).toBe(200);
  };

  const shareAccepted = async (args: {
    type: 'tool' | 'agent';
    id: string;
  }) => {
    const share = await admin()
      .post('/api/v1/shares')
      .send({
        project_id: publisherId,
        resource: `srn:project/${publisherId}/${args.type}/${args.id}`,
        actions: [
          args.type === 'tool'
            ? 'tools:CallTool'
            : 'agents:CreateAgentGeneration',
        ],
        grantee: granteeId,
      });
    expect(share.status).toBe(201);
    const accepted = await grantee().post(
      `/api/v1/shares/${share.body.id}/accept`
    );
    expect(accepted.status).toBe(200);
    return share.body.id as string;
  };

  const sharedTool = async (name: string) => {
    const id = await createIn(publisherId, '/api/v1/tools', {
      name,
      type: 'http',
      parameters: { type: 'object', properties: {} },
      execute: { url: 'http://127.0.0.1:9/hook', method: 'POST' },
    });
    return { id, shareId: await shareAccepted({ type: 'tool', id }) };
  };

  const references = async (shareId: string) => {
    const res = await grantee().get(`/api/v1/shares/${shareId}/references`);
    expect(res.status).toBe(200);
    return res.body.data as Array<{ type: string; id: string }>;
  };

  /** An agent whose version 1 binds `toolId` and whose version 2 does not. */
  const agentThatDroppedTool = async (toolId: string) => {
    const agent = await createIn(granteeId, '/api/v1/agents', {
      name: 'Dropped the tool',
      ai_provider_id: granteeProvider,
      tool_bindings: [{ tool_id: toolId }],
    });
    await update('put', `/api/v1/agents/${agent}`, { tool_bindings: [] });
    return agent;
  };

  beforeAll(async () => {
    await testClient
      .post('/api/v1/users/bootstrap')
      .send({ username: 'shareservedadmin', password: 'supersecret' });
    adminToken = await loginAs('shareservedadmin', 'supersecret');

    publisherId = (
      await admin().post('/api/v1/projects').send({ name: 'Publisher' })
    ).body.id;
    granteeId = (
      await admin().post('/api/v1/projects').send({ name: 'Grantee' })
    ).body.id;
    granteeKey = (
      await admin()
        .post('/api/v1/api-keys')
        .send({ name: 'Grantee key', project_id: granteeId })
    ).body.key;
    granteeProvider = await createIn(granteeId, '/api/v1/ai-providers', {
      name: 'Grantee provider',
      provider: 'ollama',
      default_model: 'stub-model',
      base_url: 'http://127.0.0.1:9',
    });
  });

  test('lists an agent whose release serves a version binding the shared tool', async () => {
    const tool = await sharedTool('servedByRelease');
    const released = await agentThatDroppedTool(tool.id);
    await agentThatDroppedTool(tool.id);
    const release = await admin()
      .put(`/api/v1/agents/${released}/release`)
      .send({ stable_version: 1, canary_version: 2, canary_percent: 10 });
    expect(release.status).toBe(200);

    expect(await references(tool.shareId)).toEqual([
      { type: 'agent', id: released },
    ]);
  });

  test('lists a workflow an open task runs on a version dispatching a reaching agent', async () => {
    const tool = await sharedTool('dispatchedByPinnedVersion');
    const agent = await createIn(granteeId, '/api/v1/agents', {
      name: 'Binds the tool',
      ai_provider_id: granteeProvider,
      tool_bindings: [{ tool_id: tool.id }],
    });
    const states = (dispatch: boolean) => {
      return [
        { name: 'todo', initial: true, kind: 'human' },
        dispatch
          ? {
              name: 'working',
              on_enter: { dispatch: { kind: 'agent', agent_id: agent } },
            }
          : { name: 'working', kind: 'human' },
        { name: 'done', terminal: true },
      ];
    };
    const transitions = [
      { name: 'start', from: ['todo'], to: 'working' },
      { name: 'finish', from: ['working'], to: 'done' },
    ];
    const workflow = async (name: string) => {
      return createIn(granteeId, '/api/v1/workflows', {
        name,
        states: states(true),
        transitions,
      });
    };
    const pinned = await workflow('pinned-by-a-task');
    const unpinned = await workflow('no-open-task');
    const task = await admin()
      .post('/api/v1/tasks')
      .send({ project_id: granteeId, workflow_id: pinned, title: 'pinned' });
    expect(task.status).toBe(201);
    for (const id of [pinned, unpinned]) {
      await update('patch', `/api/v1/workflows/${id}`, {
        states: states(false),
        transitions,
      });
    }

    expect(await references(tool.shareId)).toEqual([
      { type: 'agent', id: agent },
      { type: 'workflow', id: pinned },
    ]);
  });

  test('lists an orchestration an unfinished run executes on a version calling the shared tool', async () => {
    const tool = await sharedTool('calledByPinnedRun');
    const orchestration = async (name: string) => {
      return createIn(granteeId, '/api/v1/orchestrations', {
        name,
        nodes: [
          { id: 'approval', type: 'human', prompt: 'Go?', options: ['go'] },
          { id: 'call', type: 'tool', tool_id: tool.id },
        ],
        edges: [{ from: 'approval', to: 'call' }],
      });
    };
    const startRun = async (orchestrationId: string) => {
      const run = await admin()
        .post('/api/v1/orchestration-runs')
        .send({ wait: true, orchestration_id: orchestrationId, input: {} });
      expect(run.status).toBe(201);
      expect(run.body.status).toBe('awaiting_input');
      return run.body.id as string;
    };
    const pinned = await orchestration('pinned-by-a-run');
    const finished = await orchestration('pinned-by-a-cancelled-run');
    const idle = await orchestration('no-run');
    await startRun(pinned);
    const cancelled = await admin().post(
      `/api/v1/orchestration-runs/${await startRun(finished)}/cancel`
    );
    expect(cancelled.status).toBe(200);
    for (const id of [pinned, finished, idle]) {
      await update('patch', `/api/v1/orchestrations/${id}`, {
        nodes: [
          { id: 'approval', type: 'human', prompt: 'Go?', options: ['go'] },
        ],
        edges: [],
      });
    }

    expect(await references(tool.shareId)).toEqual([
      { type: 'orchestration', id: pinned },
    ]);
  });

  test('lists a playbook a case evaluates on a version executing a reaching agent', async () => {
    const tool = await sharedTool('executedByPinnedCase');
    const agent = await createIn(granteeId, '/api/v1/agents', {
      name: 'Executes for the case',
      ai_provider_id: granteeProvider,
      tool_bindings: [{ tool_id: tool.id }],
    });
    const collect = {
      id: 'brief',
      title: 'Brief',
      kind: 'collect',
      inputs: [
        {
          name: 'brief',
          schema: { type: 'string' },
          required: true,
          source: 'manual',
        },
      ],
    };
    const definition = (execute: boolean) => {
      return {
        nodes: execute
          ? [
              collect,
              {
                id: 'run',
                title: 'Run',
                kind: 'execute',
                final: true,
                inputs: [
                  {
                    name: 'brief',
                    schema: { type: 'string' },
                    required: true,
                    source: { node_id: 'brief', field: 'output.brief' },
                  },
                ],
                executor: { type: 'agent', id: agent },
              },
            ]
          : [{ ...collect, final: true }],
      };
    };
    const playbook = async (name: string) => {
      return createIn(granteeId, '/api/v1/playbooks', {
        policy_ids: await testGrant({ token: adminToken }),
        name,
        definition: definition(true),
      });
    };
    const pinned = await playbook('pinned-by-a-case');
    const unpinned = await playbook('no-case');
    const opened = await createPlaybookCase({
      client: admin(),
      playbookId: pinned,
      body: { subject: 'pinned' },
    });
    expect(opened.status).toBe(201);
    for (const id of [pinned, unpinned]) {
      await update('patch', `/api/v1/playbooks/${id}`, {
        definition: definition(false),
      });
    }

    expect(await references(tool.shareId)).toEqual([
      { type: 'agent', id: agent },
      { type: 'playbook', id: pinned },
    ]);
  });

  test('lists an agent beside a playbook case whose version names nothing shared', async () => {
    const tool = await sharedTool('besideUnrelatedCase');
    const playbook = await createIn(granteeId, '/api/v1/playbooks', {
      policy_ids: await testGrant({ token: adminToken }),
      name: 'unrelated-case',
      definition: {
        nodes: [
          {
            id: 'brief',
            title: 'Brief',
            kind: 'collect',
            final: true,
            inputs: [
              {
                name: 'brief',
                schema: { type: 'string' },
                required: true,
                source: 'manual',
              },
            ],
          },
        ],
      },
    });
    const opened = await createPlaybookCase({
      client: admin(),
      playbookId: playbook,
      body: { subject: 'unrelated' },
    });
    expect(opened.status).toBe(201);
    const agent = await createIn(granteeId, '/api/v1/agents', {
      name: 'Beside the case',
      ai_provider_id: granteeProvider,
      tool_bindings: [{ tool_id: tool.id }],
    });

    expect(await references(tool.shareId)).toEqual([
      { type: 'agent', id: agent },
    ]);
  });

  test('lists a guardrail whose context tool reaches the shared tool, and what attaches it', async () => {
    const tool = await sharedTool('fetchedAsContext');
    const pipeline = await createIn(granteeId, '/api/v1/tools', {
      name: 'wrapsContextTool',
      type: 'pipeline',
      parameters: { type: 'object', properties: {} },
      pipeline: { steps: [{ id: 'call', tool_id: tool.id }] },
    });
    const guardrail = await createIn(granteeId, '/api/v1/guardrails', {
      name: 'Reads context',
      document: { class: 'A' },
      context_tool_id: pipeline,
    });
    const agent = await createIn(granteeId, '/api/v1/agents', {
      name: 'Guarded',
      ai_provider_id: granteeProvider,
      guardrail_ids: [guardrail],
    });
    const guardedTool = await createIn(granteeId, '/api/v1/tools', {
      name: 'guardedTool',
      type: 'http',
      parameters: { type: 'object', properties: {} },
      execute: { url: 'http://127.0.0.1:9/hook', method: 'POST' },
      guardrail_ids: [guardrail],
    });

    expect(await references(tool.shareId)).toEqual([
      { type: 'agent', id: agent },
      { type: 'tool', id: pipeline },
      { type: 'tool', id: guardedTool },
      { type: 'guardrail', id: guardrail },
    ]);
  });

  test('lists a tool whose preset parameters name the shared agent', async () => {
    const publisherProvider = await createIn(
      publisherId,
      '/api/v1/ai-providers',
      {
        name: 'Publisher provider',
        provider: 'ollama',
        default_model: 'stub-model',
        base_url: 'http://127.0.0.1:9',
      }
    );
    const sharedAgent = await createIn(publisherId, '/api/v1/agents', {
      name: 'Preset target',
      ai_provider_id: publisherProvider,
    });
    const shareId = await shareAccepted({ type: 'agent', id: sharedAgent });
    const tool = await createIn(granteeId, '/api/v1/tools', {
      name: 'asks',
      type: 'builtin',
      actions: ['create-agent-generation'],
      preset_parameters: { agent_id: sharedAgent },
    });

    expect(await references(shareId)).toEqual([{ type: 'tool', id: tool }]);
  });
});
