import {
  type AgentToolTurn,
  startAgentToolTurn,
} from '../../fixtures/agentToolTurn';

type ListedGeneration = {
  id: string;
  agent_id: string;
  initiator_generation_id: string | null;
  session_id: string | null;
  origin_session_id: string | null;
};

describe('a generation started by a tool of another generation', () => {
  let turn: AgentToolTurn;
  let childAgentId: string;
  let askTool: { id: string; name: string };

  const childrenOf = async (initiatorId: string) => {
    const res = await turn
      .api()
      .get(`/api/v1/generations?initiator_generation_id=${initiatorId}`);
    expect(res.status).toBe(200);
    return res.body.data as ListedGeneration[];
  };

  beforeAll(async () => {
    turn = await startAgentToolTurn({ prefix: 'subagentinitiator' });
    childAgentId = await turn.createAgent({});
    askTool = await turn.createTool({
      type: 'builtin',
      execute: undefined,
      parameters: undefined,
      actions: ['create-agent-generation'],
      preset_parameters: { agent_id: childAgentId },
    });
  });

  afterAll(async () => {
    await turn.close();
  });

  test("a builtin call in a session turn names the turn's generation", async () => {
    const parentAgentId = await turn.createAgent({
      tool_bindings: [{ tool_id: askTool.id }],
    });
    const session = await turn
      .api()
      .post('/api/v1/sessions')
      .send({ agent_id: parentAgentId });
    expect(session.status).toBe(201);
    const message = await turn
      .api()
      .post(`/api/v1/sessions/${session.body.id}/messages`)
      .send({
        message: JSON.stringify({
          calls: [
            {
              name: `${askTool.name}_create-agent-generation`,
              args: { messages: [{ role: 'user', content: 'hello' }] },
            },
          ],
        }),
      });
    expect(message.status).toBe(201);
    const parent = await turn
      .api()
      .post(`/api/v1/sessions/${session.body.id}/generate?wait=true`)
      .send({});
    expect(parent.status).toBe(200);
    const parents = await turn
      .api()
      .get(`/api/v1/generations?agent_id=${parentAgentId}`);
    const [parentGeneration] = parents.body.data as ListedGeneration[];

    const children = await childrenOf(parentGeneration.id);

    expect(children).toHaveLength(1);
    expect(children[0].initiator_generation_id).toBe(parentGeneration.id);
  });

  test("a session turn's tool starts a generation from the turn's session", async () => {
    const parentAgentId = await turn.createAgent({
      tool_bindings: [{ tool_id: askTool.id }],
    });
    const session = await turn
      .api()
      .post('/api/v1/sessions')
      .send({ agent_id: parentAgentId });
    const sessionId = session.body.id as string;
    await turn
      .api()
      .post(`/api/v1/sessions/${sessionId}/messages`)
      .send({
        message: JSON.stringify({
          calls: [
            {
              name: `${askTool.name}_create-agent-generation`,
              args: { messages: [{ role: 'user', content: 'hello' }] },
            },
          ],
        }),
      });
    const parent = await turn
      .api()
      .post(`/api/v1/sessions/${sessionId}/generate?wait=true`)
      .send({});
    expect(parent.status).toBe(200);

    const res = await turn
      .api()
      .get(`/api/v1/generations?origin_session_id=${sessionId}`);

    expect(res.status).toBe(200);
    const listed = res.body.data as ListedGeneration[];
    const byAgent = (agentId: string) => {
      return listed.find((generation) => {
        return generation.agent_id === agentId;
      });
    };
    expect(listed).toHaveLength(2);
    expect(byAgent(parentAgentId)).toMatchObject({
      session_id: sessionId,
      origin_session_id: sessionId,
    });
    expect(byAgent(childAgentId)).toMatchObject({
      session_id: null,
      origin_session_id: sessionId,
    });
  });

  test("a pipeline step's call names the generation calling the pipeline", async () => {
    const pipeline = await turn.createTool({
      type: 'pipeline',
      execute: undefined,
      parameters: { type: 'object', properties: {} },
      pipeline: {
        steps: [
          {
            id: 'ask',
            tool_id: askTool.id,
            action: 'create-agent-generation',
            input: { messages: [{ role: 'user', content: 'hello' }] },
          },
        ],
      },
    });
    const parentAgentId = await turn.createAgent({
      tool_bindings: [{ tool_id: pipeline.id }],
    });

    const parent = await turn.generate({
      agentId: parentAgentId,
      calls: [{ name: pipeline.name, args: {} }],
    });

    const children = await childrenOf(parent.id);
    expect(children).toHaveLength(1);
    expect(children[0].initiator_generation_id).toBe(parent.id);
  });
});
