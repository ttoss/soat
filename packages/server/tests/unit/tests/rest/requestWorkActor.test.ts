import { flushTaskAutomations } from 'src/lib/tasks';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import {
  type ChatRequest,
  createTurnScript,
  startChatCompletionStub,
} from '../../fixtures/chatCompletionStub';
import { authenticatedTestClient } from '../../testClient';

/**
 * Work a session turn of an actor starts through a `builtin` tool serves that
 * actor: the generations of the orchestration run or task it starts read the
 * actor's memories, never another actor's or memories of no actor.
 */
const MEMORY_A = 'A prefers email.';
const MEMORY_B = 'B prefers phone.';
const MEMORY_NONE = 'The office is in Lisbon.';

const script = createTurnScript();
const stubPromise = startChatCompletionStub({ reply: script.reply });

describe('Work a request starts serves the request actor', () => {
  let adminToken: string;
  let projectId: string;
  let providerId: string;
  let actorA: string;
  let workerAgentId: string;
  let startRunTool: { id: string; name: string };
  let createTaskTool: { id: string; name: string };
  let workflowId: string;

  const asAdmin = () => {
    return authenticatedTestClient(adminToken);
  };

  const create = async (path: string, body: Record<string, unknown>) => {
    const res = await asAdmin()
      .post(path)
      .send({ project_id: projectId, ...body });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const builtinTool = async (args: {
    action: string;
    preset: Record<string, unknown>;
  }) => {
    const name = `t${crypto.randomUUID().slice(0, 8)}`;
    const id = await create('/api/v1/tools', {
      name,
      type: 'builtin',
      actions: [args.action],
      preset_parameters: args.preset,
    });
    return { id, name };
  };

  /** A waited turn in a session of `actorId` whose model calls `call` once. */
  const sessionTurn = async (args: {
    actorId: string;
    tool: { id: string; name: string };
    action: string;
    arguments: Record<string, unknown>;
  }) => {
    const agentId = await create('/api/v1/agents', {
      ai_provider_id: providerId,
      name: `starter-${crypto.randomUUID()}`,
      max_steps: 3,
      tool_bindings: [{ tool_id: args.tool.id }],
    });
    const session = await asAdmin()
      .post('/api/v1/sessions')
      .send({ agent_id: agentId, actor_id: args.actorId });
    expect(session.status).toBe(201);
    const sessionId = session.body.id as string;
    const marker = script.arm([
      { name: `${args.tool.name}_${args.action}`, arguments: args.arguments },
    ]);
    await asAdmin()
      .post(`/api/v1/sessions/${sessionId}/messages`)
      .send({ message: `Start the work. ${marker}` });
    const res = await asAdmin().post(
      `/api/v1/sessions/${sessionId}/generate?wait=true`
    );
    expect(res.status).toBe(200);
  };

  /** The knowledge block of the worker's turn on `brief`. */
  const workerKnowledge = async (brief: string): Promise<string> => {
    const blocks = (await stubPromise).requests.flatMap(
      (request: ChatRequest) => {
        const text = JSON.stringify(request.messages);
        if (!text.includes(brief)) return [];
        return request.messages.flatMap((message) => {
          return typeof message.content === 'string' &&
            message.content.includes('<knowledge>')
            ? [message.content]
            : [];
        });
      }
    );
    expect(blocks).toHaveLength(1);
    return blocks[0];
  };

  const expectServesA = (knowledge: string) => {
    expect(knowledge).toContain(MEMORY_A);
    expect(knowledge).not.toContain(MEMORY_B);
    expect(knowledge).not.toContain(MEMORY_NONE);
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'requestworkactor',
      policyActions: [],
    });
    adminToken = setup.adminToken;
    projectId = setup.projectId;
    providerId = await create('/api/v1/ai-providers', {
      name: 'stub',
      provider: 'ollama',
      default_model: 'stub-model',
      base_url: (await stubPromise).baseUrl,
    });
    actorA = await create('/api/v1/actors', { name: 'A' });
    const actorB = await create('/api/v1/actors', { name: 'B' });
    const storeId = await create('/api/v1/memory-stores', { name: 'people' });
    const remember = async (content: string, actorId?: string) => {
      const res = await asAdmin()
        .post('/api/v1/memories')
        .send({
          memory_store_id: storeId,
          content,
          ...(actorId ? { actor_id: actorId } : {}),
        });
      expect(res.status).toBe(201);
    };
    await remember(MEMORY_A, actorA);
    await remember(MEMORY_B, actorB);
    await remember(MEMORY_NONE);

    workerAgentId = await create('/api/v1/agents', {
      ai_provider_id: providerId,
      name: 'worker',
      knowledge_config: { memory_store_ids: [storeId] },
    });
    const orchestrationId = await create('/api/v1/orchestrations', {
      name: 'request-work-actor',
      nodes: [
        {
          id: 'answer',
          type: 'agent',
          agent_id: workerAgentId,
          input_mapping: { prompt: { var: 'input.prompt' } },
        },
      ],
      edges: [],
    });
    startRunTool = await builtinTool({
      action: 'start-orchestration-run',
      preset: { orchestration_id: orchestrationId },
    });

    workflowId = await create('/api/v1/workflows', {
      name: 'request-work-actor',
      states: [
        {
          name: 'open',
          initial: true,
          on_enter: {
            dispatch: {
              kind: 'agent',
              agent_id: workerAgentId,
              input_mapping: { prompt: { var: 'task.title' } },
            },
          },
        },
      ],
      transitions: [],
    });
    createTaskTool = await builtinTool({
      action: 'create-task',
      preset: { workflow_id: workflowId },
    });
  });

  afterAll(async () => {
    await flushTaskAutomations();
    await (await stubPromise).close();
  });

  test("an orchestration run a turn of A starts reads A's memories only", async () => {
    const brief = `brief-${crypto.randomUUID()}`;

    await sessionTurn({
      actorId: actorA,
      tool: startRunTool,
      action: 'start-orchestration-run',
      arguments: { input: { prompt: brief }, wait: true },
    });

    expectServesA(await workerKnowledge(brief));
  });

  test("a task a turn of A starts reads A's memories only", async () => {
    const brief = `brief-${crypto.randomUUID()}`;

    await sessionTurn({
      actorId: actorA,
      tool: createTaskTool,
      action: 'create-task',
      arguments: { title: brief },
    });
    await flushTaskAutomations();

    expectServesA(await workerKnowledge(brief));
  });
});
