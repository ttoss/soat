import crypto from 'node:crypto';

import { ACTOR_REFRESH_TOKEN_TTL_SECONDS } from '../../../../src/lib/actorIssuer';
import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { authenticatedTestClient, loginAs, testClient } from '../../testClient';

/**
 * An actor token: an access token from the project's actor issuer and a
 * refresh token that works once.
 */

const AUDIENCE = 'https://api.example.com';

type Jwk = crypto.webcrypto.JsonWebKey & { kid?: string };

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

describe('Actor tokens', () => {
  let setup: Awaited<ReturnType<typeof setupProjectWithUsers>>;
  let privateKeyPem: string;
  let tokenPolicy: string;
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

  const createPolicy = async (
    statement: Record<string, unknown>[]
  ): Promise<string> => {
    const res = await admin()
      .post('/api/v1/policies')
      .send({ document: { statement } });
    expect(res.status).toBe(201);
    return res.body.id;
  };

  const createActorToken = async (actorId: string) => {
    const res = await admin()
      .post('/api/v1/actor-tokens')
      .send({
        actor_id: actorId,
        audience: AUDIENCE,
        policy_ids: [tokenPolicy],
      });
    expect(res.status).toBe(201);
    return res.body;
  };

  const refresh = (refreshToken: string) => {
    return admin()
      .post('/api/v1/actor-tokens/refresh')
      .send({ refresh_token: refreshToken });
  };

  beforeAll(async () => {
    privateKeyPem = crypto
      .generateKeyPairSync('ed25519')
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString();
    setup = await setupProjectWithUsers({
      prefix: 'actortokens',
      policyActions: ['actors:ListActors'],
      createOtherProject: true,
    });
    tokenPolicy = await createPolicy([
      { effect: 'Allow', action: ['agents:ListSessions'] },
    ]);
  });

  beforeEach(() => {
    process.env.TOOL_ASSERTION_PRIVATE_KEY = privateKeyPem;
  });

  afterAll(() => {
    if (savedKey === undefined) delete process.env.TOOL_ASSERTION_PRIVATE_KEY;
    else process.env.TOOL_ASSERTION_PRIVATE_KEY = savedKey;
  });

  describe('POST /api/v1/actor-tokens', () => {
    test('issues an access token that verifies against the project JWKS', async () => {
      const actorId = await createActor();

      const body = await createActorToken(actorId);

      expect(body).toEqual({
        id: expect.stringMatching(/^atok_/),
        project_id: setup.projectId,
        actor_id: actorId,
        audience: AUDIENCE,
        policy_ids: [tokenPolicy],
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

    test.each([
      ['absent', {}],
      ['empty', { policy_ids: [] }],
    ])('400 VALIDATION_FAILED with policy_ids %s', async (_label, policies) => {
      const actorId = await createActor();

      const res = await admin()
        .post('/api/v1/actor-tokens')
        .send({ actor_id: actorId, audience: AUDIENCE, ...policies });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.meta.field).toBe('policy_ids');
    });

    test('400 POLICY_NOT_FOUND for an unknown policy', async () => {
      const actorId = await createActor();

      const res = await admin()
        .post('/api/v1/actor-tokens')
        .send({
          actor_id: actorId,
          audience: AUDIENCE,
          policy_ids: ['pol_doesnotexist0'],
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('POLICY_NOT_FOUND');
    });

    test('403 POLICY_GRANT_NOT_HELD for a policy granting what the caller does not hold', async () => {
      const actorId = await createActor();
      seq += 1;
      const username = `atok-writer-${seq}-${crypto.randomUUID()}`;
      const user = await admin()
        .post('/api/v1/users')
        .send({ username, password: 'atokwriterpass' });
      expect(user.status).toBe(201);
      const writerPolicy = await createPolicy([
        {
          effect: 'Allow',
          action: ['actors:CreateActorToken'],
          resource: ['*'],
        },
      ]);
      const attached = await admin()
        .put(`/api/v1/users/${user.body.id}/policies`)
        .send({ policy_ids: [writerPolicy] });
      expect(attached.status).toBe(204);
      const granted = await createPolicy([
        { effect: 'Allow', action: ['files:GetFile'], resource: ['*'] },
      ]);

      const res = await authenticatedTestClient(
        await loginAs(username, 'atokwriterpass')
      )
        .post('/api/v1/actor-tokens')
        .send({ actor_id: actorId, audience: AUDIENCE, policy_ids: [granted] });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('POLICY_GRANT_NOT_HELD');
    });

    test('400 without an audience', async () => {
      const actorId = await createActor();

      const res = await admin()
        .post('/api/v1/actor-tokens')
        .send({ actor_id: actorId, policy_ids: [tokenPolicy] });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('400 ACTOR_NOT_FOUND for an unknown actor', async () => {
      const res = await admin()
        .post('/api/v1/actor-tokens')
        .send({
          actor_id: 'actor_doesnotexist0',
          audience: AUDIENCE,
          policy_ids: [tokenPolicy],
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('ACTOR_NOT_FOUND');
    });

    test('401 without a credential', async () => {
      const actorId = await createActor();

      const res = await testClient.post('/api/v1/actor-tokens').send({
        actor_id: actorId,
        audience: AUDIENCE,
        policy_ids: [tokenPolicy],
      });

      expect(res.status).toBe(401);
    });

    test('403 for a user holding no actors:CreateActorToken', async () => {
      const actorId = await createActor();

      const res = await authenticatedTestClient(setup.userToken)
        .post('/api/v1/actor-tokens')
        .send({
          actor_id: actorId,
          audience: AUDIENCE,
          policy_ids: [tokenPolicy],
        });

      expect(res.status).toBe(403);
    });

    test('503 ACTOR_ISSUER_NOT_CONFIGURED without a signing key', async () => {
      const actorId = await createActor();
      delete process.env.TOOL_ASSERTION_PRIVATE_KEY;

      const res = await admin()
        .post('/api/v1/actor-tokens')
        .send({
          actor_id: actorId,
          audience: AUDIENCE,
          policy_ids: [tokenPolicy],
        });

      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('ACTOR_ISSUER_NOT_CONFIGURED');
    });
  });

  describe('POST /api/v1/actor-tokens/refresh', () => {
    test('rotates the pair; the presented refresh token stops working', async () => {
      const actorToken = await createActorToken(await createActor());

      const first = await refresh(actorToken.refresh_token);

      expect(first.status).toBe(200);
      expect(first.body.id).toBe(actorToken.id);
      expect(first.body.refresh_token).not.toBe(actorToken.refresh_token);
      expect(first.body.last_refreshed_at).toEqual(expect.any(String));
      expect(first.body.policy_ids).toEqual([tokenPolicy]);
      const next = await refresh(first.body.refresh_token);
      expect(next.status).toBe(200);
    });

    test('reusing a spent refresh token is 401 and revokes the actorToken', async () => {
      const actorToken = await createActorToken(await createActor());
      const rotated = await refresh(actorToken.refresh_token);
      expect(rotated.status).toBe(200);

      const reused = await refresh(actorToken.refresh_token);

      expect(reused.status).toBe(401);
      expect(reused.body.error.code).toBe('ACTOR_TOKEN_INVALID');
      const latest = await refresh(rotated.body.refresh_token);
      expect(latest.status).toBe(401);
      expect(latest.body.error.code).toBe('ACTOR_TOKEN_INVALID');
    });

    test('two concurrent refreshes with one token: exactly one succeeds', async () => {
      const actorToken = await createActorToken(await createActor());

      const statuses = (
        await Promise.all([
          refresh(actorToken.refresh_token),
          refresh(actorToken.refresh_token),
        ])
      ).map((res) => {
        return res.status;
      });

      expect(statuses.sort()).toEqual([200, 401]);
    });

    test('an expired refresh token is 401 ACTOR_TOKEN_INVALID', async () => {
      // Issued one refresh lifetime and a minute ago, so it is expired now.
      jest.useFakeTimers({ advanceTimers: true });
      jest.setSystemTime(
        Date.now() - (ACTOR_REFRESH_TOKEN_TTL_SECONDS + 60) * 1000
      );
      let actorToken: { refresh_token: string };
      try {
        actorToken = await createActorToken(await createActor());
      } finally {
        jest.useRealTimers();
      }

      const res = await refresh(actorToken.refresh_token);

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('ACTOR_TOKEN_INVALID');
    });

    test('an unknown refresh token is 401 ACTOR_TOKEN_INVALID', async () => {
      const res = await refresh('asrt_unknown');

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('ACTOR_TOKEN_INVALID');
    });

    test('401 without a credential', async () => {
      const actorToken = await createActorToken(await createActor());

      const res = await testClient
        .post('/api/v1/actor-tokens/refresh')
        .send({ refresh_token: actorToken.refresh_token });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    test('403 for a user holding no actors:RefreshActorToken, spending nothing', async () => {
      const actorToken = await createActorToken(await createActor());

      const res = await authenticatedTestClient(setup.userToken)
        .post('/api/v1/actor-tokens/refresh')
        .send({ refresh_token: actorToken.refresh_token });

      expect(res.status).toBe(403);
      expect((await refresh(actorToken.refresh_token)).status).toBe(200);
    });
  });

  describe('GET /api/v1/actor-tokens', () => {
    test("lists an actor's active actor tokens, never a token", async () => {
      const actorId = await createActor();
      const actorToken = await createActorToken(actorId);

      const res = await admin()
        .get('/api/v1/actor-tokens')
        .query({ project_id: setup.projectId, actor_id: actorId });

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].id).toBe(actorToken.id);
      expect(res.body.data[0].policy_ids).toEqual([tokenPolicy]);
      expect(res.body.data[0].access_token).toBeUndefined();
      expect(res.body.data[0].refresh_token).toBeUndefined();
    });

    test('an actor of another project matches nothing', async () => {
      const otherActor = await createActor(setup.otherProjectId);
      await createActorToken(otherActor);

      const res = await admin()
        .get('/api/v1/actor-tokens')
        .query({ project_id: setup.projectId, actor_id: otherActor });

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([]);
    });

    test('401 without a credential', async () => {
      const res = await testClient.get('/api/v1/actor-tokens');

      expect(res.status).toBe(401);
    });

    test('403 for a user holding no actors:ListActorTokens', async () => {
      const res = await authenticatedTestClient(setup.userToken)
        .get('/api/v1/actor-tokens')
        .query({ project_id: setup.projectId });

      expect(res.status).toBe(403);
    });
  });

  describe('DELETE /api/v1/actor-tokens/:actor_token_id', () => {
    test('revokes the actorToken: its refresh token answers 401', async () => {
      const actorToken = await createActorToken(await createActor());

      const res = await admin().delete(`/api/v1/actor-tokens/${actorToken.id}`);

      expect(res.status).toBe(204);
      expect((await refresh(actorToken.refresh_token)).status).toBe(401);
    });

    test('deleting the actor revokes its actor tokens', async () => {
      const actorId = await createActor();
      const actorToken = await createActorToken(actorId);

      const deleted = await admin().delete(`/api/v1/actors/${actorId}`);

      expect(deleted.status).toBe(204);
      expect((await refresh(actorToken.refresh_token)).status).toBe(401);
    });

    test('deleting a policy the actor token carries revokes it', async () => {
      const carried = await createPolicy([
        { effect: 'Allow', action: ['agents:ListSessions'] },
      ]);
      const res = await admin()
        .post('/api/v1/actor-tokens')
        .send({
          actor_id: await createActor(),
          audience: AUDIENCE,
          policy_ids: [carried],
        });
      expect(res.status).toBe(201);

      const deleted = await admin().delete(`/api/v1/policies/${carried}`);

      expect(deleted.status).toBe(204);
      expect((await refresh(res.body.refresh_token)).status).toBe(401);
      const listed = await admin()
        .get('/api/v1/actor-tokens')
        .query({ project_id: setup.projectId, actor_id: res.body.actor_id });
      expect(listed.body.data).toEqual([]);
    });

    test('404 for an unknown actorToken', async () => {
      const res = await admin().delete(
        '/api/v1/actor-tokens/atok_doesnotexist0'
      );

      expect(res.status).toBe(404);
    });

    test('401 without a credential', async () => {
      const actorToken = await createActorToken(await createActor());

      const res = await testClient.delete(
        `/api/v1/actor-tokens/${actorToken.id}`
      );

      expect(res.status).toBe(401);
    });

    test('403 for a user holding no actors:DeleteActorToken', async () => {
      const actorToken = await createActorToken(await createActor());

      const res = await authenticatedTestClient(setup.userToken).delete(
        `/api/v1/actor-tokens/${actorToken.id}`
      );

      expect(res.status).toBe(403);
    });
  });
});
