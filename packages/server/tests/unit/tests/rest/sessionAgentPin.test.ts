import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { authenticatedTestClient } from '../../testClient';

/**
 * `agent_id` pins a session call to one agent: a session with another agent
 * is the `404` of a missing session on every `/sessions/{session_id}` route,
 * so a `builtin` tool presetting it reaches no other agent's session.
 */

let token: string;
let pinnedAgentId: string;
let otherAgentId: string;
let toolId: string;

const SESSION_ACTIONS = [
  'get-session',
  'update-session',
  'delete-session',
  'list-session-messages',
  'add-session-message',
  'generate-session-response',
  'submit-session-tool-outputs',
  'fork-session',
  'list-session-forks',
  'get-session-tags',
  'replace-session-tags',
  'merge-session-tags',
];

const client = () => {
  return authenticatedTestClient(token);
};

const createSession = async (agentId: string): Promise<string> => {
  const res = await client()
    .post('/api/v1/sessions')
    .send({ agent_id: agentId });
  expect(res.status).toBe(201);
  return res.body.id as string;
};

const callTool = (action: string, input: Record<string, unknown>) => {
  return client().post(`/api/v1/tools/${toolId}/call`).send({ action, input });
};

type Call = (args: {
  sessionId: string;
  query: string;
}) => ReturnType<ReturnType<typeof client>['get']>;

const ROUTES: Array<[string, number, Call]> = [
  [
    'GET /sessions/{session_id}',
    200,
    ({ sessionId, query }) => {
      return client().get(`/api/v1/sessions/${sessionId}${query}`);
    },
  ],
  [
    'PATCH /sessions/{session_id}',
    200,
    ({ sessionId, query }) => {
      return client()
        .patch(`/api/v1/sessions/${sessionId}${query}`)
        .send({ name: 'renamed' });
    },
  ],
  [
    'GET /sessions/{session_id}/messages',
    200,
    ({ sessionId, query }) => {
      return client().get(`/api/v1/sessions/${sessionId}/messages${query}`);
    },
  ],
  [
    'POST /sessions/{session_id}/messages',
    201,
    ({ sessionId, query }) => {
      return client()
        .post(`/api/v1/sessions/${sessionId}/messages${query}`)
        .send({ message: 'hello' });
    },
  ],
  [
    'POST /sessions/{session_id}/fork',
    201,
    ({ sessionId, query }) => {
      return client()
        .post(`/api/v1/sessions/${sessionId}/fork${query}`)
        .send({});
    },
  ],
  [
    'GET /sessions/{session_id}/forks',
    200,
    ({ sessionId, query }) => {
      return client().get(`/api/v1/sessions/${sessionId}/forks${query}`);
    },
  ],
  [
    'GET /sessions/{session_id}/tags',
    200,
    ({ sessionId, query }) => {
      return client().get(`/api/v1/sessions/${sessionId}/tags${query}`);
    },
  ],
  [
    'PUT /sessions/{session_id}/tags',
    200,
    ({ sessionId, query }) => {
      return client()
        .put(`/api/v1/sessions/${sessionId}/tags${query}`)
        .send({ team: 'a' });
    },
  ],
  [
    'PATCH /sessions/{session_id}/tags',
    200,
    ({ sessionId, query }) => {
      return client()
        .patch(`/api/v1/sessions/${sessionId}/tags${query}`)
        .send({ team: 'a' });
    },
  ],
  [
    'DELETE /sessions/{session_id}',
    204,
    ({ sessionId, query }) => {
      return client().delete(`/api/v1/sessions/${sessionId}${query}`);
    },
  ],
];

/** Routes whose happy path needs a model or a paused generation. */
const TURN_ROUTES: Array<[string, Call]> = [
  [
    'POST /sessions/{session_id}/generate',
    ({ sessionId, query }) => {
      return client()
        .post(`/api/v1/sessions/${sessionId}/generate${query}`)
        .send({});
    },
  ],
  [
    'POST /sessions/{session_id}/tool-outputs',
    ({ sessionId, query }) => {
      return client()
        .post(`/api/v1/sessions/${sessionId}/tool-outputs${query}`)
        .send({
          generation_id: 'gen_missing',
          tool_outputs: [{ tool_call_id: 'call_1', output: 'x' }],
        });
    },
  ],
];

beforeAll(async () => {
  const setup = await setupProjectWithUsers({
    prefix: 'sessionagentpin',
    policyActions: ['agents:*', 'tools:*', 'conversations:*'],
    createNoPermUser: false,
  });
  token = setup.userToken;

  const provider = await authenticatedTestClient(setup.adminToken)
    .post('/api/v1/ai-providers')
    .send({
      project_id: setup.projectId,
      name: 'Session Agent Pin Provider',
      provider: 'ollama',
      default_model: 'llama3.2',
    });
  expect(provider.status).toBe(201);
  const agent = async (name: string): Promise<string> => {
    const res = await authenticatedTestClient(setup.adminToken)
      .post('/api/v1/agents')
      .send({
        project_id: setup.projectId,
        ai_provider_id: provider.body.id,
        name,
      });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };
  pinnedAgentId = await agent('Session Agent Pin A');
  otherAgentId = await agent('Session Agent Pin B');

  const tool = await client()
    .post('/api/v1/tools')
    .send({
      project_id: setup.projectId,
      name: 'pinned-sessions',
      type: 'builtin',
      actions: SESSION_ACTIONS,
      preset_parameters: { agent_id: pinnedAgentId },
    });
  expect(tool.status).toBe(201);
  toolId = tool.body.id;
});

describe('/api/v1/sessions/{session_id} with ?agent_id=', () => {
  test.each(ROUTES)(
    '%s answers a session of that agent as without it',
    async (_route, status, call) => {
      const sessionId = await createSession(pinnedAgentId);
      const res = await call({
        sessionId,
        query: `?agent_id=${pinnedAgentId}`,
      });
      expect(res.status).toBe(status);
    }
  );

  test.each([
    ...ROUTES.map(([route, , call]): [string, Call] => {
      return [route, call];
    }),
    ...TURN_ROUTES,
  ])(
    '%s is the 404 of a missing session for another agent',
    async (_r, call) => {
      const sessionId = await createSession(otherAgentId);
      const res = await call({
        sessionId,
        query: `?agent_id=${pinnedAgentId}`,
      });
      const missing = await client().get('/api/v1/sessions/sess_missing');

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe(missing.body.error.code);
      expect(res.body.error.message).toBe(
        missing.body.error.message.replace('sess_missing', sessionId)
      );

      const unchanged = await client().get(`/api/v1/sessions/${sessionId}`);
      expect(unchanged.status).toBe(200);
      expect(unchanged.body.name ?? null).toBeNull();
      expect(unchanged.body.tags ?? {}).toEqual({});
    }
  );

  test('a repeated agent_id is 400', async () => {
    const sessionId = await createSession(pinnedAgentId);
    const res = await client().get(
      `/api/v1/sessions/${sessionId}?agent_id=${pinnedAgentId}&agent_id=${otherAgentId}`
    );
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  test('is 401 without a credential', async () => {
    const sessionId = await createSession(pinnedAgentId);
    const res = await authenticatedTestClient('').get(
      `/api/v1/sessions/${sessionId}?agent_id=${pinnedAgentId}`
    );
    expect(res.status).toBe(401);
  });
});

describe('POST /api/v1/sessions/{session_id}/fork', () => {
  test('target_agent_id forks a pinned session onto another agent', async () => {
    const sessionId = await createSession(pinnedAgentId);
    const res = await client()
      .post(`/api/v1/sessions/${sessionId}/fork?agent_id=${pinnedAgentId}`)
      .send({ target_agent_id: otherAgentId });
    expect(res.status).toBe(201);
    expect(res.body.agent_id).toBe(otherAgentId);
    expect(res.body.forked_from_session_id).toBe(sessionId);
  });

  test('a body agent_id is refused', async () => {
    const sessionId = await createSession(pinnedAgentId);
    const res = await client()
      .post(`/api/v1/sessions/${sessionId}/fork`)
      .send({ agent_id: otherAgentId });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });
});

describe('a builtin tool presetting agent_id', () => {
  const BY_ID: Array<[string, Record<string, unknown>]> = [
    ['get-session', {}],
    ['update-session', { name: 'renamed' }],
    ['delete-session', {}],
    ['list-session-messages', {}],
    ['add-session-message', { message: 'hello' }],
    ['generate-session-response', {}],
    ['fork-session', {}],
    ['list-session-forks', {}],
    ['get-session-tags', {}],
    ['replace-session-tags', { team: 'a' }],
    ['merge-session-tags', { team: 'a' }],
  ];

  test.each(BY_ID)(
    '%s is 404 for a session of another agent, whatever the caller sends',
    async (action, input) => {
      const sessionId = await createSession(otherAgentId);
      const res = await callTool(action, {
        ...input,
        session_id: sessionId,
        agent_id: otherAgentId,
      });
      expect(res.status).toBe(404);
      expect(JSON.stringify(res.body)).toMatch(/RESOURCE_NOT_FOUND/);

      const unchanged = await client().get(`/api/v1/sessions/${sessionId}`);
      expect(unchanged.status).toBe(200);
      expect(unchanged.body.name ?? null).toBeNull();
    }
  );

  test('get-session answers a session of the pinned agent', async () => {
    const sessionId = await createSession(pinnedAgentId);
    const res = await callTool('get-session', { session_id: sessionId });
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(sessionId);
  });

  test('fork-session forks a pinned session onto target_agent_id', async () => {
    const sessionId = await createSession(pinnedAgentId);
    const res = await callTool('fork-session', {
      session_id: sessionId,
      target_agent_id: otherAgentId,
    });
    expect(res.status).toBe(200);
    expect(res.body.agent_id).toBe(otherAgentId);
  });
});
