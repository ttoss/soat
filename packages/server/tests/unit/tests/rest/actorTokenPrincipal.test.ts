import crypto from 'node:crypto';

import { db } from 'src/db';
import { actorIssuerUrl } from 'src/lib/actorIssuer';
import { ISSUER } from 'src/lib/serverIssuer';
import { signDeploymentToken } from 'src/lib/signedTokens';
import {
  parseWorkAuthority,
  serializeWorkAuthority,
} from 'src/lib/workAuthority';
import { authUserOfWork } from 'src/middleware/auth';
import { resolveActorToken } from 'src/middleware/authActor';

import { setupProjectWithUsers, testGrant } from '../../fixtures/bootstrap';
import { createPlaybookCase } from '../../fixtures/playbookCase';
import { authenticatedTestClient, loginAs } from '../../testClient';

/**
 * An actor access token authenticates a request as its actor: granted the
 * `policy_ids` its minter named, `${iam:ActorId}` bound to the actor, capped
 * by the project's `actor_policy_ids`, pinned to its project, and reaching
 * only the actor's own sessions, conversations, memories and playbook cases.
 */

const DEFINITION = {
  nodes: [
    {
      id: 'revenue',
      title: 'Annual revenue',
      kind: 'collect',
      final: true,
      inputs: [
        {
          name: 'annual_revenue',
          schema: { type: 'number', minimum: 0 },
          required: true,
          source: 'manual',
        },
      ],
    },
  ],
};

/** The `aud` this server accepts on an actor access token. */
const AUDIENCE = 'https://api.example.com';

const ACTOR_ACTIONS = [
  'agents:CreateSession',
  'agents:GetSession',
  'agents:ListSessions',
  'conversations:CreateConversation',
  'conversations:GetConversation',
  'conversations:ListConversations',
  'embeddings:CreateEmbeddings',
  'knowledge:SearchKnowledge',
  'memories:GetMemory',
  'memories:ListMemories',
  'playbooks:CreatePlaybookCase',
  'playbooks:GetPlaybookCase',
  'playbooks:ListPlaybookCases',
];

describe('Actor token principal', () => {
  let setup: {
    adminToken: string;
    projectId: string;
    otherProjectId?: string;
  };
  const savedKey = process.env.TOOL_ASSERTION_PRIVATE_KEY;
  const savedAudience = process.env.ACTOR_TOKEN_AUDIENCE;
  let agentId: string;
  let playbookId: string;
  let storeX: string;
  let storeY: string;
  let actorX: string;
  let actorY: string;
  let tokenX: string;
  let tokenY: string;
  let otherProjectToken: string;
  let actorPolicy: string;
  let seq = 0;

  const admin = () => {
    return authenticatedTestClient(setup.adminToken);
  };

  const as = (token: string) => {
    return authenticatedTestClient(token);
  };

  const unique = (prefix: string): string => {
    seq += 1;
    return `${prefix}-${seq}-${crypto.randomUUID()}`;
  };

  const createActor = async (projectId: string): Promise<string> => {
    const res = await admin()
      .post('/api/v1/actors')
      .send({ project_id: projectId, name: unique('actor') });
    expect(res.status).toBe(201);
    return res.body.id;
  };

  const mintActorToken = async (args: {
    actorId: string;
    policyIds?: string[];
    audience?: string;
  }): Promise<{ access_token: string; refresh_token: string }> => {
    const res = await admin()
      .post('/api/v1/actor-tokens')
      .send({
        actor_id: args.actorId,
        audience: args.audience ?? AUDIENCE,
        policy_ids: args.policyIds ?? [actorPolicy],
      });
    expect(res.status).toBe(201);
    return res.body;
  };

  const mintToken = async (
    actorId: string,
    audience = AUDIENCE
  ): Promise<string> => {
    return (await mintActorToken({ actorId, audience })).access_token;
  };

  const createPolicy = async (
    statement: Record<string, unknown>[]
  ): Promise<string> => {
    const res = await admin()
      .post('/api/v1/policies')
      .send({ document: { statement } });
    expect(res.status).toBe(201);
    return res.body.id;
  };

  const createStore = async (owner: string): Promise<string> => {
    const res = await admin()
      .post('/api/v1/memory-stores')
      .send({
        project_id: setup.projectId,
        name: unique('store'),
        tags: { owner },
      });
    expect(res.status).toBe(201);
    return res.body.id;
  };

  const adminSession = async (actorId?: string): Promise<string> => {
    const res = await admin()
      .post('/api/v1/sessions')
      .send({ agent_id: agentId, ...(actorId ? { actor_id: actorId } : {}) });
    expect(res.status).toBe(201);
    return res.body.id;
  };

  const adminConversation = async (actorId?: string): Promise<string> => {
    const res = await admin()
      .post('/api/v1/conversations')
      .send({
        project_id: setup.projectId,
        ...(actorId ? { actor_id: actorId } : {}),
      });
    expect(res.status).toBe(201);
    return res.body.id;
  };

  /** In a store of its own: the stub embedder makes any two memories duplicates. */
  const adminMemory = async (args: {
    actorId?: string;
    storeId?: string;
  }): Promise<string> => {
    const { actorId } = args;
    const res = await admin()
      .post('/api/v1/memories')
      .send({
        memory_store_id: args.storeId ?? (await createStore(actorX)),
        content: unique('fact'),
        ...(actorId ? { actor_id: actorId } : {}),
      });
    expect(res.status).toBe(201);
    return res.body.id;
  };

  const adminCase = async (actorId?: string): Promise<string> => {
    const res = await createPlaybookCase({
      client: admin(),
      playbookId,
      body: {
        subject: unique('case'),
        ...(actorId ? { actor_id: actorId } : {}),
      },
    });
    expect(res.status).toBe(201);
    return res.body.id;
  };

  beforeAll(async () => {
    process.env.ACTOR_TOKEN_AUDIENCE = AUDIENCE;
    process.env.TOOL_ASSERTION_PRIVATE_KEY = crypto
      .generateKeyPairSync('ed25519')
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString();
    setup = await setupProjectWithUsers({
      prefix: 'actorprincipal',
      policyActions: [],
      createOtherProject: true,
    });

    const provider = await admin()
      .post('/api/v1/ai-providers')
      .send({
        project_id: setup.projectId,
        name: unique('provider'),
        provider: 'ollama',
        default_model: 'llama3.2',
      });
    expect(provider.status).toBe(201);
    const agent = await admin()
      .post('/api/v1/agents')
      .send({
        project_id: setup.projectId,
        ai_provider_id: provider.body.id,
        name: unique('agent'),
      });
    expect(agent.status).toBe(201);
    agentId = agent.body.id;

    const playbook = await admin()
      .post('/api/v1/playbooks')
      .send({
        project_id: setup.projectId,
        name: unique('playbook'),
        definition: DEFINITION,
        policy_ids: await testGrant({ token: setup.adminToken }),
      });
    expect(playbook.status).toBe(201);
    playbookId = playbook.body.id;

    actorX = await createActor(setup.projectId);
    actorY = await createActor(setup.projectId);
    storeX = await createStore(actorX);
    storeY = await createStore(actorY);

    actorPolicy = await createPolicy([
      { effect: 'Allow', action: ACTOR_ACTIONS },
      {
        effect: 'Allow',
        action: ['memories:CreateMemory'],
        condition: {
          StringEquals: { 'iam:ResourceTag/owner': '${iam:ActorId}' },
        },
      },
    ]);

    tokenX = await mintToken(actorX);
    tokenY = await mintToken(actorY);
    otherProjectToken = await mintToken(
      await createActor(setup.otherProjectId!)
    );
  });

  afterAll(() => {
    if (savedKey === undefined) delete process.env.TOOL_ASSERTION_PRIVATE_KEY;
    else process.env.TOOL_ASSERTION_PRIVATE_KEY = savedKey;
    if (savedAudience === undefined) delete process.env.ACTOR_TOKEN_AUDIENCE;
    else process.env.ACTOR_TOKEN_AUDIENCE = savedAudience;
  });

  describe('PATCH /api/v1/projects/:project_id actor_policy_ids', () => {
    const patch = (token: string, policyIds: unknown) => {
      return as(token)
        .patch(`/api/v1/projects/${setup.otherProjectId}`)
        .send({ actor_policy_ids: policyIds });
    };

    test('sets, reads back and clears the cap', async () => {
      const policyId = await createPolicy([
        { effect: 'Allow', action: ['agents:GetSession'] },
      ]);

      const set = await patch(setup.adminToken, [policyId]);
      expect(set.status).toBe(200);
      expect(set.body.actor_policy_ids).toEqual([policyId]);
      const read = await admin().get(
        `/api/v1/projects/${setup.otherProjectId}`
      );
      expect(read.body.actor_policy_ids).toEqual([policyId]);

      const cleared = await patch(setup.adminToken, null);
      expect(cleared.status).toBe(200);
      expect(cleared.body.actor_policy_ids).toBeNull();
    });

    test('an unknown policy id is 400 POLICY_NOT_FOUND', async () => {
      const res = await patch(setup.adminToken, ['pol_doesnotexist']);

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('POLICY_NOT_FOUND');
    });

    test('a capping policy cannot be deleted', async () => {
      const policyId = await createPolicy([
        { effect: 'Allow', action: ['agents:GetSession'] },
      ]);
      expect((await patch(setup.adminToken, [policyId])).status).toBe(200);

      const res = await admin().delete(`/api/v1/policies/${policyId}`);

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('POLICY_HAS_DEPENDENTS');
      expect(res.body.error.meta.project_sample).toEqual([
        setup.otherProjectId,
      ]);
      expect((await patch(setup.adminToken, null)).status).toBe(200);
    });

    test('a writer not holding a grant it names is 403 POLICY_GRANT_NOT_HELD', async () => {
      const username = unique('grantwriter');
      const user = await admin()
        .post('/api/v1/users')
        .send({ username, password: 'grantwriterpass' });
      expect(user.status).toBe(201);
      const writerPolicy = await createPolicy([
        {
          effect: 'Allow',
          action: ['projects:UpdateProject'],
          resource: ['*'],
        },
      ]);
      await admin()
        .put(`/api/v1/users/${user.body.id}/policies`)
        .send({ policy_ids: [writerPolicy] });
      const granted = await createPolicy([
        { effect: 'Allow', action: ['files:GetFile'], resource: ['*'] },
      ]);

      const res = await patch(await loginAs(username, 'grantwriterpass'), [
        granted,
      ]);

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('POLICY_GRANT_NOT_HELD');
    });
  });

  describe("the token's policy_ids", () => {
    test('a token reaches what its policies allow and nothing else', async () => {
      const token = await mintToken(actorX);

      const listed = await as(token).get('/api/v1/sessions');
      const refused = await as(token).get('/api/v1/agents');

      expect(listed.status).toBe(200);
      expect(refused.status).toBe(403);
    });

    test('a token of the same actor minted with other policies does not reach what only the first allows', async () => {
      const other = await createPolicy([
        { effect: 'Allow', action: ['agents:GetSession'] },
      ]);
      const { access_token: token } = await mintActorToken({
        actorId: actorX,
        policyIds: [other],
      });

      const res = await as(token).get('/api/v1/sessions');

      expect(res.status).toBe(403);
    });

    test('a refresh keeps the policies', async () => {
      const other = await createPolicy([
        { effect: 'Allow', action: ['agents:GetSession'] },
      ]);
      const minted = await mintActorToken({
        actorId: actorX,
        policyIds: [other],
      });

      const refreshed = await admin()
        .post('/api/v1/actor-tokens/refresh')
        .send({ refresh_token: minted.refresh_token });

      expect(refreshed.status).toBe(200);
      expect(refreshed.body.policy_ids).toEqual([other]);
      const res = await as(refreshed.body.access_token).get('/api/v1/sessions');
      expect(res.status).toBe(403);
    });

    test("an edit to a token's policy takes effect at the next request", async () => {
      const policyId = await createPolicy([
        { effect: 'Allow', action: ['agents:ListSessions'] },
      ]);
      const { access_token: token } = await mintActorToken({
        actorId: actorX,
        policyIds: [policyId],
      });
      expect((await as(token).get('/api/v1/sessions')).status).toBe(200);

      const edited = await admin()
        .put(`/api/v1/policies/${policyId}`)
        .send({
          document: {
            statement: [{ effect: 'Allow', action: ['agents:GetSession'] }],
          },
        });
      expect(edited.status).toBe(200);

      expect((await as(token).get('/api/v1/sessions')).status).toBe(403);
    });
  });

  describe("the project's actor_policy_ids cap", () => {
    const capOther = async (policyIds: string[] | null) => {
      const res = await admin()
        .patch(`/api/v1/projects/${setup.otherProjectId}`)
        .send({ actor_policy_ids: policyIds });
      expect(res.status).toBe(200);
    };

    afterEach(async () => {
      await capOther(null);
    });

    test('absent, it narrows nothing', async () => {
      const res = await as(otherProjectToken).get('/api/v1/sessions');

      expect(res.status).toBe(200);
    });

    test('empty, it narrows nothing', async () => {
      await capOther([]);

      const res = await as(otherProjectToken).get('/api/v1/sessions');

      expect(res.status).toBe(200);
    });

    test('set, it narrows every token of the project', async () => {
      const cap = await createPolicy([
        { effect: 'Allow', action: ['agents:GetSession'] },
      ]);
      await capOther([cap]);

      const res = await as(otherProjectToken).get('/api/v1/sessions');

      expect(res.status).toBe(403);
    });

    test('set, it grants nothing the token does not hold', async () => {
      const cap = await createPolicy([{ effect: 'Allow', action: ['*'] }]);
      await capOther([cap]);

      const listed = await as(otherProjectToken).get('/api/v1/sessions');
      const refused = await as(otherProjectToken).get('/api/v1/agents');

      expect(listed.status).toBe(200);
      expect(refused.status).toBe(403);
    });

    test('work an actor token starts stores the token grant under the cap', async () => {
      const credential = await resolveActorToken({ token: otherProjectToken });
      const { terms } = credential!.authUser;
      const stored = parseWorkAuthority(
        serializeWorkAuthority({
          project: terms.pinned,
          grant: terms.grant,
          caps: terms.caps,
          principal: terms.principal,
          trigger: null,
          work: null,
          actsFor: null,
          toolContext: null,
          actor: null,
          originSession: null,
        })
      );
      expect(stored?.caps).toEqual(terms.caps);
      const listsSessions = async () => {
        const authUser = await authUserOfWork({ db, authority: stored! });
        return authUser!.isAllowed({
          projectPublicId: setup.otherProjectId!,
          action: 'agents:ListSessions',
        });
      };
      expect(await listsSessions()).toBe(true);

      await capOther([
        await createPolicy([
          { effect: 'Allow', action: ['agents:GetSession'] },
        ]),
      ]);

      expect(await listsSessions()).toBe(false);
    });

    test('${iam:ActorId} in the cap binds to the token actor', async () => {
      const otherActor = await createActor(setup.otherProjectId!);
      const store = await admin()
        .post('/api/v1/memory-stores')
        .send({
          project_id: setup.otherProjectId,
          name: unique('store'),
          tags: { owner: otherActor },
        });
      expect(store.status).toBe(201);
      const cap = await createPolicy([
        {
          effect: 'Allow',
          action: ['memories:CreateMemory'],
          condition: {
            StringEquals: { 'iam:ResourceTag/owner': '${iam:ActorId}' },
          },
        },
      ]);
      await capOther([cap]);

      const res = await as(await mintToken(otherActor))
        .post('/api/v1/memories')
        .send({
          memory_store_id: store.body.id,
          content: unique('capped'),
          actor_id: otherActor,
        });

      expect(res.status).toBe(201);
    });
  });

  describe('deleting a policy a token carries', () => {
    test('revokes the token: its refresh and its access tokens are 401', async () => {
      const policyId = await createPolicy([
        { effect: 'Allow', action: ['agents:ListSessions'] },
      ]);
      const minted = await mintActorToken({
        actorId: actorX,
        policyIds: [policyId],
      });
      expect(
        (await as(minted.access_token).get('/api/v1/sessions')).status
      ).toBe(200);

      const deleted = await admin().delete(`/api/v1/policies/${policyId}`);

      expect(deleted.status).toBe(204);
      const refreshed = await admin()
        .post('/api/v1/actor-tokens/refresh')
        .send({ refresh_token: minted.refresh_token });
      expect(refreshed.status).toBe(401);
      expect(refreshed.body.error.code).toBe('ACTOR_TOKEN_INVALID');
      expect(
        (await as(minted.access_token).get('/api/v1/sessions')).status
      ).toBe(401);
    });

    test('leaves a token carrying other policies', async () => {
      const policyId = await createPolicy([
        { effect: 'Allow', action: ['agents:ListSessions'] },
      ]);
      await mintActorToken({ actorId: actorX, policyIds: [policyId] });

      expect(
        (await admin().delete(`/api/v1/policies/${policyId}`)).status
      ).toBe(204);

      expect((await as(tokenX).get('/api/v1/sessions')).status).toBe(200);
    });
  });

  describe('authentication', () => {
    test('an access token of a revoked actor token is 401', async () => {
      const minted = await admin()
        .post('/api/v1/actor-tokens')
        .send({
          actor_id: actorX,
          audience: AUDIENCE,
          policy_ids: [actorPolicy],
        });
      expect(minted.status).toBe(201);
      const revoked = await admin().delete(
        `/api/v1/actor-tokens/${minted.body.id}`
      );
      expect(revoked.status).toBe(204);

      const res = await as(minted.body.access_token).get('/api/v1/sessions');

      expect(res.status).toBe(401);
    });

    test('a tampered token is 401', async () => {
      const [header, payload, signature] = tokenX.split('.');
      const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
      const forged = Buffer.from(
        JSON.stringify({ ...claims, sub: actorY })
      ).toString('base64url');

      const res = await as(`${header}.${forged}.${signature}`).get(
        '/api/v1/sessions'
      );

      expect(res.status).toBe(401);
    });

    test("a token naming an actor under another project's issuer is 401", async () => {
      const [header, payload, signature] = otherProjectToken.split('.');
      const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
      const moved = Buffer.from(
        JSON.stringify({ ...claims, sub: actorX })
      ).toString('base64url');

      const res = await as(`${header}.${moved}.${signature}`).get(
        '/api/v1/sessions'
      );

      expect(res.status).toBe(401);
    });

    test("a token minted for a tool's origin is 401", async () => {
      const token = await mintToken(actorX, 'https://tool.example.com');

      const res = await as(token).get('/api/v1/sessions');

      expect(res.status).toBe(401);
    });

    test('a token naming no aud is 401', async () => {
      const token = signDeploymentToken({
        typ: 'actor',
        claims: {
          iss: actorIssuerUrl({ projectPublicId: setup.projectId }),
          sub: actorX,
          jti: crypto.randomUUID(),
        },
        expiresInSeconds: 600,
      });
      if (!token) throw new Error('the suite configures a signing key');

      const res = await as(token).get('/api/v1/sessions');

      expect(res.status).toBe(401);
    });

    test('ACTOR_TOKEN_AUDIENCE unset, the accepted aud is the base URL', async () => {
      delete process.env.ACTOR_TOKEN_AUDIENCE;
      try {
        const own = await as(await mintToken(actorX, ISSUER)).get(
          '/api/v1/sessions'
        );
        const other = await as(await mintToken(actorX)).get('/api/v1/sessions');

        expect(own.status).toBe(200);
        expect(other.status).toBe(401);
      } finally {
        process.env.ACTOR_TOKEN_AUDIENCE = AUDIENCE;
      }
    });

    test('a token of a deleted actor is 401', async () => {
      const actorId = await createActor(setup.projectId);
      const token = await mintToken(actorId);
      const deleted = await admin().delete(`/api/v1/actors/${actorId}`);
      expect(deleted.status).toBe(204);

      const res = await as(token).get('/api/v1/sessions');

      expect(res.status).toBe(401);
    });

    test.each([
      ['no JWT', 'not-a-token'],
      ['a payload that is no JSON', 'e30.bm90LWpzb24.c2ln'],
      ['a payload naming no subject', 'e30.e30.c2ln'],
    ])('a token with %s is 401', async (_label, token) => {
      const res = await as(token).get('/api/v1/sessions');

      expect(res.status).toBe(401);
    });

    test('the request acts as the actor', async () => {
      const created = await as(tokenX)
        .post('/api/v1/memories')
        .send({
          memory_store_id: await createStore(actorX),
          content: unique('credited'),
          actor_id: actorX,
        });
      expect(created.status).toBe(201);

      const assertions = await admin().get(
        `/api/v1/memories/${created.body.id}/assertions`
      );

      expect(assertions.status).toBe(200);
      expect(assertions.body.data[0]).toMatchObject({
        principal_type: 'actor',
        principal_id: actorX,
      });
    });
  });

  describe('sessions', () => {
    test('the actor opens and reads its own session', async () => {
      const created = await as(tokenX)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, actor_id: actorX });
      expect(created.status).toBe(201);
      expect(created.body.actor_id).toBe(actorX);

      const read = await as(tokenX).get(`/api/v1/sessions/${created.body.id}`);

      expect(read.status).toBe(200);
      expect(read.body.id).toBe(created.body.id);
    });

    test("another actor's session is 404", async () => {
      const theirs = await adminSession(actorY);

      const res = await as(tokenX).get(`/api/v1/sessions/${theirs}`);

      expect(res.status).toBe(404);
    });

    test('a session of no actor is 404', async () => {
      const nobodys = await adminSession();

      const res = await as(tokenX).get(`/api/v1/sessions/${nobodys}`);

      expect(res.status).toBe(404);
    });

    test("the actor reads its own session's conversation messages", async () => {
      const created = await admin()
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, actor_id: actorX });
      expect(created.status).toBe(201);
      const posted = await admin()
        .post(`/api/v1/sessions/${created.body.id}/messages`)
        .send({ message: 'hello' });
      expect(posted.status).toBe(201);

      const res = await as(tokenX).get(
        `/api/v1/conversations/${created.body.conversation_id}/messages`
      );

      expect(res.status).toBe(200);
      expect(
        res.body.data.map((message: { content: string }) => {
          return message.content;
        })
      ).toEqual(['hello']);
    });

    test("another actor's session's conversation is 404", async () => {
      const theirs = await admin()
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, actor_id: actorY });
      expect(theirs.status).toBe(201);

      const res = await as(tokenX).get(
        `/api/v1/conversations/${theirs.body.conversation_id}/messages`
      );

      expect(res.status).toBe(404);
    });

    test("another actor's session takes no message", async () => {
      const theirs = await adminSession(actorY);

      const res = await as(tokenX)
        .post(`/api/v1/sessions/${theirs}/messages`)
        .send({ message: 'hello' });

      expect(res.status).toBe(404);
    });

    test("lists only the actor's sessions", async () => {
      const mine = await adminSession(actorX);
      const theirs = await adminSession(actorY);

      const res = await as(tokenX)
        .get('/api/v1/sessions')
        .query({ limit: 100 });

      expect(res.status).toBe(200);
      const ids = res.body.data.map((row: { id: string }) => {
        return row.id;
      });
      expect(ids).toContain(mine);
      expect(ids).not.toContain(theirs);
    });

    test('naming another actor is 400 ACTOR_MISMATCH', async () => {
      const res = await as(tokenX)
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, actor_id: actorY });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('ACTOR_MISMATCH');
      expect(res.body.error.meta).toEqual({ actor_id: actorX });
    });

    test('a listing naming another actor is 400 ACTOR_MISMATCH', async () => {
      const res = await as(tokenX)
        .get('/api/v1/sessions')
        .query({ actor_id: actorY });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('ACTOR_MISMATCH');
    });
  });

  describe('conversations', () => {
    test('the actor creates and reads its own conversation', async () => {
      const created = await as(tokenX)
        .post('/api/v1/conversations')
        .send({ actor_id: actorX });
      expect(created.status).toBe(201);
      expect(created.body.actor_id).toBe(actorX);
      expect(created.body.project_id).toBe(setup.projectId);

      const read = await as(tokenX).get(
        `/api/v1/conversations/${created.body.id}`
      );

      expect(read.status).toBe(200);
    });

    test("another actor's conversation is 404", async () => {
      const theirs = await adminConversation(actorY);

      const res = await as(tokenX).get(`/api/v1/conversations/${theirs}`);

      expect(res.status).toBe(404);
    });

    test("another actor's conversation messages are 404", async () => {
      const theirs = await adminConversation(actorY);

      const res = await as(tokenX).get(
        `/api/v1/conversations/${theirs}/messages`
      );

      expect(res.status).toBe(404);
    });

    test('a conversation of no actor is 404', async () => {
      const nobodys = await adminConversation();

      const res = await as(tokenX).get(`/api/v1/conversations/${nobodys}`);

      expect(res.status).toBe(404);
    });

    test("lists only the actor's conversations", async () => {
      const mine = await adminConversation(actorX);
      const theirs = await adminConversation(actorY);

      const res = await as(tokenX)
        .get('/api/v1/conversations')
        .query({ limit: 100 });

      expect(res.status).toBe(200);
      const ids = res.body.data.map((row: { id: string }) => {
        return row.id;
      });
      expect(ids).toContain(mine);
      expect(ids).not.toContain(theirs);
    });

    test('naming another actor is 400 ACTOR_MISMATCH', async () => {
      const res = await as(tokenX)
        .post('/api/v1/conversations')
        .send({ actor_id: actorY });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('ACTOR_MISMATCH');
    });
  });

  describe('memories', () => {
    test('the actor writes to a store ${iam:ActorId} binds to it', async () => {
      const created = await as(tokenX)
        .post('/api/v1/memories')
        .send({
          memory_store_id: storeX,
          content: unique('mine'),
          actor_id: actorX,
        });
      expect(created.status).toBe(201);
      expect(created.body.actor_id).toBe(actorX);

      const read = await as(tokenX).get(`/api/v1/memories/${created.body.id}`);

      expect(read.status).toBe(200);
    });

    test('a store ${iam:ActorId} binds to another actor is refused', async () => {
      const res = await as(tokenX)
        .post('/api/v1/memories')
        .send({
          memory_store_id: storeY,
          content: unique('theirs'),
          actor_id: actorX,
        });

      expect(res.status).toBe(403);
    });

    test("the bound store is the other actor's own", async () => {
      const res = await as(tokenY)
        .post('/api/v1/memories')
        .send({
          memory_store_id: storeY,
          content: unique('own'),
          actor_id: actorY,
        });

      expect(res.status).toBe(201);
    });

    test("another actor's memory is 404", async () => {
      const theirs = await adminMemory({ actorId: actorY });

      const res = await as(tokenX).get(`/api/v1/memories/${theirs}`);

      expect(res.status).toBe(404);
    });

    test('a memory of no actor is 404', async () => {
      const nobodys = await adminMemory({});

      const res = await as(tokenX).get(`/api/v1/memories/${nobodys}`);

      expect(res.status).toBe(404);
    });

    test("lists only the actor's memories", async () => {
      const storeId = await createStore(actorX);
      const mine = await adminMemory({ actorId: actorX, storeId });
      const theirs = await adminMemory({ actorId: actorY, storeId });

      const res = await as(tokenX)
        .get('/api/v1/memories')
        .query({ memory_store_id: storeId, limit: 100 });

      expect(res.status).toBe(200);
      const ids = res.body.data.map((row: { id: string }) => {
        return row.id;
      });
      expect(ids).toContain(mine);
      expect(ids).not.toContain(theirs);
    });

    test("a knowledge search reads only the actor's memories", async () => {
      const storeId = await createStore(actorX);
      const mine = await adminMemory({ actorId: actorX, storeId });
      const theirs = await adminMemory({ actorId: actorY, storeId });

      const res = await as(tokenX)
        .post('/api/v1/knowledge/search')
        .send({ query: 'fact', memory_store_ids: [storeId] });

      expect(res.status).toBe(200);
      const ids = res.body.results.map((row: { memory_id: string }) => {
        return row.memory_id;
      });
      expect(ids).toContain(mine);
      expect(ids).not.toContain(theirs);
    });

    test('a listing naming another actor is 400 ACTOR_MISMATCH', async () => {
      const res = await as(tokenX)
        .get('/api/v1/memories')
        .query({ memory_store_id: storeX, actor_id: actorY });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('ACTOR_MISMATCH');
    });

    test('naming another actor is 400 ACTOR_MISMATCH', async () => {
      const res = await as(tokenX)
        .post('/api/v1/memories')
        .send({
          memory_store_id: storeX,
          content: unique('refused'),
          actor_id: actorY,
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('ACTOR_MISMATCH');
    });
  });

  describe('playbook cases', () => {
    test('the actor creates and reads its own case', async () => {
      const created = await createPlaybookCase({
        client: as(tokenX),
        playbookId,
        body: { subject: unique('mine'), actor_id: actorX },
      });
      expect(created.status).toBe(201);
      expect(created.body.actor_id).toBe(actorX);

      const read = await as(tokenX).get(
        `/api/v1/playbook-cases/${created.body.id}`
      );

      expect(read.status).toBe(200);
    });

    test("another actor's case is 404", async () => {
      const theirs = await adminCase(actorY);

      const res = await as(tokenX).get(`/api/v1/playbook-cases/${theirs}`);

      expect(res.status).toBe(404);
    });

    test('naming another actor is 400 ACTOR_MISMATCH', async () => {
      const res = await createPlaybookCase({
        client: as(tokenX),
        playbookId,
        body: { subject: unique('refused'), actor_id: actorY },
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('ACTOR_MISMATCH');
    });
  });
});
