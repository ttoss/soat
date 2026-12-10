import { db } from '../../../../src/db';
import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { pollGet } from '../../fixtures/poll';
import { secretSentinel } from '../../fixtures/secretSentinel';
import { mockCreateGeneration } from '../../setupTestsAfterEnv';
import { authenticatedTestClient, loginAs, testClient } from '../../testClient';

const TOOL_CONTEXT_TOKEN = secretSentinel({ label: 'session-tool-context' });

// Session messages are read through the session's underlying conversation:
// resolve the conversation_id from the session, then list the conversation's
// messages.
const listSessionMessages = async (token: string, sessionId: string) => {
  const sessionRes = await authenticatedTestClient(token).get(
    `/api/v1/sessions/${sessionId}`
  );
  return authenticatedTestClient(token).get(
    `/api/v1/conversations/${sessionRes.body.conversation_id}/messages`
  );
};

// The server runs in-process (supertest drives `app.callback()` directly), so
// mocking `Date.now` here is visible to the inactivity-TTL check the route
// handler reads. This lets TTL tests simulate elapsed time deterministically
// instead of sleeping past the real TTL window.
const withAdvancedClock = async <T>(
  ms: number,
  fn: () => Promise<T>
): Promise<T> => {
  const spy = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + ms);
  try {
    return await fn();
  } finally {
    spy.mockRestore();
  }
};

describe('Sessions', () => {
  let adminToken: string;
  let userToken: string;
  let projectId: string;
  let aiProviderId: string;
  let agentId: string;

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'sess',
      policyActions: [
        'agents:CreateAgent',
        'agents:CreateSession',
        'agents:ListSessions',
        'agents:GetSession',
        'agents:UpdateSession',
        'agents:DeleteSession',
        'agents:SendSessionMessage',
        'agents:SubmitSessionToolOutputs',
        'generations:ResumeGeneration',
        'conversations:GetConversation',
        'conversations:UpdateConversation',
        'documents:GetDocument',
      ],
      createNoPermUser: false,
    });

    adminToken = setup.adminToken;
    userToken = setup.userToken;
    projectId = setup.projectId;

    const aiProvRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/ai-providers')
      .send({
        project_id: projectId,
        name: 'Sessions Test Provider',
        provider: 'ollama',
        default_model: 'llama3.2',
      });
    aiProviderId = aiProvRes.body.id;

    const agentRes = await authenticatedTestClient(userToken)
      .post('/api/v1/agents')
      .send({
        project_id: projectId,
        ai_provider_id: aiProviderId,
        name: 'Sessions Test Agent',
      });
    agentId = agentRes.body.id;
  });

  // ── Create Session ─────────────────────────────────────────────────────

  describe('POST /api/v1/sessions', () => {
    test('authenticated user can create a session', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId });

      expect(response.status).toBe(201);
      expect(response.body.id).toMatch(/^sess_/);
      expect(response.body.agent_id).toBe(agentId);
      expect(response.body.conversation_id).toMatch(/^conv_/);
      expect(response.body.status).toBe('open');
    });

    test('can create a session with optional fields', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, name: 'Test Session' });

      expect(response.status).toBe(201);
      expect(response.body.name).toBe('Test Session');
      expect(response.body.actor_id).toBeNull();
    });

    // A session provisions a conversation but deliberately no actor — the
    // caller links one. Without it there is no end-user attribution, so its
    // generations match no actor-scoped quota.
    test('creates no actors — the caller links one via actor_id', async () => {
      const listActors = async () => {
        const res = await authenticatedTestClient(adminToken).get(
          `/api/v1/actors?project_id=${projectId}&limit=100`
        );
        expect(res.status).toBe(200);
        expect(res.body.next_cursor).toBeNull();
        return res.body.data.length;
      };
      const before = await listActors();

      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId });

      expect(response.status).toBe(201);
      expect(response.body.actor_id).toBeNull();

      expect(await listActors()).toBe(before);
    });

    test('unauthenticated request returns 401', async () => {
      const response = await testClient
        .post('/api/v1/sessions')
        .send({ agent_id: agentId });

      expect(response.status).toBe(401);
    });

    test('missing agent_id returns 400', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({});

      expect(response.status).toBe(400);
    });

    test('invalid agentId returns 404', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: 'agt_nonexistent' });

      expect(response.status).toBe(404);
    });

    test('can create a session with toolContext', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({
          agent_id: agentId,
          tool_context: { user_id: 'u1', env: 'test' },
        });

      expect(response.status).toBe(201);
      const stored = await db.Session.findOne({
        where: { publicId: response.body.id },
      });
      expect(stored?.toolContext).toEqual({ user_id: 'u1', env: 'test' });
    });

    test.each([
      ['a number value', { user_id: 42 }],
      ['a nested object value', { user: { id: 'u1' } }],
      ['an array body', ['u1']],
    ])('refuses %s in tool_context with 400', async (_label, toolContext) => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, tool_context: toolContext });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_FAILED');
    });

    // Its keys are HTTP header names, not naturali engine field names, so every shape is
    // stored as sent and the outbound header is predictable from the request
    // body alone.
    test('stores tool_context keys verbatim, whatever their case', async () => {
      const toolContext = {
        tenant_external_id: 'snake',
        tenantExternalId: 'camel',
        'tenant-external-id': 'kebab',
        PascalKey: 'pascal',
      };

      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, tool_context: toolContext });

      expect(response.status).toBe(201);

      const stored = await db.Session.findOne({
        where: { publicId: response.body.id },
      });
      expect(stored?.toolContext).toEqual(toolContext);
    });

    // The bag is what a session's tools authorize with — a per-user token as
    // much as a value the project would call public — so reading a session is
    // never a way to obtain one.
    test('no read returns the bag', async () => {
      const created = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({
          agent_id: agentId,
          tool_context: { ocaToken: TOOL_CONTEXT_TOKEN },
        });
      expect(created.status).toBe(201);
      expect(JSON.stringify(created.body)).not.toContain(TOOL_CONTEXT_TOKEN);

      const read = await authenticatedTestClient(userToken).get(
        `/api/v1/sessions/${created.body.id}`
      );
      expect(read.status).toBe(200);
      expect(JSON.stringify(read.body)).not.toContain(TOOL_CONTEXT_TOKEN);

      const listed = await authenticatedTestClient(userToken).get(
        `/api/v1/sessions?agent_id=${agentId}`
      );
      expect(listed.status).toBe(200);
      expect(JSON.stringify(listed.body)).not.toContain(TOOL_CONTEXT_TOKEN);
    });

    // Where a generation runs, the chokepoint stamps the trusted identity over
    // the caller's. A session's stored bag also reaches a `builtin` tool call,
    // so a forged key is dropped on the write rather than carried by the row.
    test('strips the reserved identity keys from the stored bag', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({
          agent_id: agentId,
          tool_context: {
            Session_ID: 'ses_forged',
            actor_id: 'act_forged',
            tenant: 'acme',
          },
        });

      expect(response.status).toBe(201);
      const stored = await db.Session.findOne({
        where: { publicId: response.body.id },
      });
      expect(stored?.toolContext).toEqual({ tenant: 'acme' });
    });

    // Keys an inbound normalizer would collapse into one (`user_id` → `userId`)
    // survive as two independent headers, so neither value is silently dropped
    // before validation can see it.
    test('keeps snake_case and camelCase spellings as distinct keys', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({
          agent_id: agentId,
          tool_context: { user_id: 'snake', userId: 'camel' },
        });

      expect(response.status).toBe(201);
      const stored = await db.Session.findOne({
        where: { publicId: response.body.id },
      });
      expect(stored?.toolContext).toEqual({
        user_id: 'snake',
        userId: 'camel',
      });
    });

    // A session forwards its values as written, so a `{{secret:...}}` in one is
    // a literal, not a reference: it is stored as typed and never held to a
    // secret that exists. A trigger, whose firing resolves them, is the carrier
    // that refuses a dangling one.
    test('stores a ref-shaped value as written', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({
          agent_id: agentId,
          tool_context: { ocaToken: '{{secret:sec_doesnotexist}}' },
        });

      expect(response.status).toBe(201);
      const stored = await db.Session.findOne({
        where: { publicId: response.body.id },
      });
      expect(stored?.toolContext).toEqual({
        ocaToken: '{{secret:sec_doesnotexist}}',
      });
    });

    test('rejects a tool_context key that cannot be an HTTP header name', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({
          agent_id: agentId,
          tool_context: { 'bad key': 'x' },
        });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('INVALID_TOOL_CONTEXT_KEY');
      expect(response.body.error.meta.keys).toEqual(['bad key']);
    });

    test('rejects two tool_context keys that map to the same header', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({
          agent_id: agentId,
          tool_context: { UserId: 'a', userId: 'b' },
        });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('INVALID_TOOL_CONTEXT_KEY');
      // The reported header is the second key's, verbatim — header names are
      // case-insensitive, so it folds onto the first key's field.
      expect(response.body.error.meta.header).toBe(
        'X-Naturali-Engine-Context-userId'
      );
      expect(response.body.error.meta.keys).toEqual(['UserId', 'userId']);
    });
  });

  // ── List Sessions ──────────────────────────────────────────────────────

  describe('GET /api/v1/sessions', () => {
    test('authenticated user can list sessions', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/sessions?agent_id=${agentId}`
      );

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.data)).toBe(true);
      expect(response.body.data.length).toBeGreaterThan(0);
    });

    test('can filter by status', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/sessions?agent_id=${agentId}&status=open`
      );

      expect(response.status).toBe(200);
      for (const session of response.body.data) {
        expect(session.status).toBe('open');
      }
    });

    test('a repeated status filter ORs its values', async () => {
      const open = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId });
      const closed = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId });
      await authenticatedTestClient(userToken)
        .patch(`/api/v1/sessions/${closed.body.id}`)
        .send({ status: 'closed' });

      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/sessions?agent_id=${agentId}&status=closed&status=expired&limit=100`
      );

      expect(response.status).toBe(200);
      const ids = response.body.data.map((s: { id: string }) => {
        return s.id;
      });
      expect(ids).toContain(closed.body.id);
      expect(ids).not.toContain(open.body.id);
    });

    test('a status outside the vocabulary is refused with 400', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/sessions?agent_id=${agentId}&status=active`
      );

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('pages with limit and cursor', async () => {
      await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId });
      await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId });

      const first = await authenticatedTestClient(userToken).get(
        `/api/v1/sessions?agent_id=${agentId}&limit=1`
      );
      expect(first.status).toBe(200);
      expect(first.body.data).toHaveLength(1);
      expect(typeof first.body.next_cursor).toBe('string');

      const second = await authenticatedTestClient(userToken)
        .get(`/api/v1/sessions?agent_id=${agentId}`)
        .query({ limit: 1, cursor: first.body.next_cursor });
      expect(second.status).toBe(200);
      expect(second.body.data).toHaveLength(1);
      expect(second.body.data[0].id).not.toBe(first.body.data[0].id);
    });

    test('a cursor reused under another filter returns 400', async () => {
      const first = await authenticatedTestClient(userToken).get(
        `/api/v1/sessions?agent_id=${agentId}&limit=1`
      );

      const response = await authenticatedTestClient(userToken)
        .get('/api/v1/sessions')
        .query({ limit: 1, cursor: first.body.next_cursor });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('INVALID_CURSOR');
    });

    test('can filter by actorId', async () => {
      // Create an actor to use for filtering
      const actorRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/actors')
        .send({
          project_id: projectId,
          name: 'filter-test-actor',
        });
      const actorId = actorRes.body.id;
      expect(actorId).toMatch(/^actor_/);

      // Create two sessions using that actor
      await authenticatedTestClient(userToken).post('/api/v1/sessions').send({
        agent_id: agentId,
        name: 'actorId filter seed',
        actor_id: actorId,
      });

      await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, actor_id: actorId });

      // Filter by actorId — all returned sessions must share the same actorId
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/sessions?agent_id=${agentId}&actor_id=${actorId}`
      );

      expect(response.status).toBe(200);
      expect(response.body.data.length).toBeGreaterThanOrEqual(2);
      for (const session of response.body.data) {
        expect(session.actor_id).toBe(actorId);
      }
    });

    test('unauthenticated request returns 401', async () => {
      const response = await testClient.get(
        `/api/v1/sessions?agent_id=${agentId}`
      );

      expect(response.status).toBe(401);
    });
  });

  // ── Get Session ────────────────────────────────────────────────────────

  describe('GET /api/v1/sessions/:sessionId', () => {
    let sessionId: string;

    beforeAll(async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, name: 'Get Test Session' });
      sessionId = res.body.id;
    });

    test('authenticated user can get a session', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/sessions/${sessionId}`
      );

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(sessionId);
      expect(response.body.name).toBe('Get Test Session');
    });

    test('non-existent session returns 404', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/sessions/sess_nonexistent`
      );

      expect(response.status).toBe(404);
    });

    test('unauthenticated request returns 401', async () => {
      const response = await testClient.get(`/api/v1/sessions/${sessionId}`);

      expect(response.status).toBe(401);
    });

    test('user without permission returns 404', async () => {
      await authenticatedTestClient(adminToken)
        .post('/api/v1/users')
        .send({ username: 'sessgetnoperm', password: 'sessgetnopass' });
      const unprivilegedToken = await loginAs('sessgetnoperm', 'sessgetnopass');

      const response = await authenticatedTestClient(unprivilegedToken).get(
        `/api/v1/sessions/${sessionId}`
      );

      expect(response.status).toBe(404);
    });
  });

  // ── Update Session ─────────────────────────────────────────────────────

  describe('PATCH /api/v1/sessions/:sessionId', () => {
    let sessionId: string;

    beforeAll(async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, name: 'Update Test' });
      sessionId = res.body.id;
    });

    test('can update session name', async () => {
      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/sessions/${sessionId}`)
        .send({ name: 'Updated Name' });

      expect(response.status).toBe(200);
      expect(response.body.name).toBe('Updated Name');
    });

    test('can close a session', async () => {
      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/sessions/${sessionId}`)
        .send({ status: 'closed' });

      expect(response.status).toBe(200);
      expect(response.body.status).toBe('closed');
    });

    test('a status outside the enum is refused and not stored', async () => {
      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/sessions/${sessionId}`)
        .send({ status: 'weird' });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_FAILED');
      const stored = await db.Session.findOne({
        where: { publicId: sessionId },
      });
      expect(stored?.status).not.toBe('weird');
    });

    test('can update session toolContext', async () => {
      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/sessions/${sessionId}`)
        .send({ tool_context: { env: 'prod' } });

      expect(response.status).toBe(200);
      expect(response.body.tool_context).toBeUndefined();
      const stored = await db.Session.findOne({
        where: { publicId: sessionId },
      });
      expect(stored?.toolContext).toEqual({ env: 'prod' });
    });

    // One representation for "no context": an explicit empty bag clears the
    // stored one rather than persisting a bag with nothing in it.
    test('an empty bag clears the stored one', async () => {
      await authenticatedTestClient(userToken)
        .patch(`/api/v1/sessions/${sessionId}`)
        .send({ tool_context: { env: 'prod' } });

      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/sessions/${sessionId}`)
        .send({ tool_context: {} });

      expect(response.status).toBe(200);
      const stored = await db.Session.findOne({
        where: { publicId: sessionId },
      });
      expect(stored?.toolContext).toBeNull();
    });

    test('rejects an invalid tool_context key on update', async () => {
      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/sessions/${sessionId}`)
        .send({ tool_context: { 'bad:key': 'x' } });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('INVALID_TOOL_CONTEXT_KEY');
    });

    // A closed session can never dispatch another tool call, so the bag is
    // cleared rather than left resting on a row nothing will read again.
    test('closing a session clears its stored tool_context', async () => {
      const createRes = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({
          agent_id: agentId,
          name: 'Close Clears Context',
          tool_context: { tenant: 'acme' },
        });
      const closeTargetId = createRes.body.id;

      const closeRes = await authenticatedTestClient(userToken)
        .patch(`/api/v1/sessions/${closeTargetId}`)
        .send({ status: 'closed' });
      expect(closeRes.status).toBe(200);

      const stored = await db.Session.findOne({
        where: { publicId: closeTargetId },
      });
      expect(stored?.toolContext).toBeNull();
    });

    test('unauthenticated request returns 401', async () => {
      const response = await testClient
        .patch(`/api/v1/sessions/${sessionId}`)
        .send({ name: 'Nope' });

      expect(response.status).toBe(401);
    });
  });

  // ── Delete Session ─────────────────────────────────────────────────────

  describe('DELETE /api/v1/sessions/:sessionId', () => {
    let sessionId: string;

    beforeAll(async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, name: 'Delete Test' });
      sessionId = res.body.id;
    });

    test('can delete a session', async () => {
      const response = await authenticatedTestClient(userToken).delete(
        `/api/v1/sessions/${sessionId}`
      );

      expect(response.status).toBe(204);
    });

    test('deleted session returns 404', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/sessions/${sessionId}`
      );

      expect(response.status).toBe(404);
    });

    test('deleting a session deletes its turn documents', async () => {
      const created = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, name: 'Delete Turns Test' });
      for (const message of ['First turn', 'Second turn']) {
        await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${created.body.id}/messages`)
          .send({ message });
      }
      const messages = await listSessionMessages(userToken, created.body.id);
      const documentIds = (
        messages.body.data as Array<{ document_id: string }>
      ).map((message) => {
        return message.document_id;
      });
      expect(documentIds).toHaveLength(2);

      const deleted = await authenticatedTestClient(userToken).delete(
        `/api/v1/sessions/${created.body.id}`
      );
      expect(deleted.status).toBe(204);

      for (const documentId of documentIds) {
        const document = await authenticatedTestClient(userToken).get(
          `/api/v1/documents/${documentId}`
        );
        expect(document.status).toBe(404);
      }
    });

    test('unauthenticated request returns 401', async () => {
      const response = await testClient.delete(
        `/api/v1/sessions/sess_doesnotmatter`
      );

      expect(response.status).toBe(401);
    });
  });

  // ── Add Session Message ────────────────────────────────────────────────

  describe('POST /api/v1/sessions/:sessionId/messages', () => {
    let sessionId: string;

    beforeAll(async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, name: 'Add Message Test' });
      sessionId = res.body.id;
    });

    test('saves user message and returns 201', async () => {
      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${sessionId}/messages`)
        .send({ message: 'Hello from test' });

      expect(response.status).toBe(201);
      expect(response.body.role).toBe('user');
      expect(response.body.content).toBe('Hello from test');
    });

    test('unauthenticated request returns 401', async () => {
      const response = await testClient
        .post(`/api/v1/sessions/${sessionId}/messages`)
        .send({ message: 'Hello' });

      expect(response.status).toBe(401);
    });

    test('unknown session returns 404', async () => {
      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/sess_doesnotexist/messages`)
        .send({ message: 'Hello' });

      expect(response.status).toBe(404);
    });

    test('accepts per-request toolContext', async () => {
      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${sessionId}/messages`)
        .send({ message: 'Hi', tool_context: { req_key: 'val' } });

      expect(response.status).toBe(201);
    });

    test('accepts document_id and stores document-backed user message', async () => {
      const createDocumentRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/documents')
        .send({
          project_id: projectId,
          content: 'Document content for session input',
          filename: 'session-input.txt',
        });

      expect(createDocumentRes.status).toBe(201);

      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${sessionId}/messages`)
        .send({ document_id: createDocumentRes.body.id });

      expect(response.status).toBe(201);
      expect(response.body.role).toBe('user');
      expect(response.body.content).toBe('Document content for session input');
      expect(response.body.document_id).toBe(createDocumentRes.body.id);
    });

    test('missing message body returns 400', async () => {
      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${sessionId}/messages`)
        .send({});

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('non-string message returns 400', async () => {
      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${sessionId}/messages`)
        .send({ message: 123 });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('non-string document_id returns 400', async () => {
      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${sessionId}/messages`)
        .send({ document_id: 123 });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('message and document_id are mutually exclusive', async () => {
      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${sessionId}/messages`)
        .send({ message: 'Hello', document_id: 'doc_x' });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_FAILED');
    });

    describe('idempotency_key', () => {
      test('first call with idempotency_key returns 201', async () => {
        const response = await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${sessionId}/messages`)
          .send({
            message: 'Idempotent message',
            idempotency_key: 'idem-key-1',
          });

        expect(response.status).toBe(201);
        expect(response.body.role).toBe('user');
        expect(response.body.content).toBe('Idempotent message');
      });

      test('duplicate call with same idempotency_key returns 200 with original message', async () => {
        const key = 'idem-key-dup-' + Date.now();

        const first = await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${sessionId}/messages`)
          .send({ message: 'Original message', idempotency_key: key });

        expect(first.status).toBe(201);

        const second = await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${sessionId}/messages`)
          .send({ message: 'Original message', idempotency_key: key });

        expect(second.status).toBe(200);
        expect(second.body.role).toBe('user');
        expect(second.body.content).toBe('Original message');
      });

      test('reusing an idempotency_key with a different message returns 409', async () => {
        const key = 'idem-key-reused-' + Date.now();

        const first = await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${sessionId}/messages`)
          .send({ message: 'Original message', idempotency_key: key });
        expect(first.status).toBe(201);

        const reused = await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${sessionId}/messages`)
          .send({ message: 'Different message', idempotency_key: key });

        expect(reused.status).toBe(409);
        expect(reused.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
      });

      test('a document_id message is deduplicated by its key', async () => {
        const key = 'idem-key-document-' + Date.now();
        const document = await authenticatedTestClient(adminToken)
          .post('/api/v1/documents')
          .send({
            project_id: projectId,
            content: 'Idempotent document input',
            filename: `idempotent-input-${Date.now()}.txt`,
          });
        expect(document.status).toBe(201);

        const first = await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${sessionId}/messages`)
          .send({ document_id: document.body.id, idempotency_key: key });
        expect(first.status).toBe(201);

        const retry = await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${sessionId}/messages`)
          .send({ document_id: document.body.id, idempotency_key: key });

        expect(retry.status).toBe(200);
        expect(retry.body.document_id).toBe(document.body.id);
      });

      test('two concurrent messages sharing a key save one', async () => {
        const key = 'idem-key-concurrent-' + Date.now();
        const send = () => {
          return authenticatedTestClient(userToken)
            .post(`/api/v1/sessions/${sessionId}/messages`)
            .send({ message: 'Concurrent message', idempotency_key: key });
        };

        const [a, b] = await Promise.all([send(), send()]);

        expect([a.status, b.status].sort()).toEqual([200, 201]);
      });

      test('the Idempotency-Key header names the message the way the body field does', async () => {
        const key = 'idem-key-header-' + Date.now();

        const first = await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${sessionId}/messages`)
          .set('Idempotency-Key', key)
          .send({ message: 'Header message' });

        expect(first.status).toBe(201);

        const second = await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${sessionId}/messages`)
          .send({ message: 'Header message', idempotency_key: key });

        expect(second.status).toBe(200);
        expect(second.body.content).toBe('Header message');
      });

      test('an Idempotency-Key header disagreeing with idempotency_key returns 400', async () => {
        const response = await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${sessionId}/messages`)
          .set('Idempotency-Key', 'idem-key-a-' + Date.now())
          .send({
            message: 'Two keys',
            idempotency_key: 'idem-key-b-' + Date.now(),
          });

        expect(response.status).toBe(400);
        expect(response.body.error.code).toBe('VALIDATION_FAILED');
      });

      test('the transcript carries the key each message was posted with', async () => {
        const key = 'idem-key-transcript-' + Date.now();
        const keyed = await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${sessionId}/messages`)
          .send({ message: 'Keyed transcript message', idempotency_key: key });
        expect(keyed.status).toBe(201);
        const unkeyed = await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${sessionId}/messages`)
          .send({ message: 'Unkeyed transcript message' });
        expect(unkeyed.status).toBe(201);

        const list = await listSessionMessages(userToken, sessionId);

        expect(list.status).toBe(200);
        const byDocument = (documentId: string) => {
          return list.body.data.find((m: { document_id: string }) => {
            return m.document_id === documentId;
          });
        };
        expect(byDocument(keyed.body.document_id).idempotency_key).toBe(key);
        expect(byDocument(unkeyed.body.document_id).idempotency_key).toBeNull();
      });

      test('same idempotency_key in different sessions is allowed', async () => {
        const key = 'idem-key-cross-session-' + Date.now();

        const sessionRes = await authenticatedTestClient(userToken)
          .post('/api/v1/sessions')
          .send({
            agent_id: agentId,
            name: 'Second session for idempotency test',
          });
        const secondSessionId = sessionRes.body.id;

        const first = await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${sessionId}/messages`)
          .send({ message: 'Session 1 message', idempotency_key: key });

        expect(first.status).toBe(201);

        const second = await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${secondSessionId}/messages`)
          .send({ message: 'Session 2 message', idempotency_key: key });

        expect(second.status).toBe(201);
        expect(second.body.content).toBe('Session 2 message');
      });
    });
  });

  // ── Generate Session Response ──────────────────────────────────────────

  describe('POST /api/v1/sessions/:sessionId/generate', () => {
    let sessionId: string;

    beforeAll(async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, name: 'Generate Test' });
      sessionId = res.body.id;
    });

    test('unauthenticated request returns 401', async () => {
      const response = await testClient.post(
        `/api/v1/sessions/${sessionId}/generate?wait=true`
      );

      expect(response.status).toBe(401);
    });

    test('unknown session returns 404', async () => {
      const response = await authenticatedTestClient(userToken).post(
        `/api/v1/sessions/sess_doesnotexist/generate?wait=true`
      );

      expect(response.status).toBe(404);
    });

    test.each(['?wait=true', '?wait=false'])(
      'a session with no message answers 400 NO_MESSAGE_TO_ANSWER (%s)',
      async (query) => {
        const empty = await authenticatedTestClient(userToken)
          .post('/api/v1/sessions')
          .send({ agent_id: agentId, name: 'Empty Before Generate' });

        const response = await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${empty.body.id}/generate${query}`)
          .send({});

        expect(response.status).toBe(400);
        expect(response.body.error.code).toBe('NO_MESSAGE_TO_ANSWER');
        const session = await db.Session.findOne({
          where: { publicId: empty.body.id },
        });
        const generations = await db.Generation.count({
          where: { sessionId: session?.id },
        });
        expect(generations).toBe(0);
      }
    );

    test('background by default: request without wait returns 202 accepted', async () => {
      // Add a message first so there is something to generate from
      await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${sessionId}/messages`)
        .send({ message: 'Tell me about deployment' });

      const response = await authenticatedTestClient(userToken).post(
        `/api/v1/sessions/${sessionId}/generate`
      );

      expect(response.status).toBe(202);
      expect(response.body.status).toBe('accepted');
      expect(response.body.session_id).toBe(sessionId);
      expect(response.body.generation_id).toMatch(/^gen_/);
      expect(response.body.trace_id).toEqual(expect.any(String));

      const generation = await authenticatedTestClient(adminToken).get(
        `/api/v1/generations/${response.body.generation_id}`
      );
      expect(generation.status).toBe(200);
      expect(generation.body.session_id).toBe(sessionId);
      expect(generation.body.trace_id).toBe(response.body.trace_id);
    });

    test('background mode refuses a closed session synchronously (409)', async () => {
      const closed = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, name: 'Closed Before Generate' });
      await authenticatedTestClient(userToken)
        .patch(`/api/v1/sessions/${closed.body.id}`)
        .send({ status: 'closed' });

      const response = await authenticatedTestClient(userToken).post(
        `/api/v1/sessions/${closed.body.id}/generate`
      );

      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe('SESSION_CLOSED');
    });

    test('accepts per-request toolContext in async mode', async () => {
      await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${sessionId}/messages`)
        .send({ message: 'Another message' });

      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${sessionId}/generate?wait=false`)
        .send({ tool_context: { req_key: 'val' } });

      expect(response.status).toBe(202);
    });
  });

  // ── Tags ───────────────────────────────────────────────────────────────

  describe('Session Tags', () => {
    let sessionId: string;

    beforeAll(async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, name: 'Tags Test' });
      sessionId = res.body.id;
    });

    test('GET tags returns empty object for new session', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/sessions/${sessionId}/tags`
      );

      expect(response.status).toBe(200);
      expect(response.body).toEqual({});
    });

    test('PATCH merges tags onto a session with no existing tags', async () => {
      const sessionRes = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, name: 'Merge Onto Empty Tags Test' });

      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/sessions/${sessionRes.body.id}/tags`)
        .send({ team: 'support' });

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ team: 'support' });
    });

    test('PUT replaces all tags', async () => {
      const response = await authenticatedTestClient(userToken)
        .put(`/api/v1/sessions/${sessionId}/tags`)
        .send({ env: 'production', priority: 'high' });

      expect(response.status).toBe(200);
      expect(response.body.env).toBe('production');
      expect(response.body.priority).toBe('high');
    });

    test('PATCH merges tags', async () => {
      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/sessions/${sessionId}/tags`)
        .send({ team: 'support' });

      expect(response.status).toBe(200);
      expect(response.body.env).toBe('production');
      expect(response.body.team).toBe('support');
    });

    test('GET tags returns 404 for non-existent session', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/sessions/sess_nonexistent/tags`
      );

      expect(response.status).toBe(404);
    });

    test('PUT tags returns 404 for non-existent session', async () => {
      const response = await authenticatedTestClient(userToken)
        .put(`/api/v1/sessions/sess_nonexistent/tags`)
        .send({ env: 'test' });

      expect(response.status).toBe(404);
    });

    test('PATCH tags returns 404 for non-existent session', async () => {
      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/sessions/sess_nonexistent/tags`)
        .send({ env: 'test' });

      expect(response.status).toBe(404);
    });
  });

  // ── Context window limiting ───────────────────────────────────────────

  describe('Context window limiting', () => {
    let contextAgentId: string;
    let contextSessionId: string;

    beforeAll(async () => {
      const agentRes = await authenticatedTestClient(userToken)
        .post('/api/v1/agents')
        .send({
          project_id: projectId,
          ai_provider_id: aiProviderId,
          name: 'Context Limit Agent',
          max_context_messages: 2,
        });
      contextAgentId = agentRes.body.id;

      const sessionRes = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: contextAgentId, name: 'Context Limit Test' });
      contextSessionId = sessionRes.body.id;

      for (let i = 1; i <= 4; i++) {
        await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${contextSessionId}/messages`)
          .send({ message: `Message ${i}` });
      }
    });

    afterEach(() => {
      jest.clearAllMocks();
    });

    test('generation sends only the last max_context_messages messages to the model', async () => {
      mockCreateGeneration.mockResolvedValueOnce({
        id: 'gen_ctx_01',
        traceId: 'trc_ctx_01',
        status: 'completed',
        output: { model: 'test-model', content: 'Reply', finishReason: 'stop' },
      });

      const response = await authenticatedTestClient(userToken).post(
        `/api/v1/sessions/${contextSessionId}/generate?wait=true`
      );

      expect(response.status).toBe(200);
      expect(mockCreateGeneration).toHaveBeenCalledTimes(1);

      const callArgs = mockCreateGeneration.mock.calls[0][0] as {
        messages: Array<{ role: string; content: string }>;
      };
      const nonSystemMessages = callArgs.messages.filter((m) => {
        return m.role !== 'system';
      });
      expect(nonSystemMessages).toHaveLength(2);
      expect(nonSystemMessages[0].content).toContain('Message 3');
      expect(nonSystemMessages[1].content).toContain('Message 4');
    });

    test('a message bag stays out of model history', async () => {
      const sessionRes = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: contextAgentId, name: 'Metadata Annotation Test' });
      const metadataSessionId = sessionRes.body.id;
      const conversationId = sessionRes.body.conversation_id;

      const msgRes = await authenticatedTestClient(userToken)
        .post(`/api/v1/conversations/${conversationId}/messages`)
        .send({
          role: 'user',
          message: 'Message with metadata',
          metadata: { channel: 'slack' },
        });
      expect(msgRes.status).toBe(201);

      mockCreateGeneration.mockResolvedValueOnce({
        id: 'gen_meta_01',
        traceId: 'trc_meta_01',
        status: 'completed',
        output: { model: 'test-model', content: 'Reply', finishReason: 'stop' },
      });

      const response = await authenticatedTestClient(userToken).post(
        `/api/v1/sessions/${metadataSessionId}/generate?wait=true`
      );

      expect(response.status).toBe(200);
      const callArgs = mockCreateGeneration.mock.calls[0][0] as {
        messages: Array<{ role: string; content: string }>;
      };
      const carrying = callArgs.messages.find((m) => {
        return m.content.includes('slack');
      });
      expect(carrying).toBeUndefined();

      const turn = callArgs.messages.find((m) => {
        return m.content.includes('Message with metadata');
      });
      expect(turn).toBeDefined();
    });
  });

  // ── Closed session guards ─────

  describe('closed session guards', () => {
    let closedSessionId: string;

    beforeAll(async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, name: 'Close Guard Test' });
      closedSessionId = res.body.id;

      // Add a message so the session has history
      await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${closedSessionId}/messages`)
        .send({ message: 'Message before close' });

      // Close the session
      const closeRes = await authenticatedTestClient(userToken)
        .patch(`/api/v1/sessions/${closedSessionId}`)
        .send({ status: 'closed' });
      expect(closeRes.status).toBe(200);
      expect(closeRes.body.status).toBe('closed');
    });

    test('adding a message to a closed session returns 409 SESSION_CLOSED', async () => {
      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${closedSessionId}/messages`)
        .send({ message: 'Should not be added' });

      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe('SESSION_CLOSED');
    });

    test('generating for a closed session returns 409 SESSION_CLOSED', async () => {
      const response = await authenticatedTestClient(userToken).post(
        `/api/v1/sessions/${closedSessionId}/generate?wait=true`
      );

      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe('SESSION_CLOSED');
    });

    test('a new session created after close starts with zero messages', async () => {
      const newSessionRes = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, name: 'Fresh Session After Close' });

      expect(newSessionRes.status).toBe(201);
      const newSessionId = newSessionRes.body.id;

      const messagesRes = await listSessionMessages(userToken, newSessionId);

      expect(messagesRes.status).toBe(200);
      expect(messagesRes.body.data).toHaveLength(0);
    });

    test('a new session accepts messages independently of the closed session', async () => {
      const newSessionRes = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, name: 'Independent Session' });
      const newSessionId = newSessionRes.body.id;

      const addRes = await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${newSessionId}/messages`)
        .send({ message: 'Fresh start' });

      expect(addRes.status).toBe(201);
      expect(addRes.body.content).toBe('Fresh start');

      // Confirm old closed session still rejects
      const rejectRes = await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${closedSessionId}/messages`)
        .send({ message: 'Still rejected' });

      expect(rejectRes.status).toBe(409);
      expect(rejectRes.body.error.code).toBe('SESSION_CLOSED');
    });
  });

  // ── Permission checks ─────────────────────────────────────────────────

  describe('Permission enforcement', () => {
    let unprivilegedToken: string;

    beforeAll(async () => {
      // User with no policies has no access to project resources
      const _res = await authenticatedTestClient(adminToken)
        .post('/api/v1/users')
        .send({ username: 'sessnoperm', password: 'sessnopass' });

      unprivilegedToken = await loginAs('sessnoperm', 'sessnopass');
    });

    test('a caller none of whose policies name the agent’s project is 404', async () => {
      const response = await authenticatedTestClient(unprivilegedToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId });

      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('RESOURCE_NOT_FOUND');
    });

    test('a caller permitted in no project lists an empty page', async () => {
      const response = await authenticatedTestClient(unprivilegedToken).get(
        `/api/v1/sessions?agent_id=${agentId}`
      );

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ data: [], next_cursor: null });
    });

    test('naming a project without ListSessions permission returns 403', async () => {
      const response = await authenticatedTestClient(unprivilegedToken)
        .get('/api/v1/sessions')
        .query({ project_id: projectId });

      expect(response.status).toBe(403);
    });
  });

  // ── Message ordering with concurrent writes ─────────────────────────────

  describe('Message ordering with concurrent writes', () => {
    let resolveGeneration: (() => void) | undefined;
    let orderingSessionId: string;

    beforeEach(async () => {
      jest.useRealTimers();
      resolveGeneration = undefined;

      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, name: 'ordering-test' });
      orderingSessionId = res.body.id;

      mockCreateGeneration.mockImplementationOnce((args) => {
        // A turn's record exists before the provider is called.
        void args.onRecorded?.({
          generationId: 'gen_test_01',
          traceId: 'trc_test_01',
        });
        return new Promise((resolve) => {
          resolveGeneration = () => {
            return resolve({
              id: 'gen_test_01',
              traceId: 'trc_test_01',
              status: 'completed',
              output: {
                model: 'test-model',
                content: 'Hi there',
                finishReason: 'stop',
              },
            });
          };
        });
      });
    });

    afterEach(() => {
      jest.clearAllMocks();
      jest.useFakeTimers({ advanceTimers: true });
    });

    test('assistant reply is inserted at snapshotPosition+1, not after concurrent user message', async () => {
      // 1. Add initial user message → position 0
      await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${orderingSessionId}/messages`)
        .send({ message: 'Hello' })
        .expect(201);

      // 2. Trigger async generation (returns 202, background task starts)
      await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${orderingSessionId}/generate?wait=false`)
        .expect(202);

      // 3. Poll until the mock has been entered (resolveGeneration is assigned)
      const mockDeadline = Date.now() + 5000;
      await new Promise<void>((resolve, reject) => {
        const check = () => {
          if (resolveGeneration) return resolve();
          if (Date.now() >= mockDeadline)
            return reject(
              new Error('Timeout: createGeneration mock was never invoked')
            );
          setImmediate(check);
        };
        setImmediate(check);
      });

      // 4. Insert concurrent user message while LLM is paused
      await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${orderingSessionId}/messages`)
        .send({ message: 'Follow-up?' })
        .expect(201);

      // 5. Unblock the LLM mock → generation completes
      resolveGeneration!();

      // 6. Poll until generation is done (generatingAt becomes falsy)
      const doneDeadline = Date.now() + 5000;
      await new Promise<void>((resolve, reject) => {
        const poll = async () => {
          if (Date.now() >= doneDeadline)
            return reject(
              new Error('Timeout waiting for generation to complete')
            );
          const s = await authenticatedTestClient(userToken).get(
            `/api/v1/sessions/${orderingSessionId}`
          );
          if (!s.body.generating_at) return resolve();
          setTimeout(poll, 50);
        };
        setTimeout(poll, 50);
      });

      // 7. Fetch messages ordered by position ASC
      const msgsRes = await listSessionMessages(userToken, orderingSessionId);
      expect(msgsRes.status).toBe(200);

      const messages: Array<{
        role: string;
        content: string;
        position: number;
      }> = msgsRes.body.data;

      // The assistant is at position 1 (snapshotPosition+1),
      // not pushed to position 2 by the concurrent user message
      expect(messages).toHaveLength(3);
      expect(messages[0]).toMatchObject({
        role: 'user',
        content: 'Hello',
        position: 0,
      });
      expect(messages[1]).toMatchObject({
        role: 'assistant',
        content: 'Hi there',
        position: 1,
      });
      expect(messages[2]).toMatchObject({
        role: 'user',
        content: 'Follow-up?',
        position: 2,
      });
    });
  });

  // ── Cancel-previous generation ─────────────────────────────────────────

  describe('Cancel-previous generation', () => {
    let cancelSessionId: string;

    beforeEach(async () => {
      jest.useRealTimers();

      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, name: 'cancel-previous-test' });
      cancelSessionId = res.body.id;

      // Add a message so there's something to generate from
      await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${cancelSessionId}/messages`)
        .send({ message: 'Initial message' });
    });

    afterEach(() => {
      jest.clearAllMocks();
    });

    test('second generate request aborts in-flight generation and starts a new one', async () => {
      let firstAborted = false;
      let signalFirstStarted!: () => void;
      const firstStarted = new Promise<void>((r) => {
        signalFirstStarted = r;
      });

      // First call: blocks until the abort signal fires
      mockCreateGeneration.mockImplementationOnce((args) => {
        // A turn's record exists before the provider is called.
        void args.onRecorded?.({
          generationId: 'gen_cancel_01',
          traceId: 'trc_cancel_01',
        });
        return new Promise((_, reject) => {
          signalFirstStarted();
          args.abortSignal?.addEventListener('abort', () => {
            firstAborted = true;
            reject(
              Object.assign(new Error('The operation was aborted'), {
                name: 'AbortError',
              })
            );
          });
        });
      });

      // Second call: resolves immediately to simulate a successful generation
      mockCreateGeneration.mockImplementationOnce(() => {
        return Promise.resolve({
          id: 'gen_cancel_02',
          traceId: 'trc_cancel_02',
          status: 'completed',
          output: {
            model: 'test-model',
            content: 'Second reply',
            finishReason: 'stop',
          },
        });
      });

      // Start first generation (async, fire-and-forget)
      await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${cancelSessionId}/generate?wait=false`)
        .expect(202);

      // Wait until the first mock has started (generatingAt is set in DB)
      await firstStarted;

      // Trigger second generation — should cancel the first and start fresh
      const secondRes = await authenticatedTestClient(userToken).post(
        `/api/v1/sessions/${cancelSessionId}/generate?wait=false`
      );
      expect(secondRes.status).toBe(202);

      // Poll until the abort propagates to the first mock's listener
      const deadline = Date.now() + 5000;
      await new Promise<void>((resolve, reject) => {
        const check = () => {
          if (firstAborted) return resolve();
          if (Date.now() >= deadline)
            return reject(
              new Error('Timeout: first generation was never aborted')
            );
          setImmediate(check);
        };
        setImmediate(check);
      });

      expect(firstAborted).toBe(true);
    });

    test('controller is removed from map after successful generation', async () => {
      mockCreateGeneration.mockResolvedValueOnce({
        id: 'gen_cleanup_01',
        traceId: 'trc_cleanup_01',
        status: 'completed',
        output: { model: 'test-model', content: 'Done', finishReason: 'stop' },
      });

      // Sync generate — waits for completion
      const res = await authenticatedTestClient(userToken).post(
        `/api/v1/sessions/${cancelSessionId}/generate?wait=true`
      );
      expect(res.status).toBe(200);

      // generating_at should be cleared, meaning the controller was removed
      const sessionRes = await authenticatedTestClient(userToken).get(
        `/api/v1/sessions/${cancelSessionId}`
      );
      expect(sessionRes.body.generating_at).toBeNull();

      // A subsequent generate should NOT return 409 (controller was cleaned up)
      mockCreateGeneration.mockResolvedValueOnce({
        id: 'gen_cleanup_02',
        traceId: 'trc_cleanup_02',
        status: 'completed',
        output: {
          model: 'test-model',
          content: 'Second',
          finishReason: 'stop',
        },
      });

      const secondRes = await authenticatedTestClient(userToken).post(
        `/api/v1/sessions/${cancelSessionId}/generate?wait=true`
      );
      expect(secondRes.status).toBe(200);
    });

    test('controller is removed from map after generation error', async () => {
      // Simulate createGeneration throwing a non-abort error
      mockCreateGeneration.mockRejectedValueOnce(
        new Error('Simulated LLM error')
      );

      const res = await authenticatedTestClient(userToken).post(
        `/api/v1/sessions/${cancelSessionId}/generate?wait=true`
      );
      // The error propagates as a 500
      expect(res.status).toBe(500);

      // generating_at should be cleared even after an error
      const sessionRes = await authenticatedTestClient(userToken).get(
        `/api/v1/sessions/${cancelSessionId}`
      );
      expect(sessionRes.body.generating_at).toBeNull();

      // A subsequent generate should work normally (no stale controller)
      mockCreateGeneration.mockResolvedValueOnce({
        id: 'gen_after_err_01',
        traceId: 'trc_after_err_01',
        status: 'completed',
        output: {
          model: 'test-model',
          content: 'Recovery',
          finishReason: 'stop',
        },
      });

      const recoveryRes = await authenticatedTestClient(userToken).post(
        `/api/v1/sessions/${cancelSessionId}/generate?wait=true`
      );
      expect(recoveryRes.status).toBe(200);
    });

    test('stale generatingAt in the DB blocks a new generate call within the timeout window, but is ignored once the timeout has elapsed', async () => {
      const sessionRes = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, name: 'stale-generating-at-test' });
      const staleSessionId = sessionRes.body.id;

      await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${staleSessionId}/messages`)
        .send({ message: 'Initial message' });

      // Simulate a crashed/restarted process: generatingAt is set in the DB
      // but there is no in-memory AbortController for this session (the map
      // is empty for a session that never generated in this process).
      const session = await db.Session.findOne({
        where: { publicId: staleSessionId },
      });
      await session!.update({ generatingAt: new Date() });

      // Within the 5-minute timeout window, the guard should reject the call.
      const blockedRes = await authenticatedTestClient(userToken).post(
        `/api/v1/sessions/${staleSessionId}/generate?wait=true`
      );
      expect(blockedRes.status).toBe(409);
      expect(blockedRes.body.error.code).toBe('GENERATION_ALREADY_IN_PROGRESS');

      // Once the timeout window has elapsed, the stale generatingAt is
      // ignored and generation proceeds normally.
      mockCreateGeneration.mockResolvedValueOnce({
        id: 'gen_stale_01',
        traceId: 'trc_stale_01',
        status: 'completed',
        output: {
          model: 'test-model',
          content: 'Recovered',
          finishReason: 'stop',
        },
      });

      const recoveredRes = await withAdvancedClock(6 * 60 * 1000, () => {
        return authenticatedTestClient(userToken).post(
          `/api/v1/sessions/${staleSessionId}/generate?wait=true`
        );
      });
      expect(recoveredRes.status).toBe(200);
    });
  });

  describe('autoGenerate', () => {
    let autoSessionId: string;

    beforeAll(async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, auto_generate: true });
      autoSessionId = res.body.id;
    });

    beforeEach(() => {
      jest.useRealTimers();
    });

    test('create session with autoGenerate returns autoGenerate: true', async () => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/sessions/${autoSessionId}`
      );
      expect(res.status).toBe(200);
      expect(res.body.auto_generate).toBe(true);
    });

    test('PATCH session toggles autoGenerate', async () => {
      const res = await authenticatedTestClient(userToken)
        .patch(`/api/v1/sessions/${autoSessionId}`)
        .send({ auto_generate: false });
      expect(res.status).toBe(200);
      expect(res.body.auto_generate).toBe(false);

      // restore
      await authenticatedTestClient(userToken)
        .patch(`/api/v1/sessions/${autoSessionId}`)
        .send({ auto_generate: true });
    });

    describe('POST /messages with autoGenerate=true (idle session)', () => {
      let resolveGeneration: (() => void) | undefined;
      let generationStarted: Promise<void>;
      let signalGenerationStarted: () => void;

      beforeEach(() => {
        generationStarted = new Promise<void>((r) => {
          signalGenerationStarted = r;
        });
        mockCreateGeneration.mockImplementationOnce((args) => {
          // A turn's record exists before the provider is called.
          void args.onRecorded?.({
            generationId: 'gen_auto_01',
            traceId: 'trc_auto_01',
          });
          return new Promise((resolve) => {
            signalGenerationStarted();
            resolveGeneration = () => {
              return resolve({
                id: 'gen_auto_01',
                traceId: 'trc_auto_01',
                status: 'completed',
                output: {
                  model: 'test-model',
                  content: 'Auto reply',
                  finishReason: 'stop',
                },
              });
            };
          });
        });
      });

      afterEach(() => {
        jest.clearAllMocks();
      });

      test('triggers generation and returns generation result', async () => {
        // Ensure session is idle (no generatingAt)
        const sessionRes = await authenticatedTestClient(userToken).get(
          `/api/v1/sessions/${autoSessionId}`
        );
        expect(sessionRes.body.generating_at).toBeNull();

        // Calling .then() immediately starts the HTTP request without waiting for
        // the response, so the server begins processing and eventually calls
        // createGeneration — necessary before we can await generationStarted.
        const messagePromise = authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${autoSessionId}/messages`)
          .send({ message: 'Trigger auto-gen' })
          .then((r) => {
            return r;
          });

        // Wait for mock to be entered using Promise signaling (timer-independent)
        await generationStarted;
        resolveGeneration!();

        const res = await messagePromise;
        expect(res.status).toBe(201);
        // When autoGenerate fires, response should have generation fields
        expect(res.body).toHaveProperty('generation_id');
        expect(res.body.status).toBe('completed');
      });
    });

    describe('POST /messages with autoGenerate=true but busy session', () => {
      let busySessionId: string;

      beforeAll(async () => {
        const res = await authenticatedTestClient(userToken)
          .post('/api/v1/sessions')
          .send({ agent_id: agentId, auto_generate: true });
        busySessionId = res.body.id;
      });

      afterEach(() => {
        jest.clearAllMocks();
      });

      test('returns saved user message when generation is already in progress', async () => {
        let signalGenerationStarted!: () => void;
        const generationStarted = new Promise<void>((r) => {
          signalGenerationStarted = r;
        });

        mockCreateGeneration.mockImplementation((args) => {
          // A turn's record exists before the provider is called.
          void args.onRecorded?.({
            generationId: 'gen_busy_01',
            traceId: 'trc_busy_01',
          });
          return new Promise(() => {
            // Signal that createGeneration was called (generatingAt is already
            // set in DB before this point), then never resolve to keep session busy
            signalGenerationStarted();
          });
        });

        // Trigger async generation to set generatingAt in the background
        await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${busySessionId}/generate?wait=false`)
          .expect(202);

        // Wait for createGeneration to be called via Promise signaling (timer-independent).
        // By the time createGeneration is called, generatingAt is already set in DB.
        await generationStarted;

        // Now add a message while generation is in progress
        const res = await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${busySessionId}/messages`)
          .send({ message: 'Message while busy' });

        expect(res.status).toBe(201);
        expect(res.body.role).toBe('user');
        expect(res.body.content).toBe('Message while busy');
      });
    });
  });

  // ── Tool Outputs ─────────────────────────────────────────────────────────

  describe('POST /api/v1/sessions/:sessionId/tool-outputs', () => {
    let sessionId: string;

    beforeAll(async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, name: 'Tool Outputs Test' });
      sessionId = res.body.id;
    });

    test('unauthenticated request returns 401', async () => {
      const response = await testClient
        .post(`/api/v1/sessions/${sessionId}/tool-outputs`)
        .send({
          generation_id: 'gen_1',
          tool_outputs: [{ tool_call_id: 'tc_1', output: 'result' }],
        });

      expect(response.status).toBe(401);
    });

    test('missing generationId returns 400', async () => {
      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${sessionId}/tool-outputs`)
        .send({ tool_outputs: [{ tool_call_id: 'tc_1', output: 'result' }] });

      expect(response.status).toBe(400);
      expect(response.body.error.message).toMatch(/generation_id/);
    });

    test('missing toolOutputs returns 400', async () => {
      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${sessionId}/tool-outputs`)
        .send({ generation_id: 'gen_test_001' });

      expect(response.status).toBe(400);
      expect(response.body.error).toBeDefined();
    });

    test('empty toolOutputs array returns 400', async () => {
      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${sessionId}/tool-outputs`)
        .send({ generation_id: 'gen_test_001', tool_outputs: [] });

      expect(response.status).toBe(400);
      expect(response.body.error).toBeDefined();
    });
  });

  // ── Sync Generate ─────────────────────────────────────────────────────────

  describe('POST /api/v1/sessions/:sessionId/generate - sync', () => {
    let syncSessionId: string;

    beforeAll(async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, name: 'Sync Generate Test' });
      syncSessionId = res.body.id;

      await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${syncSessionId}/messages`)
        .send({ message: 'Hello sync' });
    });

    afterEach(() => {
      jest.clearAllMocks();
    });

    test('sync generate returns 200 with generation result when successful', async () => {
      mockCreateGeneration.mockResolvedValueOnce({
        id: 'gen_sync_test',
        traceId: 'trc_sync_test',
        status: 'completed',
        output: {
          model: 'test-model',
          content: 'Sync response',
          finishReason: 'stop',
        },
      });

      const response = await authenticatedTestClient(userToken).post(
        `/api/v1/sessions/${syncSessionId}/generate?wait=true`
      );

      expect(response.status).toBe(200);
      expect(response.body).toBeDefined();
    });
  });

  // ── Generate - requires_action ────────────────────────────────────────────

  describe('POST /api/v1/sessions/:sessionId/generate - requires_action', () => {
    let sessionId: string;

    beforeAll(async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, name: 'Requires Action Test' });
      sessionId = res.body.id;

      await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${sessionId}/messages`)
        .send({ message: 'Use a tool' });
    });

    afterEach(() => {
      jest.clearAllMocks();
    });

    test('returns requires_action when generation needs tool outputs', async () => {
      mockCreateGeneration.mockResolvedValueOnce({
        id: 'gen_req_action_01',
        traceId: 'trc_req_action_01',
        status: 'requires_action',
        requiredAction: {
          type: 'submit_tool_outputs' as const,
          toolCalls: [
            {
              id: 'tc_req_001',
              toolName: 'get_weather',
              args: { location: 'Paris' },
            },
          ],
        },
      });

      const response = await authenticatedTestClient(userToken).post(
        `/api/v1/sessions/${sessionId}/generate?wait=true`
      );

      expect(response.status).toBe(200);
      expect(response.body.status).toBe('requires_action');
      expect(response.body.generation_id).toBe('gen_req_action_01');
      expect(response.body.required_action).toBeDefined();
    });
  });

  // ── Tool Outputs - execution paths ────────────────────────────────────────

  describe('POST /api/v1/sessions/:sessionId/tool-outputs - execution', () => {
    let sessionId: string;

    beforeAll(async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, name: 'Tool Outputs Exec Test' });
      sessionId = res.body.id;
    });

    test('an unknown generation_id returns 404', async () => {
      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${sessionId}/tool-outputs`)
        .send({
          generation_id: 'gen_nonexistent_tooltest_001',
          tool_outputs: [{ tool_call_id: 'tc_1', output: 'some result' }],
        });

      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('GENERATION_NOT_FOUND');
    });

    test('returns 404 when session does not exist', async () => {
      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/sess_doesnotexist000/tool-outputs`)
        .send({
          generation_id: 'gen_any_001',
          tool_outputs: [{ tool_call_id: 'tc_1', output: 'result' }],
        });

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });
  });

  // ── Session with pre-existing actor ─────────────────────

  describe('Session created with pre-existing actor_id', () => {
    let preExistingActorId: string;
    let sessionWithActorId: string;

    beforeAll(async () => {
      // Create a human actor explicitly (adminToken has all permissions)
      const actorRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/actors')
        .send({ project_id: projectId, name: 'Pedro' });
      expect(actorRes.status).toBe(201);
      preExistingActorId = actorRes.body.id;

      // Create a session using the pre-existing actor
      const sessionRes = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({
          agent_id: agentId,
          actor_id: preExistingActorId,
          auto_generate: false,
        });
      expect(sessionRes.status).toBe(201);
      sessionWithActorId = sessionRes.body.id;
      expect(sessionRes.body.actor_id).toBe(preExistingActorId);
    });

    test('adding a message to a session with pre-existing actor returns 201', async () => {
      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${sessionWithActorId}/messages`)
        .send({ message: 'olá, tudo bem?' });

      expect(response.status).toBe(201);
      expect(response.body.role).toBe('user');
      expect(response.body.content).toBe('olá, tudo bem?');
    });

    test('delete session with pre-existing actor does not delete the actor', async () => {
      // Create a second session reusing the same actor to verify it is not
      // deleted when the first session is deleted.
      const secondSessionRes = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, actor_id: preExistingActorId });
      expect(secondSessionRes.status).toBe(201);
      const secondSessionId = secondSessionRes.body.id;

      // Deleting the first session must not delete the pre-existing actor
      // (which is still referenced by the second session).
      const deleteRes = await authenticatedTestClient(userToken).delete(
        `/api/v1/sessions/${sessionWithActorId}`
      );
      expect(deleteRes.status).toBe(204);

      // Second session must still be usable — the actor was not deleted.
      const msgRes = await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${secondSessionId}/messages`)
        .send({ message: 'still works?' });
      expect(msgRes.status).toBe(201);

      // Clean up the second session
      await authenticatedTestClient(userToken).delete(
        `/api/v1/sessions/${secondSessionId}`
      );
    });
  });

  describe("the session's conversation", () => {
    const createActor = async (name: string): Promise<string> => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/actors')
        .send({ project_id: projectId, name });
      expect(res.status).toBe(201);
      return res.body.id;
    };

    const createSession = async (actorId?: string) => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, ...(actorId ? { actor_id: actorId } : {}) });
      expect(res.status).toBe(201);
      return res.body as { id: string; conversation_id: string };
    };

    const conversationActor = async (conversationId: string) => {
      const res = await authenticatedTestClient(adminToken).get(
        `/api/v1/conversations/${conversationId}`
      );
      expect(res.status).toBe(200);
      return res.body.actor_id;
    };

    test("carries the session's actor", async () => {
      const actorId = await createActor('Conversation Owner');

      const session = await createSession(actorId);

      expect(await conversationActor(session.conversation_id)).toBe(actorId);
    });

    test('of a session without an actor has none', async () => {
      const session = await createSession();

      expect(await conversationActor(session.conversation_id)).toBeNull();
    });

    test("an update naming another actor is 400 and keeps the session's", async () => {
      const actorId = await createActor('Kept Owner');
      const otherActorId = await createActor('Other Owner');
      const session = await createSession(actorId);

      const res = await authenticatedTestClient(userToken)
        .patch(`/api/v1/conversations/${session.conversation_id}`)
        .send({ name: 'renamed', actor_id: otherActorId });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(await conversationActor(session.conversation_id)).toBe(actorId);
    });
  });

  // The reserved identity keys are stamped at the generation chokepoint,
  // not here. What this path owes it: the typed, trusted `sessionId` argument,
  // and caller bags forwarded without inventing identity keys.

  describe('identity keys at the generation boundary', () => {
    let sessionWithActorId: string;
    let testActorId: string;
    const testActorExternalId = '+15559876543';

    beforeAll(async () => {
      const actorRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/actors')
        .send({
          project_id: projectId,
          name: 'Context Test Actor',
          external_id: testActorExternalId,
        });
      expect(actorRes.status).toBe(201);
      testActorId = actorRes.body.id;

      const withActorRes = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({
          agent_id: agentId,
          name: 'With Actor Context Test',
          actor_id: testActorId,
        });
      sessionWithActorId = withActorRes.body.id;

      await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${sessionWithActorId}/messages`)
        .send({ message: 'test message with actor' });
    });

    afterEach(() => {
      jest.clearAllMocks();
    });

    test('the trusted sessionId is passed as a typed argument, and the session path invents no identity keys in the bag', async () => {
      mockCreateGeneration.mockResolvedValueOnce({
        id: 'gen_typed_session_01',
        traceId: 'trc_typed_session_01',
        status: 'completed',
        output: {
          model: 'test-model',
          content: 'Reply with actor',
          finishReason: 'stop',
        },
      });

      const response = await authenticatedTestClient(userToken).post(
        `/api/v1/sessions/${sessionWithActorId}/generate?wait=true`
      );

      expect(response.status).toBe(200);
      expect(mockCreateGeneration).toHaveBeenCalledTimes(1);

      const callArgs = mockCreateGeneration.mock.calls[0][0] as {
        sessionId?: string;
        toolContext?: Record<string, string>;
      };
      // Identity travels on the typed argument the chokepoint stamps from —
      // never invented into the caller bag on this path.
      expect(callArgs.sessionId).toBe(sessionWithActorId);
      expect(callArgs.toolContext).not.toHaveProperty('session_id');
      expect(callArgs.toolContext).not.toHaveProperty('actor_id');
      expect(callArgs.toolContext).not.toHaveProperty('actor_external_id');
    });

    test('caller bags merge with per-request values winning, and forged identity keys are left for the chokepoint to strip', async () => {
      await authenticatedTestClient(userToken)
        .patch(`/api/v1/sessions/${sessionWithActorId}`)
        .send({
          tool_context: { tenant: 'persisted', region: 'us-east-1' },
        });

      mockCreateGeneration.mockResolvedValueOnce({
        id: 'gen_merge_ctx_01',
        traceId: 'trc_merge_ctx_01',
        status: 'completed',
        output: {
          model: 'test-model',
          content: 'Reply with actor',
          finishReason: 'stop',
        },
      });

      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${sessionWithActorId}/generate?wait=true`)
        .send({
          tool_context: { tenant: 'request', session_id: 'ses_forged' },
        });

      expect(response.status).toBe(200);
      expect(mockCreateGeneration).toHaveBeenCalledTimes(1);

      const callArgs = mockCreateGeneration.mock.calls[0][0] as {
        sessionId?: string;
        toolContext?: Record<string, string>;
      };
      expect(callArgs.toolContext).toMatchObject({
        tenant: 'request',
        region: 'us-east-1',
      });
      // The forged key is forwarded verbatim here; createGeneration's context
      // builder strips it and stamps the trusted value from `sessionId`
      // (asserted end-to-end in lib/generationContextPinning.test.ts).
      expect(callArgs.sessionId).toBe(sessionWithActorId);

      // Restore state so it doesn't leak into other tests in this block.
      await authenticatedTestClient(userToken)
        .patch(`/api/v1/sessions/${sessionWithActorId}`)
        .send({ tool_context: {} });
    });
  });

  // ── Inactivity TTL ─────────────────────────────────────────────────────

  describe('inactivity TTL', () => {
    test('can create a session with inactivity_ttl_seconds', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, inactivity_ttl_seconds: 300 });

      expect(response.status).toBe(201);
      expect(response.body.inactivity_ttl_seconds).toBe(300);
    });

    test('inactivity_ttl_seconds defaults to 0 (never expires)', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId });

      expect(response.status).toBe(201);
      expect(response.body.inactivity_ttl_seconds).toBe(0);
    });

    test('generate returns SESSION_EXPIRED when TTL has elapsed', async () => {
      // Create a session with a very short TTL (1 second)
      const sessionRes = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, inactivity_ttl_seconds: 1 });
      expect(sessionRes.status).toBe(201);
      const sessionId = sessionRes.body.id;

      // Add a message to start the inactivity clock
      await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${sessionId}/messages`)
        .send({ message: 'hello' });

      // Advance the clock past the 1-second TTL instead of sleeping.
      const { genRes, msgRes } = await withAdvancedClock(1500, async () => {
        // Generate should fail with SESSION_EXPIRED
        const generate = await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${sessionId}/generate?wait=true`)
          .send({});

        // Once marked expired in the DB, posting a message must also be
        // rejected.
        const message = await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${sessionId}/messages`)
          .send({ message: 'still trying after expiry' });

        return { genRes: generate, msgRes: message };
      });

      expect(genRes.status).toBe(410);
      expect(genRes.body.error.code).toBe('SESSION_EXPIRED');
      expect(msgRes.status).toBe(410);
      expect(msgRes.body.error.code).toBe('SESSION_EXPIRED');
    });

    // Auto-expiry is a background check triggered on the next call, not a
    // caller-driven close — the bag is cleared the same way regardless of
    // which path reaches a terminal status.
    test('TTL auto-expiry clears the stored tool_context', async () => {
      const sessionRes = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({
          agent_id: agentId,
          inactivity_ttl_seconds: 1,
          tool_context: { tenant: 'acme' },
        });
      expect(sessionRes.status).toBe(201);
      const expiringId = sessionRes.body.id;

      await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${expiringId}/messages`)
        .send({ message: 'hello' });

      await withAdvancedClock(1500, async () => {
        await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${expiringId}/generate?wait=true`)
          .send({});
      });

      const stored = await db.Session.findOne({
        where: { publicId: expiringId },
      });
      expect(stored?.status).toBe('expired');
      expect(stored?.toolContext).toBeNull();
    });

    test('generate succeeds when within TTL window', async () => {
      mockCreateGeneration.mockResolvedValueOnce({
        id: 'gen_ttl_ok',
        traceId: 'trc_ttl_ok',
        status: 'completed',
        output: {
          model: 'test-model',
          content: 'hello',
          finishReason: 'stop',
        },
      });

      const sessionRes = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, inactivity_ttl_seconds: 60 });
      expect(sessionRes.status).toBe(201);
      const sessionId = sessionRes.body.id;

      await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${sessionId}/messages`)
        .send({ message: 'hello' });

      const genRes = await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${sessionId}/generate?wait=true`)
        .send({});

      expect(genRes.status).toBe(200);
    });

    test('expired session is excluded from ?status=open', async () => {
      const sessionRes = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, inactivity_ttl_seconds: 1 });
      expect(sessionRes.status).toBe(201);
      const expiredId = sessionRes.body.id;

      // Advance the clock past the 1-second TTL instead of sleeping, then
      // trigger lazy expiry via GET.
      const getRes = await withAdvancedClock(1500, () => {
        return authenticatedTestClient(userToken).get(
          `/api/v1/sessions/${expiredId}`
        );
      });
      expect(getRes.status).toBe(200);
      expect(getRes.body.status).toBe('expired');

      // Must not appear in ?status=open
      const listOpen = await authenticatedTestClient(userToken).get(
        `/api/v1/sessions?agent_id=${agentId}&status=open`
      );
      expect(listOpen.status).toBe(200);
      const openIds = listOpen.body.data.map((s: { id: string }) => {
        return s.id;
      });
      expect(openIds).not.toContain(expiredId);

      // Must appear in ?status=expired
      const listExpired = await authenticatedTestClient(userToken).get(
        `/api/v1/sessions?agent_id=${agentId}&status=expired`
      );
      expect(listExpired.status).toBe(200);
      const expiredIds = listExpired.body.data.map((s: { id: string }) => {
        return s.id;
      });
      expect(expiredIds).toContain(expiredId);
    });

    test('listSessions lazily expires rows before returning', async () => {
      const sessionRes = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, inactivity_ttl_seconds: 1 });
      expect(sessionRes.status).toBe(201);
      const lazyId = sessionRes.body.id;

      // Advance the clock past the 1-second TTL instead of sleeping, then
      // trigger expiry via list (no single GET).
      const listRes = await withAdvancedClock(1500, () => {
        return authenticatedTestClient(userToken).get(
          `/api/v1/sessions?agent_id=${agentId}`
        );
      });
      expect(listRes.status).toBe(200);
      const found = listRes.body.data.find((s: { id: string }) => {
        return s.id === lazyId;
      });
      expect(found).toBeDefined();
      expect(found.status).toBe('expired');
    });

    test('generate on expired session updates status to expired before returning 410', async () => {
      const sessionRes = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, inactivity_ttl_seconds: 1 });
      expect(sessionRes.status).toBe(201);
      const sessionId = sessionRes.body.id;

      await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${sessionId}/messages`)
        .send({ message: 'hello' });

      // Advance the clock past the 1-second TTL instead of sleeping.
      const genRes = await withAdvancedClock(1500, () => {
        return authenticatedTestClient(userToken).post(
          `/api/v1/sessions/${sessionId}/generate?wait=true`
        );
      });
      expect(genRes.status).toBe(410);
      expect(genRes.body.error.code).toBe('SESSION_EXPIRED');

      // DB must now reflect expired status
      const getRes = await authenticatedTestClient(userToken).get(
        `/api/v1/sessions/${sessionId}`
      );
      expect(getRes.status).toBe(200);
      expect(getRes.body.status).toBe('expired');
    });

    test('session with TTL 0 never expires', async () => {
      mockCreateGeneration.mockResolvedValueOnce({
        id: 'gen_ttl_zero',
        traceId: 'trc_ttl_zero',
        status: 'completed',
        output: {
          model: 'test-model',
          content: 'hello',
          finishReason: 'stop',
        },
      });

      const sessionRes = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, inactivity_ttl_seconds: 0 });
      expect(sessionRes.status).toBe(201);
      const sessionId = sessionRes.body.id;

      await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${sessionId}/messages`)
        .send({ message: 'hello' });

      const genRes = await authenticatedTestClient(userToken)
        .post(`/api/v1/sessions/${sessionId}/generate?wait=true`)
        .send({});

      expect(genRes.status).toBe(200);
    });

    test('generate on a session with no prior message falls back to createdAt, and re-checking an already-expired session does not re-update its status', async () => {
      const sessionRes = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, inactivity_ttl_seconds: 1 });
      expect(sessionRes.status).toBe(201);
      const sessionId = sessionRes.body.id;
      // No message has ever been posted, so last_activity_at is still null —
      // the expiry check must fall back to createdAt.
      expect(sessionRes.body.last_activity_at).toBeNull();

      // Advance the clock past the 1-second TTL and call generate twice: the
      // first call transitions the session to 'expired', the second call
      // must still reject with SESSION_EXPIRED without re-writing the status.
      const { first, second } = await withAdvancedClock(1500, async () => {
        const firstRes = await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${sessionId}/generate?wait=true`)
          .send({});
        const secondRes = await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${sessionId}/generate?wait=true`)
          .send({});
        return { first: firstRes, second: secondRes };
      });

      expect(first.status).toBe(410);
      expect(first.body.error.code).toBe('SESSION_EXPIRED');
      expect(second.status).toBe(410);
      expect(second.body.error.code).toBe('SESSION_EXPIRED');

      const getRes = await authenticatedTestClient(userToken).get(
        `/api/v1/sessions/${sessionId}`
      );
      expect(getRes.status).toBe(200);
      expect(getRes.body.status).toBe('expired');
    });

    test('GET session returns persisted inactivity_ttl_seconds', async () => {
      const createRes = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, inactivity_ttl_seconds: 450 });
      expect(createRes.status).toBe(201);
      const sessionId = createRes.body.id;

      const getRes = await authenticatedTestClient(userToken).get(
        `/api/v1/sessions/${sessionId}`
      );
      expect(getRes.status).toBe(200);
      expect(getRes.body.inactivity_ttl_seconds).toBe(450);
    });

    test('PATCH session can update inactivity_ttl_seconds', async () => {
      const createRes = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, inactivity_ttl_seconds: 300 });
      expect(createRes.status).toBe(201);
      const sessionId = createRes.body.id;

      const patchRes = await authenticatedTestClient(userToken)
        .patch(`/api/v1/sessions/${sessionId}`)
        .send({ inactivity_ttl_seconds: 900 });
      expect(patchRes.status).toBe(200);
      expect(patchRes.body.inactivity_ttl_seconds).toBe(900);

      const getRes = await authenticatedTestClient(userToken).get(
        `/api/v1/sessions/${sessionId}`
      );
      expect(getRes.body.inactivity_ttl_seconds).toBe(900);
    });

    test('updating inactivity_ttl_seconds to 0 disables expiry', async () => {
      const createRes = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, inactivity_ttl_seconds: 1 });
      expect(createRes.status).toBe(201);
      const sessionId = createRes.body.id;

      await authenticatedTestClient(userToken)
        .patch(`/api/v1/sessions/${sessionId}`)
        .send({ inactivity_ttl_seconds: 0 });

      // Advance the clock well past what would have been the TTL window
      // instead of sleeping — ttl=0 must never expire regardless of elapsed
      // time.
      const getRes = await withAdvancedClock(1200, () => {
        return authenticatedTestClient(userToken).get(
          `/api/v1/sessions/${sessionId}`
        );
      });
      expect(getRes.status).toBe(200);
      expect(getRes.body.status).toBe('open');
    });
  });

  // ── single_session_per_actor ───────────────────────────────────────────

  describe('single_session_per_actor', () => {
    let singleSessionAgentId: string;
    let singleSessionActorId: string;

    beforeAll(async () => {
      const agentRes = await authenticatedTestClient(userToken)
        .post('/api/v1/agents')
        .send({
          project_id: projectId,
          ai_provider_id: aiProviderId,
          name: 'Single Session Agent',
          single_session_per_actor: true,
        });
      singleSessionAgentId = agentRes.body.id;

      const actorRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/actors')
        .send({ project_id: projectId, name: 'Single Session Actor' });
      singleSessionActorId = actorRes.body.id;
    });

    test('agent has single_session_per_actor true', async () => {
      const res = await authenticatedTestClient(adminToken).get(
        `/api/v1/agents/${singleSessionAgentId}`
      );
      expect(res.status).toBe(200);
      expect(res.body.single_session_per_actor).toBe(true);
    });

    test('first session with actor_id succeeds', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({
          agent_id: singleSessionAgentId,
          actor_id: singleSessionActorId,
        });
      expect(res.status).toBe(201);
      expect(res.body.id).toMatch(/^sess_/);
    });

    test('second session with same actor_id returns 409 with session_id in meta', async () => {
      // ensure first session exists
      const first = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({
          agent_id: singleSessionAgentId,
          actor_id: singleSessionActorId,
        });
      // might be 409 if previous test created it, or 201
      const existingId =
        first.status === 201
          ? first.body.id
          : first.body.error?.meta?.session_id;

      const second = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({
          agent_id: singleSessionAgentId,
          actor_id: singleSessionActorId,
        });
      expect(second.status).toBe(409);
      expect(second.body.error.code).toBe('SINGLE_SESSION_CONFLICT');
      expect(second.body.error.meta.session_id).toMatch(/^sess_/);
      if (existingId) {
        expect(second.body.error.meta.session_id).toBe(existingId);
      }
    });

    test('expired session does not block new session creation', async () => {
      const actorRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/actors')
        .send({ project_id: projectId, name: 'Expired Session Actor' });
      const expiredActorId = actorRes.body.id;

      // Create a session with very short TTL
      const sess1 = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({
          agent_id: singleSessionAgentId,
          actor_id: expiredActorId,
          inactivity_ttl_seconds: 1,
        });
      expect(sess1.status).toBe(201);
      const expiredSessId = sess1.body.id;

      // Advance the clock past the TTL and trigger lazy expiry via GET.
      const getRes = await withAdvancedClock(1500, () => {
        return authenticatedTestClient(userToken).get(
          `/api/v1/sessions/${expiredSessId}`
        );
      });
      expect(getRes.body.status).toBe('expired');

      // New session for same actor should now succeed (expired != open)
      const sess2 = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: singleSessionAgentId, actor_id: expiredActorId });
      expect(sess2.status).toBe(201);
    });

    test('expired session is lazily expired during createSession without prior GET', async () => {
      const actorRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/actors')
        .send({ project_id: projectId, name: 'Lazy Expire Actor' });
      const lazyActorId = actorRes.body.id;

      // Create a session with very short TTL
      const sess1 = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({
          agent_id: singleSessionAgentId,
          actor_id: lazyActorId,
          inactivity_ttl_seconds: 1,
        });
      expect(sess1.status).toBe(201);

      // Advance the clock past the TTL instead of sleeping — do NOT call GET
      // to trigger lazy expiry. createSession itself must expire the stale
      // open session and succeed.
      const sess2 = await withAdvancedClock(1500, () => {
        return authenticatedTestClient(userToken)
          .post('/api/v1/sessions')
          .send({ agent_id: singleSessionAgentId, actor_id: lazyActorId });
      });
      expect(sess2.status).toBe(201);
      expect(sess2.body.id).not.toBe(sess1.body.id);
    });

    test('no enforcement when actor_id is absent', async () => {
      const res1 = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: singleSessionAgentId });
      expect(res1.status).toBe(201);

      const res2 = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: singleSessionAgentId });
      expect(res2.status).toBe(201);
    });

    test('no enforcement when single_session_per_actor is false', async () => {
      const agentRes = await authenticatedTestClient(userToken)
        .post('/api/v1/agents')
        .send({
          project_id: projectId,
          ai_provider_id: aiProviderId,
          name: 'No Single Session Agent',
          single_session_per_actor: false,
        });
      const normalAgentId = agentRes.body.id;

      const actorRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/actors')
        .send({ project_id: projectId, name: 'Normal Actor' });
      const normalActorId = actorRes.body.id;

      const res1 = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: normalAgentId, actor_id: normalActorId });
      expect(res1.status).toBe(201);

      const res2 = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: normalAgentId, actor_id: normalActorId });
      expect(res2.status).toBe(201);
    });

    test('after closing existing session, new session can be created', async () => {
      const actorRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/actors')
        .send({ project_id: projectId, name: 'Reopen Actor' });
      const actorId = actorRes.body.id;

      const sess1 = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: singleSessionAgentId, actor_id: actorId });
      expect(sess1.status).toBe(201);
      const sessId = sess1.body.id;

      await authenticatedTestClient(userToken)
        .patch(`/api/v1/sessions/${sessId}`)
        .send({ status: 'closed' });

      const sess2 = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: singleSessionAgentId, actor_id: actorId });
      expect(sess2.status).toBe(201);
    });

    test('concurrent createSession calls return 409 for the second request', async () => {
      const actorRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/actors')
        .send({ project_id: projectId, name: 'Concurrent Actor' });
      const concurrentActorId = actorRes.body.id;

      const [res1, res2] = await Promise.all([
        authenticatedTestClient(userToken).post('/api/v1/sessions').send({
          agent_id: singleSessionAgentId,
          actor_id: concurrentActorId,
        }),
        authenticatedTestClient(userToken).post('/api/v1/sessions').send({
          agent_id: singleSessionAgentId,
          actor_id: concurrentActorId,
        }),
      ]);

      const statuses = [res1.status, res2.status].sort();
      expect(statuses).toEqual([201, 409]);

      const conflict = res1.status === 409 ? res1 : res2;
      expect(conflict.body.error.code).toBe('SINGLE_SESSION_CONFLICT');
      expect(conflict.body.error.meta.session_id).toMatch(/^sess_/);
    });
  });

  // ── Message Delay ──────────────────────────────────────────────────────

  describe('message delay', () => {
    test('can create a session with message_delay_seconds', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, message_delay_seconds: 5 });
      expect(res.status).toBe(201);
      expect(res.body.message_delay_seconds).toBe(5);
    });

    test('message_delay_seconds defaults to null', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId });
      expect(res.status).toBe(201);
      expect(res.body.message_delay_seconds).toBeNull();
    });

    test('PATCH can set and clear message_delay_seconds', async () => {
      const createRes = await authenticatedTestClient(userToken)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId });
      expect(createRes.status).toBe(201);
      const sessionId = createRes.body.id;

      const setRes = await authenticatedTestClient(userToken)
        .patch(`/api/v1/sessions/${sessionId}`)
        .send({ message_delay_seconds: 10 });
      expect(setRes.status).toBe(200);
      expect(setRes.body.message_delay_seconds).toBe(10);

      const clearRes = await authenticatedTestClient(userToken)
        .patch(`/api/v1/sessions/${sessionId}`)
        .send({ message_delay_seconds: null });
      expect(clearRes.status).toBe(200);
      expect(clearRes.body.message_delay_seconds).toBeNull();
    });

    describe('POST /messages with message_delay_seconds and auto_generate', () => {
      let delaySessionId: string;

      // `generatingAt` clears in a `finally` after the generation resolves, so
      // awaiting only the mock invocation leaves it in flight. Polling both
      // asserts the session is not stuck and stops that clear leaking into the
      // next test, which would see a stale value and skip its own generation.
      const waitForGeneratingAtCleared = async () => {
        await pollGet({
          token: userToken,
          path: `/api/v1/sessions/${delaySessionId}`,
          select: (body) => {
            return body.generating_at;
          },
          predicate: (generatingAt) => {
            return !generatingAt;
          },
        });
      };

      beforeAll(async () => {
        const res = await authenticatedTestClient(userToken)
          .post('/api/v1/sessions')
          .send({
            agent_id: agentId,
            auto_generate: true,
            message_delay_seconds: 1,
          });
        expect(res.status).toBe(201);
        delaySessionId = res.body.id;
      });

      afterEach(() => {
        jest.clearAllMocks();
      });

      test('returns user message immediately instead of triggering generation synchronously', async () => {
        const res = await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${delaySessionId}/messages`)
          .send({ message: 'hello with delay' });
        expect(res.status).toBe(201);
        expect(res.body.role).toBe('user');
        expect(res.body.content).toBe('hello with delay');
        expect(res.body).not.toHaveProperty('generation_id');
      });

      test('after delay elapses, generation is triggered', async () => {
        let signalGenerationStarted!: () => void;
        const generationStarted = new Promise<void>((r) => {
          signalGenerationStarted = r;
        });

        mockCreateGeneration.mockImplementationOnce(() => {
          return new Promise((resolve) => {
            signalGenerationStarted();
            resolve({
              id: 'gen_delay_01',
              traceId: 'trc_delay_01',
              status: 'completed',
              output: {
                model: 'test-model',
                content: 'Delayed reply',
                finishReason: 'stop',
              },
            });
          });
        });

        await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${delaySessionId}/messages`)
          .send({ message: 'trigger delayed gen' });

        await generationStarted;
        expect(mockCreateGeneration).toHaveBeenCalledTimes(1);

        // Let the in-flight `generatingAt` clear before the next test reuses
        // this session — otherwise it can see a stale value and silently skip
        // scheduling its own generation.
        await waitForGeneratingAtCleared();
      });

      test('second message within delay window resets the timer (debounce)', async () => {
        let callCount = 0;
        let signalGenerationStarted!: () => void;
        const generationStarted = new Promise<void>((r) => {
          signalGenerationStarted = r;
        });

        mockCreateGeneration.mockImplementation(() => {
          callCount++;
          signalGenerationStarted();
          return Promise.resolve({
            id: `gen_debounce_0${callCount}`,
            traceId: `trc_debounce_0${callCount}`,
            status: 'completed',
            output: {
              model: 'test-model',
              content: 'Debounced reply',
              finishReason: 'stop',
            },
          });
        });

        // Send two messages in quick succession (well within the 1-second delay)
        await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${delaySessionId}/messages`)
          .send({ message: 'first message' });

        await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${delaySessionId}/messages`)
          .send({ message: 'second message within delay' });

        // Wait for the delay to elapse and exactly one generation to fire
        await generationStarted;
        await waitForGeneratingAtCleared();

        expect(mockCreateGeneration).toHaveBeenCalledTimes(1);
      });

      test('a delayed generation failure is swallowed instead of crashing', async () => {
        let signalGenerationStarted!: () => void;
        const generationStarted = new Promise<void>((r) => {
          signalGenerationStarted = r;
        });

        mockCreateGeneration.mockImplementationOnce(() => {
          signalGenerationStarted();
          return Promise.reject(new Error('boom during delayed generation'));
        });

        const res = await authenticatedTestClient(userToken)
          .post(`/api/v1/sessions/${delaySessionId}/messages`)
          .send({ message: 'this delayed generation will fail' });
        expect(res.status).toBe(201);

        await generationStarted;
        // `generatingAt` clears in the same `finally` that the rejected
        // promise's `.catch(() => {})` runs alongside — waiting for it is a
        // deterministic signal that the failure has been fully swallowed.
        await waitForGeneratingAtCleared();

        // The session must still be usable afterwards (not left stuck).
        const statusRes = await authenticatedTestClient(userToken).get(
          `/api/v1/sessions/${delaySessionId}`
        );
        expect(statusRes.status).toBe(200);
        expect(statusRes.body.generating_at).toBeNull();
      });
    });
  });
});
