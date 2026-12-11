import crypto from 'node:crypto';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { mockCreateGeneration } from '../../setupTestsAfterEnv';
import { authenticatedTestClient, testClient } from '../../testClient';

/**
 * A session is named under its agent,
 * `srn:project/<project_id>/agent/<agent_id>/session/<session_id>`: a grant on
 * one agent's sessions reaches that agent's sessions only, for an API key and
 * for an actor token alike, and a session's history is read through the
 * session on that name.
 */

const AUDIENCE = 'https://api.example.com';

const SESSION_ACTIONS = [
  'agents:CreateSession',
  'agents:GetSession',
  'agents:ListSessions',
  'agents:SendSessionMessage',
];

type Credential = { token: string; actorId?: string };

describe('a session sits under its agent', () => {
  const savedKey = process.env.TOOL_ASSERTION_PRIVATE_KEY;
  const savedAudience = process.env.ACTOR_TOKEN_AUDIENCE;
  let adminToken: string;
  let projectId: string;
  let agentA: string;
  let agentB: string;
  const credentials: Record<string, Credential> = {};
  /** Per credential, a session on each agent, each holding one user message. */
  const sessions: Record<string, { a: string; b: string }> = {};

  const admin = () => {
    return authenticatedTestClient(adminToken);
  };

  const create = async (path: string, body: Record<string, unknown>) => {
    const res = await admin().post(path).send(body);
    expect(res.status).toBe(201);
    return res.body;
  };

  const seededSession = async (args: {
    agentId: string;
    actorId?: string;
  }): Promise<string> => {
    const session = await create('/api/v1/sessions', {
      agent_id: args.agentId,
      ...(args.actorId ? { actor_id: args.actorId } : {}),
    });
    await create(`/api/v1/sessions/${session.id}/messages`, {
      message: `hello ${session.id}`,
    });
    return session.id;
  };

  beforeAll(async () => {
    process.env.ACTOR_TOKEN_AUDIENCE = AUDIENCE;
    process.env.TOOL_ASSERTION_PRIVATE_KEY = crypto
      .generateKeyPairSync('ed25519')
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString();
    const setup = await setupProjectWithUsers({
      prefix: 'sessunderagent',
      policyActions: [],
    });
    adminToken = setup.adminToken;
    projectId = setup.projectId;

    const provider = await create('/api/v1/ai-providers', {
      project_id: projectId,
      name: 'Session Under Agent Provider',
      provider: 'ollama',
      default_model: 'llama3.2',
    });
    const agent = async (name: string) => {
      return (
        await create('/api/v1/agents', {
          project_id: projectId,
          ai_provider_id: provider.id,
          name,
        })
      ).id as string;
    };
    agentA = await agent('Session Under Agent A');
    agentB = await agent('Session Under Agent B');

    const policy = await create('/api/v1/policies', {
      project_id: projectId,
      document: {
        statement: [
          {
            effect: 'Allow',
            action: SESSION_ACTIONS,
            resource: [`srn:project/${projectId}/agent/${agentA}/session`],
          },
        ],
      },
    });

    const key = await create('/api/v1/api-keys', {
      name: 'Session Under Agent Key',
      project_id: projectId,
      policy_ids: [policy.id],
    });
    credentials['an API key'] = { token: key.key };

    const actor = await create('/api/v1/actors', {
      project_id: projectId,
      name: 'Session Under Agent Actor',
    });
    const minted = await create('/api/v1/actor-tokens', {
      actor_id: actor.id,
      audience: AUDIENCE,
      policy_ids: [policy.id],
    });
    credentials['an actor token'] = {
      token: minted.access_token,
      actorId: actor.id,
    };

    for (const [name, credential] of Object.entries(credentials)) {
      sessions[name] = {
        a: await seededSession({
          agentId: agentA,
          actorId: credential.actorId,
        }),
        b: await seededSession({
          agentId: agentB,
          actorId: credential.actorId,
        }),
      };
    }
  });

  afterAll(() => {
    if (savedKey === undefined) delete process.env.TOOL_ASSERTION_PRIVATE_KEY;
    else process.env.TOOL_ASSERTION_PRIVATE_KEY = savedKey;
    if (savedAudience === undefined) delete process.env.ACTOR_TOKEN_AUDIENCE;
    else process.env.ACTOR_TOKEN_AUDIENCE = savedAudience;
  });

  const as = (name: string) => {
    return authenticatedTestClient(credentials[name].token);
  };

  const CREDENTIALS = ['an API key', 'an actor token'];

  /** An actor token opens a session for its own actor only. */
  const sessionBody = (name: string, agentId: string) => {
    const { actorId } = credentials[name];
    return { agent_id: agentId, ...(actorId ? { actor_id: actorId } : {}) };
  };

  test('a session names its agent in its srn', async () => {
    const id = sessions['an API key'].a;
    const res = await admin().get(`/api/v1/sessions/${id}`);
    expect(res.status).toBe(200);
    expect(res.body.srn).toBe(
      `srn:project/${projectId}/agent/${agentA}/session/${id}`
    );
  });

  describe('GET /api/v1/sessions/:session_id/messages', () => {
    test('without a credential (401)', async () => {
      const res = await testClient.get(
        `/api/v1/sessions/${sessions['an API key'].a}/messages`
      );
      expect(res.status).toBe(401);
    });

    test('an unknown session (404)', async () => {
      const res = await admin().get('/api/v1/sessions/sess_unknown/messages');
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('RESOURCE_NOT_FOUND');
    });

    test('an order other than asc or desc (400)', async () => {
      const res = await admin().get(
        `/api/v1/sessions/${sessions['an API key'].a}/messages?order=up`
      );
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('desc reads the history from its end', async () => {
      const id = sessions['an API key'].a;
      await create(`/api/v1/sessions/${id}/messages`, { message: 'last' });
      const res = await admin().get(
        `/api/v1/sessions/${id}/messages?order=desc&limit=1`
      );
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].content).toBe('last');
    });
  });

  describe.each(CREDENTIALS)('%s granted agent A’s sessions', (name) => {
    test('creates a session on agent A', async () => {
      const res = await as(name)
        .post('/api/v1/sessions')
        .send(sessionBody(name, agentA));
      expect(res.status).toBe(201);
      expect(res.body.agent_id).toBe(agentA);
    });

    test('is refused a session on agent B', async () => {
      const res = await as(name)
        .post('/api/v1/sessions')
        .send(sessionBody(name, agentB));
      expect(res.status).toBe(403);
      expect(res.body.error).toMatchObject({
        meta: {
          action: 'agents:CreateSession',
          resource: `srn:project/${projectId}/agent/${agentB}/session`,
        },
      });
    });

    test('reads a session of agent A', async () => {
      const res = await as(name).get(`/api/v1/sessions/${sessions[name].a}`);
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(sessions[name].a);
    });

    test('is refused a session of agent B', async () => {
      const res = await as(name).get(`/api/v1/sessions/${sessions[name].b}`);
      expect(res.status).toBe(403);
    });

    test('messages a session of agent A', async () => {
      const res = await as(name)
        .post(`/api/v1/sessions/${sessions[name].a}/messages`)
        .send({ message: 'more' });
      expect(res.status).toBe(201);
    });

    test('is refused a message to a session of agent B', async () => {
      const res = await as(name)
        .post(`/api/v1/sessions/${sessions[name].b}/messages`)
        .send({ message: 'more' });
      expect(res.status).toBe(403);
    });

    test('generates in a session of agent A', async () => {
      mockCreateGeneration.mockResolvedValueOnce({
        id: 'gen_session_under_agent',
        traceId: 'trc_session_under_agent',
        status: 'completed',
        output: { model: 'test-model', content: 'hi', finishReason: 'stop' },
      });
      const res = await as(name).post(
        `/api/v1/sessions/${sessions[name].a}/generate?wait=true`
      );
      expect(res.status).toBe(200);
      expect(res.body.generation_id).toMatch(/^gen_/);
    });

    test('is refused a generation in a session of agent B', async () => {
      const res = await as(name).post(
        `/api/v1/sessions/${sessions[name].b}/generate?wait=true`
      );
      expect(res.status).toBe(403);
    });

    test('reads the history of a session of agent A through the session', async () => {
      const id = sessions[name].a;
      const res = await as(name).get(`/api/v1/sessions/${id}/messages`);
      expect(res.status).toBe(200);
      expect(res.body.data[0]).toMatchObject({ role: 'user' });
      expect(JSON.stringify(res.body.data)).toContain(`hello ${id}`);
    });

    test('is refused the history of a session of agent B', async () => {
      const res = await as(name).get(
        `/api/v1/sessions/${sessions[name].b}/messages`
      );
      expect(res.status).toBe(403);
    });

    test('forks a session of agent A onto agent A', async () => {
      const res = await as(name)
        .post(`/api/v1/sessions/${sessions[name].a}/fork`)
        .send({ target_agent_id: agentA });
      expect(res.status).toBe(201);
      expect(res.body.agent_id).toBe(agentA);
    });

    test('is refused a fork onto agent B', async () => {
      const res = await as(name)
        .post(`/api/v1/sessions/${sessions[name].a}/fork`)
        .send({ target_agent_id: agentB });
      expect(res.status).toBe(403);
      expect(res.body.error).toMatchObject({
        meta: {
          action: 'agents:CreateSession',
          resource: `srn:project/${projectId}/agent/${agentB}/session`,
        },
      });
    });

    test('lists agent A’s sessions', async () => {
      const res = await as(name).get(
        `/api/v1/sessions?project_id=${projectId}&agent_id=${agentA}`
      );
      expect(res.status).toBe(200);
      expect(
        res.body.data.map((session: { id: string }) => {
          return session.id;
        })
      ).toContain(sessions[name].a);
    });

    test('is refused a list across agents', async () => {
      const res = await as(name).get(
        `/api/v1/sessions?project_id=${projectId}`
      );
      expect(res.status).toBe(403);
    });
  });

  test('a list across agents on every agent’s sessions shows only what evaluation allows', async () => {
    const policy = await create('/api/v1/policies', {
      project_id: projectId,
      document: {
        statement: [
          {
            effect: 'Allow',
            action: ['agents:ListSessions'],
            resource: [`srn:project/${projectId}/agent/*/session`],
          },
          {
            effect: 'Deny',
            action: ['agents:ListSessions'],
            resource: [`srn:project/${projectId}/agent/${agentB}`],
          },
        ],
      },
    });
    const key = await create('/api/v1/api-keys', {
      name: 'Session Lister Key',
      project_id: projectId,
      policy_ids: [policy.id],
    });
    const res = await authenticatedTestClient(key.key).get(
      `/api/v1/sessions?project_id=${projectId}&limit=100`
    );
    expect(res.status).toBe(200);
    const agentIds = new Set(
      res.body.data.map((session: { agent_id: string }) => {
        return session.agent_id;
      })
    );
    expect([...agentIds]).toEqual([agentA]);
  });
});
