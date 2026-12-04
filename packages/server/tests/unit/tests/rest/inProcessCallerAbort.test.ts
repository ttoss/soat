import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { db } from 'src/db';
import { DomainError } from 'src/errors';
import { dispatchApiRequest } from 'src/lib/inProcessApi';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { pollUntil } from '../../fixtures/poll';
import {
  startStubChatProvider,
  type StubChatProvider,
  stubCompletion,
} from '../../fixtures/stubChatProvider';
import { authenticatedTestClient } from '../../testClient';

type ChatMessage = { role?: string };

/**
 * An in-process request runs in its caller's scope (`lib/callerSignal.ts`):
 * aborting the caller stops every route's long work without the route passing
 * the signal, and a generation it stops records `GENERATION_ABORTED`. Work
 * handed off to outlive the caller is not stopped.
 */
describe("An in-process request and its caller's abort", () => {
  let adminToken: string;
  let projectId: string;
  let aiProviderId: string;
  let clientToolId: string;
  let stub: StubChatProvider;
  /** Requests the stub holds open until the test releases them. */
  let hold: (messages: ChatMessage[]) => boolean;
  let heldStarted: () => void;
  let started: Promise<void>;
  const released: Array<() => void> = [];
  /** The tools the stub calls, one per step, before it answers. */
  let toolPlan = ['client_probe'];

  const armHold = (predicate: (messages: ChatMessage[]) => boolean) => {
    hold = predicate;
    started = new Promise<void>((resolve) => {
      heldStarted = resolve;
    });
  };

  const admin = () => {
    return authenticatedTestClient(adminToken);
  };

  const createAgent = async (
    withClientTool: boolean,
    providerId = aiProviderId
  ): Promise<string> => {
    const res = await admin()
      .post('/api/v1/agents')
      .send({
        project_id: projectId,
        ai_provider_id: providerId,
        name: `caller-abort-${Math.random()}`,
        ...(withClientTool
          ? { tool_bindings: [{ tool_id: clientToolId }] }
          : {}),
      });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const latestGenerationOf = async (agentId: string) => {
    return db.Generation.findOne({
      where: { agentPublicId: agentId },
      order: [['id', 'DESC']],
      rejectOnEmpty: true,
    });
  };

  const dispatch = (args: {
    path: string;
    body: unknown;
    signal: AbortSignal;
  }) => {
    return dispatchApiRequest({
      method: 'POST',
      path: args.path,
      as: { authorization: `Bearer ${adminToken}` },
      body: args.body,
      signal: args.signal,
    });
  };

  beforeAll(async () => {
    armHold(() => {
      return false;
    });
    stub = await startStubChatProvider({
      reply: (request) => {
        const messages = request.messages ?? [];
        const toolResults = messages.filter((message) => {
          return message.role === 'tool';
        }).length;
        const answer = () => {
          const name = toolPlan[toolResults];
          if (request.tools && name) {
            return stubCompletion({
              toolCalls: [
                { id: `call_${String(toolResults)}`, name, arguments: '{}' },
              ],
            });
          }
          return stubCompletion({ content: 'done' });
        };
        if (!hold(messages)) return answer();
        heldStarted();
        return new Promise((resolve) => {
          released.push(() => {
            resolve(answer());
          });
        });
      },
    });
    const setup = await setupProjectWithUsers({
      prefix: 'callerabort',
      policyActions: [],
      createNoPermUser: false,
    });
    adminToken = setup.adminToken;
    projectId = setup.projectId;

    const provider = await admin().post('/api/v1/ai-providers').send({
      project_id: projectId,
      name: 'caller abort provider',
      provider: 'ollama',
      default_model: 'stub-model',
      base_url: stub.baseUrl,
    });
    expect(provider.status).toBe(201);
    aiProviderId = provider.body.id;

    const tool = await admin()
      .post('/api/v1/tools')
      .send({
        project_id: projectId,
        name: 'client_probe',
        type: 'client',
        description: 'Probe the caller',
        parameters: { type: 'object', properties: {} },
      });
    expect(tool.status).toBe(201);
    clientToolId = tool.body.id;
  });

  afterEach(() => {
    for (const release of released.splice(0)) release();
    armHold(() => {
      return false;
    });
    toolPlan = ['client_probe'];
  });

  afterAll(async () => {
    await stub.close();
  });

  test('aborting it stops a waited generation, recorded as GENERATION_ABORTED', async () => {
    const agentId = await createAgent(false);
    armHold(() => {
      return true;
    });
    const controller = new AbortController();
    const dispatched = dispatch({
      path: `/api/v1/agents/${agentId}/generate?wait=true`,
      body: { messages: [{ role: 'user', content: 'hi' }] },
      signal: controller.signal,
    });
    await started;
    controller.abort();

    const response = await dispatched;
    expect(response.body).toMatchObject({
      error: { code: 'GENERATION_ABORTED' },
    });
    const generation = await latestGenerationOf(agentId);
    expect(generation.status).toBe('failed');
    expect(generation.error).toMatchObject({ code: 'GENERATION_ABORTED' });
  });

  test('aborting it stops a waited tool-outputs resume', async () => {
    const agentId = await createAgent(true);
    const paused = await admin()
      .post(`/api/v1/agents/${agentId}/generate?wait=true`)
      .send({ messages: [{ role: 'user', content: 'probe' }] });
    expect(paused.status).toBe(200);
    expect(paused.body.status).toBe('requires_action');

    armHold((messages) => {
      return messages.some((message) => {
        return message.role === 'tool';
      });
    });
    const controller = new AbortController();
    const dispatched = dispatch({
      path: `/api/v1/agents/${agentId}/generate/${paused.body.id}/tool-outputs`,
      body: {
        tool_outputs: [
          {
            tool_call_id: paused.body.required_action.tool_calls[0].id,
            output: 'probed',
          },
        ],
      },
      signal: controller.signal,
    });
    await started;
    controller.abort();

    const response = await dispatched;
    expect(response.body).toMatchObject({
      error: { code: 'GENERATION_ABORTED' },
    });
    const generation = await admin().get(
      `/api/v1/generations/${paused.body.id}`
    );
    expect(generation.body.status).toBe('failed');
    expect(generation.body.error).toMatchObject({ code: 'GENERATION_ABORTED' });
  });

  test('aborting it stops a waited conversation turn', async () => {
    const agentId = await createAgent(false);
    const conversation = await admin()
      .post('/api/v1/conversations')
      .send({ project_id: projectId });
    expect(conversation.status).toBe(201);
    const message = await admin()
      .post(`/api/v1/conversations/${conversation.body.id}/messages`)
      .send({ message: 'hello', role: 'user' });
    expect(message.status).toBe(201);

    armHold(() => {
      return true;
    });
    const controller = new AbortController();
    const dispatched = dispatch({
      path: `/api/v1/conversations/${conversation.body.id}/generate?wait=true`,
      body: { agent_id: agentId },
      signal: controller.signal,
    });
    await started;
    controller.abort();

    const response = await dispatched;
    expect(response.body).toMatchObject({
      error: { code: 'GENERATION_ABORTED' },
    });
  });

  test('an aborted one stops a knowledge search', async () => {
    const controller = new AbortController();
    controller.abort(new DomainError('GENERATION_ABORTED', 'stopped'));

    const response = await dispatch({
      path: '/api/v1/knowledge/search',
      body: { project_id: projectId, query: 'anything' },
      signal: controller.signal,
    });

    expect(response.body).toMatchObject({
      error: { code: 'GENERATION_ABORTED' },
    });
  });

  test('a background generation outlives its aborted caller', async () => {
    const agentId = await createAgent(false);
    const controller = new AbortController();
    controller.abort();

    const response = await dispatch({
      path: `/api/v1/agents/${agentId}/generate`,
      body: { messages: [{ role: 'user', content: 'hi' }] },
      signal: controller.signal,
    });
    expect(response.status).toBe(202);

    const generationId = (response.body as { generation_id: string })
      .generation_id;
    const settled = await pollUntil({
      read: async () => {
        const read = await admin().get(`/api/v1/generations/${generationId}`);
        return read.body.status as string;
      },
      done: (status) => {
        return status !== 'running';
      },
    });
    expect(settled).toBe('completed');
  });

  test('a provider fault keeps its own code', async () => {
    const refusing = createServer((_req, res) => {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'bad request' } }));
    });
    await new Promise<void>((resolve) => {
      refusing.listen(0, '127.0.0.1', resolve);
    });
    try {
      const { port } = refusing.address() as AddressInfo;
      const broken = await admin()
        .post('/api/v1/ai-providers')
        .send({
          project_id: projectId,
          name: 'caller abort refusing provider',
          provider: 'ollama',
          default_model: 'stub-model',
          base_url: `http://127.0.0.1:${String(port)}`,
        });
      expect(broken.status).toBe(201);
      const agentId = await createAgent(false, broken.body.id);

      const response = await dispatch({
        path: `/api/v1/agents/${agentId}/generate?wait=true`,
        body: { messages: [{ role: 'user', content: 'hi' }] },
        signal: new AbortController().signal,
      });

      expect(response.body).toMatchObject({
        error: { code: 'AI_PROVIDER_ERROR' },
      });
    } finally {
      await new Promise<void>((resolve) => {
        refusing.close(() => {
          resolve();
        });
      });
    }
  });

  describe('while a server tool named by a has_tool_call stop runs', () => {
    let toolServer: ReturnType<typeof createServer>;
    let toolStarted: Promise<void>;
    let toolHeld: () => void;
    let agentId: string;

    beforeAll(async () => {
      toolServer = createServer(() => {
        // Held open: only the caller's abort ends the call.
        toolHeld();
      });
      await new Promise<void>((resolve) => {
        toolServer.listen(0, '127.0.0.1', resolve);
      });
      const { port } = toolServer.address() as AddressInfo;
      const tool = await admin()
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'slow_probe',
          type: 'http',
          execute: { url: `http://127.0.0.1:${String(port)}`, method: 'POST' },
        });
      expect(tool.status).toBe(201);
      const agent = await admin()
        .post('/api/v1/agents')
        .send({
          project_id: projectId,
          ai_provider_id: aiProviderId,
          name: `caller-abort-stop-${Math.random()}`,
          tool_bindings: [{ tool_id: clientToolId }, { tool_id: tool.body.id }],
          stop_conditions: [{ type: 'has_tool_call', tool_name: 'slow_probe' }],
        });
      expect(agent.status).toBe(201);
      agentId = agent.body.id;
    });

    beforeEach(() => {
      toolStarted = new Promise<void>((resolve) => {
        toolHeld = resolve;
      });
    });

    afterAll(async () => {
      toolServer.closeAllConnections();
      await new Promise<void>((resolve) => {
        toolServer.close(() => {
          resolve();
        });
      });
    });

    test('aborting it fails the generation GENERATION_ABORTED', async () => {
      toolPlan = ['slow_probe'];
      const controller = new AbortController();
      const dispatched = dispatch({
        path: `/api/v1/agents/${agentId}/generate?wait=true`,
        body: { messages: [{ role: 'user', content: 'hi' }] },
        signal: controller.signal,
      });
      await toolStarted;
      controller.abort();

      const response = await dispatched;
      expect(response.body).toMatchObject({
        error: { code: 'GENERATION_ABORTED' },
      });
      const generation = await latestGenerationOf(agentId);
      expect(generation.status).toBe('failed');
      expect(generation.error).toMatchObject({ code: 'GENERATION_ABORTED' });
    });

    test('aborting it fails a tool-outputs resume GENERATION_ABORTED', async () => {
      toolPlan = ['client_probe', 'slow_probe'];
      const paused = await admin()
        .post(`/api/v1/agents/${agentId}/generate?wait=true`)
        .send({ messages: [{ role: 'user', content: 'probe' }] });
      expect(paused.body.status).toBe('requires_action');

      const controller = new AbortController();
      const dispatched = dispatch({
        path: `/api/v1/agents/${agentId}/generate/${paused.body.id}/tool-outputs`,
        body: {
          tool_outputs: [
            {
              tool_call_id: paused.body.required_action.tool_calls[0].id,
              output: 'probed',
            },
          ],
        },
        signal: controller.signal,
      });
      await toolStarted;
      controller.abort();

      const response = await dispatched;
      expect(response.body).toMatchObject({
        error: { code: 'GENERATION_ABORTED' },
      });
      const generation = await admin().get(
        `/api/v1/generations/${paused.body.id}`
      );
      expect(generation.body.status).toBe('failed');
      expect(generation.body.error).toMatchObject({
        code: 'GENERATION_ABORTED',
      });
    });
  });
});
