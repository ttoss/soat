import crypto from 'node:crypto';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { authenticatedTestClient, testClient } from '../../testClient';

/**
 * An actor session: an access token from the project's actor issuer and a
 * refresh token that works once.
 */

const AUDIENCE = 'https://api.example.com';

type Jwk = JsonWebKey & { kid?: string };

const decodeSegment = (segment: string): Record<string, unknown> => {
  return JSON.parse(Buffer.from(segment, 'base64url').toString('utf-8'));
};

const verifies = (args: { token: string; keys: Jwk[] }): boolean => {
  const [header, payload, signature] = args.token.split('.');
  const jwk = args.keys.find((key) => {
    return key.kid === decodeSegment(header).kid;
  });
  if (!jwk) return false;
  return crypto.verify(
    null,
    Buffer.from(`${header}.${payload}`),
    crypto.createPublicKey({
      key: jwk as crypto.JsonWebKeyInput['key'],
      format: 'jwk',
    }),
    Buffer.from(signature, 'base64url')
  );
};

describe('Actor sessions', () => {
  let setup: Awaited<ReturnType<typeof setupProjectWithUsers>>;
  let privateKeyPem: string;
  const savedKey = process.env.TOOL_ASSERTION_PRIVATE_KEY;
  let seq = 0;

  const admin = () => {
    return authenticatedTestClient(setup.adminToken);
  };

  const createActor = async (projectId = setup.projectId): Promise<string> => {
    seq += 1;
    const res = await admin()
      .post('/api/v1/actors')
      .send({ project_id: projectId, name: `sess-actor-${seq}` });
    expect(res.status).toBe(201);
    return res.body.id;
  };

  const createSession = async (actorId: string) => {
    const res = await admin()
      .post('/api/v1/actor-sessions')
      .send({ actor_id: actorId, audience: AUDIENCE });
    expect(res.status).toBe(201);
    return res.body;
  };

  const refresh = (refreshToken: string) => {
    return admin()
      .post('/api/v1/actor-sessions/refresh')
      .send({ refresh_token: refreshToken });
  };

  beforeAll(async () => {
    privateKeyPem = crypto
      .generateKeyPairSync('ed25519')
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString();
    setup = await setupProjectWithUsers({
      prefix: 'actorsessions',
      policyActions: ['actors:ListActors'],
      createOtherProject: true,
    });
  });

  beforeEach(() => {
    process.env.TOOL_ASSERTION_PRIVATE_KEY = privateKeyPem;
  });

  afterAll(() => {
    if (savedKey === undefined) delete process.env.TOOL_ASSERTION_PRIVATE_KEY;
    else process.env.TOOL_ASSERTION_PRIVATE_KEY = savedKey;
  });

  describe('POST /api/v1/actor-sessions', () => {
    test('issues an access token that verifies against the project JWKS', async () => {
      const actorId = await createActor();

      const body = await createSession(actorId);

      expect(body).toEqual({
        id: expect.stringMatching(/^asess_/),
        project_id: setup.projectId,
        actor_id: actorId,
        audience: AUDIENCE,
        expires_at: expect.any(String),
        last_refreshed_at: null,
        created_at: expect.any(String),
        access_token: expect.any(String),
        refresh_token: expect.stringMatching(/^asrt_/),
        expires_in: 600,
      });
      const issuer = await admin()
        .get('/api/v1/actor-issuer')
        .query({ project_id: setup.projectId });
      const jwks = await testClient.get(new URL(issuer.body.jwks_uri).pathname);
      expect(verifies({ token: body.access_token, keys: jwks.body.keys })).toBe(
        true
      );
      const claims = decodeSegment(body.access_token.split('.')[1]);
      expect(claims.iss).toBe(issuer.body.issuer);
      expect(claims.sub).toBe(actorId);
      expect(claims.aud).toBe(AUDIENCE);
    });

    test('400 without an audience', async () => {
      const actorId = await createActor();

      const res = await admin()
        .post('/api/v1/actor-sessions')
        .send({ actor_id: actorId });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('400 ACTOR_NOT_FOUND for an unknown actor', async () => {
      const res = await admin()
        .post('/api/v1/actor-sessions')
        .send({ actor_id: 'actor_doesnotexist0', audience: AUDIENCE });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('ACTOR_NOT_FOUND');
    });

    test('401 without a credential', async () => {
      const actorId = await createActor();

      const res = await testClient
        .post('/api/v1/actor-sessions')
        .send({ actor_id: actorId, audience: AUDIENCE });

      expect(res.status).toBe(401);
    });

    test('403 for a user holding no actors:CreateActorSession', async () => {
      const actorId = await createActor();

      const res = await authenticatedTestClient(setup.userToken)
        .post('/api/v1/actor-sessions')
        .send({ actor_id: actorId, audience: AUDIENCE });

      expect(res.status).toBe(403);
    });

    test('503 ACTOR_ISSUER_NOT_CONFIGURED without a signing key', async () => {
      const actorId = await createActor();
      delete process.env.TOOL_ASSERTION_PRIVATE_KEY;

      const res = await admin()
        .post('/api/v1/actor-sessions')
        .send({ actor_id: actorId, audience: AUDIENCE });

      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('ACTOR_ISSUER_NOT_CONFIGURED');
    });
  });

  describe('POST /api/v1/actor-sessions/refresh', () => {
    test('rotates the pair; the presented refresh token stops working', async () => {
      const session = await createSession(await createActor());

      const first = await refresh(session.refresh_token);

      expect(first.status).toBe(200);
      expect(first.body.id).toBe(session.id);
      expect(first.body.refresh_token).not.toBe(session.refresh_token);
      expect(first.body.last_refreshed_at).toEqual(expect.any(String));
      const next = await refresh(first.body.refresh_token);
      expect(next.status).toBe(200);
    });

    test('reusing a spent refresh token is 401 and revokes the session', async () => {
      const session = await createSession(await createActor());
      const rotated = await refresh(session.refresh_token);
      expect(rotated.status).toBe(200);

      const reused = await refresh(session.refresh_token);

      expect(reused.status).toBe(401);
      expect(reused.body.error.code).toBe('ACTOR_SESSION_INVALID');
      const latest = await refresh(rotated.body.refresh_token);
      expect(latest.status).toBe(401);
      expect(latest.body.error.code).toBe('ACTOR_SESSION_INVALID');
    });

    test('an unknown refresh token is 401 ACTOR_SESSION_INVALID', async () => {
      const res = await refresh('asrt_unknown');

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('ACTOR_SESSION_INVALID');
    });

    test('401 without a credential', async () => {
      const session = await createSession(await createActor());

      const res = await testClient
        .post('/api/v1/actor-sessions/refresh')
        .send({ refresh_token: session.refresh_token });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    test('403 for a user holding no actors:RefreshActorSession, spending nothing', async () => {
      const session = await createSession(await createActor());

      const res = await authenticatedTestClient(setup.userToken)
        .post('/api/v1/actor-sessions/refresh')
        .send({ refresh_token: session.refresh_token });

      expect(res.status).toBe(403);
      expect((await refresh(session.refresh_token)).status).toBe(200);
    });
  });

  describe('GET /api/v1/actor-sessions', () => {
    test("lists an actor's active sessions, never a token", async () => {
      const actorId = await createActor();
      const session = await createSession(actorId);

      const res = await admin()
        .get('/api/v1/actor-sessions')
        .query({ project_id: setup.projectId, actor_id: actorId });

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].id).toBe(session.id);
      expect(res.body.data[0].access_token).toBeUndefined();
      expect(res.body.data[0].refresh_token).toBeUndefined();
    });

    test('an actor of another project matches nothing', async () => {
      const otherActor = await createActor(setup.otherProjectId);
      await createSession(otherActor);

      const res = await admin()
        .get('/api/v1/actor-sessions')
        .query({ project_id: setup.projectId, actor_id: otherActor });

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([]);
    });

    test('401 without a credential', async () => {
      const res = await testClient.get('/api/v1/actor-sessions');

      expect(res.status).toBe(401);
    });

    test('403 for a user holding no actors:ListActorSessions', async () => {
      const res = await authenticatedTestClient(setup.userToken)
        .get('/api/v1/actor-sessions')
        .query({ project_id: setup.projectId });

      expect(res.status).toBe(403);
    });
  });

  describe('DELETE /api/v1/actor-sessions/:actor_session_id', () => {
    test('revokes the session: its refresh token answers 401', async () => {
      const session = await createSession(await createActor());

      const res = await admin().delete(`/api/v1/actor-sessions/${session.id}`);

      expect(res.status).toBe(204);
      expect((await refresh(session.refresh_token)).status).toBe(401);
    });

    test('deleting the actor revokes its sessions', async () => {
      const actorId = await createActor();
      const session = await createSession(actorId);

      const deleted = await admin().delete(`/api/v1/actors/${actorId}`);

      expect(deleted.status).toBe(204);
      expect((await refresh(session.refresh_token)).status).toBe(401);
    });

    test('404 for an unknown session', async () => {
      const res = await admin().delete(
        '/api/v1/actor-sessions/asess_doesnotexist0'
      );

      expect(res.status).toBe(404);
    });

    test('401 without a credential', async () => {
      const session = await createSession(await createActor());

      const res = await testClient.delete(
        `/api/v1/actor-sessions/${session.id}`
      );

      expect(res.status).toBe(401);
    });

    test('403 for a user holding no actors:DeleteActorSession', async () => {
      const session = await createSession(await createActor());

      const res = await authenticatedTestClient(setup.userToken).delete(
        `/api/v1/actor-sessions/${session.id}`
      );

      expect(res.status).toBe(403);
    });
  });
});
