import {
  type AgentToolTurn,
  startAgentToolTurn,
} from '../../fixtures/agentToolTurn';
import { pollUntil } from '../../fixtures/poll';
import { testClient } from '../../testClient';

type Row = Record<string, unknown>;

// One actor's records isolated on the trace and exception listings: two actors
// trip the same guardrail on the same agent and tool, and one of them also
// runs a sub-agent whose nested generation inherits its actor.
describe('actor_id on list-traces and list-exceptions', () => {
  let turn: AgentToolTurn;
  let gatedAgentId: string;
  let parentAgentId: string;
  let childAgentId: string;
  let gatedToolName: string;
  let askToolName: string;
  let guardrailVersion: string;
  let actorA: string;
  let actorB: string;

  const createActor = async (): Promise<string> => {
    const res = await turn
      .api()
      .post('/api/v1/actors')
      .send({ project_id: turn.projectId, name: turn.unique('actor') });
    expect(res.status).toBe(201);
    return res.body.id;
  };

  // One waited session turn in which the model proposes `calls`.
  const runForActor = async (args: {
    actorId: string;
    agentId: string;
    calls: Array<{ name: string; args: Row }>;
  }): Promise<void> => {
    const session = await turn
      .api()
      .post('/api/v1/sessions')
      .send({ agent_id: args.agentId, actor_id: args.actorId });
    expect(session.status).toBe(201);
    const message = await turn
      .api()
      .post(`/api/v1/sessions/${session.body.id}/messages`)
      .send({ message: JSON.stringify({ calls: args.calls }) });
    expect(message.status).toBe(201);
    const generation = await turn
      .api()
      .post(`/api/v1/sessions/${session.body.id}/generate?wait=true`)
      .send({});
    expect(generation.status).toBe(200);
  };

  // `/generations` takes no project selector; the admin reads one project.
  const list = async (path: string, query: Row): Promise<Row[]> => {
    const scope =
      path === '/api/v1/generations' ? {} : { project_id: turn.projectId };
    const res = await turn
      .api()
      .get(path)
      .query({ ...scope, ...query });
    expect(res.status).toBe(200);
    return res.body.data;
  };

  const tripwires = (query: Row): Promise<Row[]> => {
    return pollUntil({
      read: async () => {
        return (
          await list('/api/v1/exceptions', {
            kind: 'guardrail_tripwire',
            ...query,
          })
        ).filter((item) => {
          return item.guardrail_version === guardrailVersion;
        });
      },
      done: (items) => {
        return items.length > 0;
      },
    });
  };

  beforeAll(async () => {
    turn = await startAgentToolTurn({ prefix: 'actorfilters' });
    const gated = await turn.gatedTool({
      documents: [
        { class: 'B', guard: { '<': [{ var: 'args.amount' }, 100] } },
      ],
    });
    gatedAgentId = gated.agentId;
    gatedToolName = gated.name;
    guardrailVersion = `${gated.guardrailIds[0]}@1`;

    childAgentId = await turn.createAgent({});
    const askTool = await turn.createTool({
      type: 'builtin',
      execute: undefined,
      parameters: undefined,
      actions: ['create-agent-generation'],
      preset_parameters: { agent_id: childAgentId },
    });
    askToolName = `${askTool.name}_create-agent-generation`;
    parentAgentId = await turn.createAgent({
      tool_bindings: [{ tool_id: askTool.id }],
    });

    actorA = await createActor();
    actorB = await createActor();
    for (const actorId of [actorA, actorB]) {
      await runForActor({
        actorId,
        agentId: gatedAgentId,
        calls: [{ name: gatedToolName, args: { amount: 999 } }],
      });
    }
    await runForActor({
      actorId: actorA,
      agentId: parentAgentId,
      calls: [
        {
          name: askToolName,
          args: { messages: [{ role: 'user', content: 'hello' }] },
        },
      ],
    });
  });

  afterAll(async () => {
    await turn.close();
  });

  test('each actor tripping the same guardrail files its own exception', async () => {
    for (const actorId of [actorA, actorB]) {
      const items = await tripwires({ actor_id: actorId });
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        actor_id: actorId,
        agent_id: gatedAgentId,
        occurrence_count: 1,
      });
    }
  });

  test('actor_id composes with status and kind', async () => {
    await tripwires({ actor_id: actorA });
    expect(
      await list('/api/v1/exceptions', {
        actor_id: actorA,
        kind: 'run_failed',
      })
    ).toEqual([]);
    expect(
      await list('/api/v1/exceptions', {
        actor_id: actorA,
        status: 'resolved',
      })
    ).toEqual([]);
  });

  test('an unknown actor matches no exception and no trace', async () => {
    const unknown = { actor_id: 'actor_doesnotexist00' };
    expect(await list('/api/v1/exceptions', unknown)).toEqual([]);
    expect(await list('/api/v1/traces', unknown)).toEqual([]);
  });

  test("list-traces returns only the actor's traces, nested generation included", async () => {
    const generations = await list('/api/v1/generations', {
      actor_id: actorA,
    });
    const expected = new Set(
      generations.map((generation) => {
        return generation.trace_id;
      })
    );
    const traces = await list('/api/v1/traces', { actor_id: actorA });

    expect(
      new Set(
        traces.map((trace) => {
          return trace.id;
        })
      )
    ).toEqual(expected);
    expect(
      traces.map((trace) => {
        return trace.agent_id;
      })
    ).toEqual(expect.arrayContaining([gatedAgentId, childAgentId]));

    const others = await list('/api/v1/generations', { actor_id: actorB });
    for (const generation of others) {
      expect(expected.has(generation.trace_id)).toBe(false);
    }
  });

  test('unauthenticated filtered lists are 401', async () => {
    for (const path of ['/api/v1/traces', '/api/v1/exceptions']) {
      const res = await testClient
        .get(path)
        .query({ project_id: turn.projectId, actor_id: actorA });
      expect(res.status).toBe(401);
    }
  });
});
