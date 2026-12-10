import crypto from 'node:crypto';

import { db } from '../../../../src/db';
import {
  createProjectPolicy,
  createScopedPrincipal,
  setupProjectWithUsers,
} from '../../fixtures/bootstrap';
import { startFakeOauthProvider } from '../../fixtures/fakeOauthProvider';
import { authenticatedTestClient, testClient } from '../../testClient';

/**
 * Sign-in through an OAuth provider: the connection's callback reads the
 * person's identity, finds or creates their actor, and hands the app a
 * single-use code it trades for an actor token.
 */

type Provider = Awaited<ReturnType<typeof startFakeOauthProvider>>;

const RETURN_URL = 'https://app.example.com/signed-in?from=login';
const AUDIENCE = 'https://app.example.com';

describe('OAuth sign-in', () => {
  let provider: Provider;
  let setup: Awaited<ReturnType<typeof setupProjectWithUsers>>;
  let xClientId: string;
  let googleClientId: string;
  let plainClientId: string;
  let tokenPolicy: string;
  let privateKeyPem: string;
  const savedKey = process.env.TOOL_ASSERTION_PRIVATE_KEY;
  let seq = 0;

  const api = () => {
    return authenticatedTestClient(setup.userToken);
  };

  const createClient = async (extra: Record<string, unknown>) => {
    const res = await api()
      .post('/api/v1/oauth-clients')
      .send({
        project_id: setup.projectId,
        name: 'sign-in',
        authorize_url: `${provider.url}/authorize`,
        token_url: `${provider.url}/token`,
        client_id: 'sign-in-client',
        scopes: ['users.read'],
        redirect_uri: 'https://app.example.com/oauth/callback',
        ...extra,
      });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const startSignIn = (oauthClientId: string, extra = {}) => {
    return api()
      .post('/api/v1/oauth-connections')
      .send({
        oauth_client_id: oauthClientId,
        sign_in: true,
        return_url: RETURN_URL,
        ...extra,
      });
  };

  const callback = (query: Record<string, string>) => {
    return testClient.get('/api/v1/oauth-connections/callback').query(query);
  };

  /** Runs a sign-in to its redirect and answers the redirect's query. */
  const signIn = async (oauthClientId: string, query = {}) => {
    const started = await startSignIn(oauthClientId);
    expect(started.status).toBe(201);
    const state = new URL(started.body.authorize_url).searchParams.get(
      'state'
    ) as string;
    const done = await callback({ code: 'good-code', state, ...query });
    expect(done.status).toBe(302);
    const location = new URL(done.headers.location);
    expect(location.origin + location.pathname).toBe(
      'https://app.example.com/signed-in'
    );
    return Object.fromEntries(location.searchParams);
  };

  const verify = (body: Record<string, unknown>, token = setup.userToken) => {
    return authenticatedTestClient(token)
      .post('/api/v1/oauth-connections/sign-in/verify')
      .send({
        project_id: setup.projectId,
        audience: AUDIENCE,
        policy_ids: [tokenPolicy],
        ...body,
      });
  };

  const nextAccount = () => {
    seq += 1;
    provider.state.account = {
      id: `${Date.now()}${seq}`,
      name: `Person ${seq}`,
      username: `person${seq}`,
      email: `person${seq}@example.com`,
    };
    return provider.state.account;
  };

  beforeAll(async () => {
    privateKeyPem = crypto
      .generateKeyPairSync('ed25519')
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString();
    provider = await startFakeOauthProvider();
    setup = await setupProjectWithUsers({
      prefix: 'oauthsignin',
      policyActions: ['oauth-clients:*', 'oauth-connections:*', 'actors:*'],
      createOtherProject: true,
    });
    xClientId = await createClient({
      identity: {
        provider: 'x',
        userinfo_url: `${provider.url}/x/2/users/me?user.fields=profile_image_url`,
        id_path: 'data.id',
        name_path: 'data.name',
        username_path: 'data.username',
        avatar_url_path: 'data.profile_image_url',
      },
    });
    googleClientId = await createClient({
      pkce: false,
      identity: {
        provider: 'google',
        userinfo_url: `${provider.url}/google/userinfo`,
        id_path: 'sub',
        name_path: 'name',
        email_path: 'email',
        avatar_url_path: 'picture',
      },
    });
    plainClientId = await createClient({});
    tokenPolicy = await createProjectPolicy({
      adminToken: setup.adminToken,
      projectId: setup.projectId,
      actions: ['actors:GetActor'],
    });
  });

  beforeEach(() => {
    process.env.TOOL_ASSERTION_PRIVATE_KEY = privateKeyPem;
    provider.state.identityStatus = 200;
    provider.state.identityBody = null;
  });

  afterAll(async () => {
    if (savedKey === undefined) delete process.env.TOOL_ASSERTION_PRIVATE_KEY;
    else process.env.TOOL_ASSERTION_PRIVATE_KEY = savedKey;
    await provider.close();
  });

  describe('POST /api/v1/oauth-connections with sign_in', () => {
    test('returns a pending connection with no actor and a PKCE authorize_url', async () => {
      const res = await startSignIn(xClientId);

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        id: expect.stringMatching(/^ocon_/),
        oauth_client_id: xClientId,
        status: 'pending',
      });
      expect(res.body.actor_id).toBeUndefined();
      const url = new URL(res.body.authorize_url);
      expect(url.searchParams.get('code_challenge')).toBeTruthy();
    });

    test('removes a sign-in of the client abandoned past its state expiry', async () => {
      const abandoned = await startSignIn(xClientId);
      const pending = await startSignIn(xClientId);
      await db.OauthConnection.update(
        { stateExpiresAt: new Date(Date.now() - 1000) },
        { where: { publicId: abandoned.body.id } }
      );

      await startSignIn(xClientId);

      const gone = await api().get(
        `/api/v1/oauth-connections/${abandoned.body.id}`
      );
      const kept = await api().get(
        `/api/v1/oauth-connections/${pending.body.id}`
      );
      expect(gone.status).toBe(404);
      expect(kept.status).toBe(200);
    });

    test('400 naming sign_in for a client without identity', async () => {
      const res = await startSignIn(plainClientId);

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.meta.field).toBe('sign_in');
    });

    test('400 naming return_url without one', async () => {
      const res = await startSignIn(xClientId, { return_url: undefined });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.meta.field).toBe('return_url');
    });

    test('400 naming actor_id beside sign_in', async () => {
      const actor = await api()
        .post('/api/v1/actors')
        .send({ project_id: setup.projectId, name: 'beside' });

      const res = await startSignIn(xClientId, { actor_id: actor.body.id });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.meta.field).toBe('actor_id');
    });

    test('400 naming actor_id when neither it nor sign_in is given', async () => {
      const res = await api()
        .post('/api/v1/oauth-connections')
        .send({ oauth_client_id: xClientId });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.meta.field).toBe('actor_id');
    });

    test('403 without actors:CreateActor, which a sign-in may do', async () => {
      const token = await createScopedPrincipal({
        adminToken: setup.adminToken,
        projectId: setup.projectId,
        username: `signin-noactor-${crypto.randomUUID()}`,
        actions: ['oauth-connections:CreateOauthConnection'],
      });

      const res = await authenticatedTestClient(token)
        .post('/api/v1/oauth-connections')
        .send({
          oauth_client_id: xClientId,
          sign_in: true,
          return_url: RETURN_URL,
        });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });
  });

  describe('GET /api/v1/oauth-connections/callback for a sign-in', () => {
    test('a first sign-in creates the actor <provider>:<id> and owns the connection', async () => {
      const account = nextAccount();

      const query = await signIn(xClientId);

      expect(query).toEqual({
        from: 'login',
        oauth_connection_id: expect.stringMatching(/^ocon_/),
        status: 'connected',
        sign_in_code: expect.stringMatching(/^osic_/),
      });
      expect(provider.state.identityAuthorizations.at(-1)).toBe(
        `Bearer access-${provider.state.issued}`
      );
      const actors = await api()
        .get('/api/v1/actors')
        .query({ project_id: setup.projectId, external_id: `x:${account.id}` });
      expect(actors.body.data).toEqual([
        expect.objectContaining({
          external_id: `x:${account.id}`,
          name: account.name,
        }),
      ]);
      const connection = await api().get(
        `/api/v1/oauth-connections/${query.oauth_connection_id}`
      );
      expect(connection.body).toMatchObject({
        actor_id: actors.body.data[0].id,
        status: 'connected',
      });
    });

    test('a second sign-in finds the same actor and reconnects its connection', async () => {
      nextAccount();
      const first = await signIn(xClientId);
      const firstToken = await verify({ sign_in_code: first.sign_in_code });

      const second = await signIn(xClientId);
      const secondToken = await verify({ sign_in_code: second.sign_in_code });

      expect(second.oauth_connection_id).toBe(first.oauth_connection_id);
      expect(secondToken.body.actor_id).toBe(firstToken.body.actor_id);
      expect(secondToken.body.created).toBe(false);
      const connections = await api()
        .get('/api/v1/oauth-connections')
        .query({ project_id: setup.projectId, oauth_client_id: xClientId });
      expect(
        connections.body.data.filter((row: { actor_id?: string }) => {
          return row.actor_id === firstToken.body.actor_id;
        })
      ).toHaveLength(1);
    });

    test('an actor made earlier with the external id is found, not duplicated', async () => {
      const account = nextAccount();
      const existing = await api()
        .post('/api/v1/actors')
        .send({
          project_id: setup.projectId,
          name: 'made by the app',
          external_id: `x:${account.id}`,
        });
      expect(existing.status).toBe(201);

      const query = await signIn(xClientId);
      const token = await verify({ sign_in_code: query.sign_in_code });

      expect(token.body.actor_id).toBe(existing.body.id);
      expect(token.body.created).toBe(false);
    });

    test('a Google-shaped identity signs in as google:<sub>', async () => {
      const account = nextAccount();

      const query = await signIn(googleClientId);
      const token = await verify({ sign_in_code: query.sign_in_code });

      expect(token.status).toBe(201);
      expect(token.body.created).toBe(true);
      expect(token.body.profile).toEqual({
        id: account.id,
        name: account.name,
        email: account.email,
        avatar_url: `https://img.example.com/${account.id}.png`,
      });
      const actor = await api().get(`/api/v1/actors/${token.body.actor_id}`);
      expect(actor.body.external_id).toBe(`google:${account.id}`);
    });

    test('a refused authorization redirects failed, with no code and no actor', async () => {
      const account = nextAccount();

      const query = await signIn(xClientId, {
        code: '',
        error: 'access_denied',
      });

      expect(query).toEqual({
        from: 'login',
        status: 'failed',
        error: 'OAUTH_CALLBACK_FAILED',
      });
      const actors = await api()
        .get('/api/v1/actors')
        .query({ project_id: setup.projectId, external_id: `x:${account.id}` });
      expect(actors.body.data).toEqual([]);
    });

    test('an identity the provider will not answer redirects failed, with no code', async () => {
      nextAccount();
      provider.state.identityStatus = 500;

      const query = await signIn(xClientId);

      expect(query).toEqual({
        from: 'login',
        status: 'failed',
        error: 'OAUTH_IDENTITY_FAILED',
      });
    });

    test('a numeric account id signs in as its decimal form', async () => {
      provider.state.identityBody = JSON.stringify({ data: { id: 4242 } });

      const query = await signIn(xClientId);
      const token = await verify({ sign_in_code: query.sign_in_code });

      const actor = await api().get(`/api/v1/actors/${token.body.actor_id}`);
      expect(actor.body).toMatchObject({
        external_id: 'x:4242',
        name: 'x:4242',
      });
    });

    test.each([
      ['not JSON', 'not json'],
      ['over the answer bound', `"${'x'.repeat(9 * 1024 * 1024)}"`],
    ])('an identity answer %s redirects failed', async (_label, body) => {
      provider.state.identityBody = body;

      const query = await signIn(xClientId);

      expect(query).toEqual({
        from: 'login',
        status: 'failed',
        error: 'OAUTH_IDENTITY_FAILED',
      });
    });

    test('a client whose identity is removed before the callback redirects failed', async () => {
      const client = await createClient({
        identity: {
          provider: 'x',
          userinfo_url: `${provider.url}/x/2/users/me`,
          id_path: 'data.id',
        },
      });
      const started = await startSignIn(client);
      await api()
        .patch(`/api/v1/oauth-clients/${client}`)
        .send({ identity: null });

      const done = await callback({
        code: 'good-code',
        state: new URL(started.body.authorize_url).searchParams.get(
          'state'
        ) as string,
      });

      const location = new URL(done.headers.location);
      expect(location.searchParams.get('error')).toBe('OAUTH_IDENTITY_FAILED');
      const gone = await api().get(
        `/api/v1/oauth-connections/${started.body.id}`
      );
      expect(gone.status).toBe(404);
    });

    test('an identity without an account id at id_path redirects failed', async () => {
      const client = await createClient({
        identity: {
          provider: 'x',
          userinfo_url: `${provider.url}/x/2/users/me`,
          id_path: 'data.missing',
        },
      });
      nextAccount();

      const query = await signIn(client);

      expect(query.status).toBe('failed');
      expect(query.error).toBe('OAUTH_IDENTITY_FAILED');
      expect(query.sign_in_code).toBeUndefined();
    });
  });

  describe('POST /api/v1/oauth-connections/sign-in/verify', () => {
    test("returns an actor token for the code's actor, honouring policy_ids", async () => {
      const account = nextAccount();
      const query = await signIn(xClientId);

      const res = await verify({ sign_in_code: query.sign_in_code });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        actor_id: expect.stringMatching(/^actor_/),
        created: true,
        audience: AUDIENCE,
        policy_ids: [tokenPolicy],
        access_token: expect.any(String),
        refresh_token: expect.stringMatching(/^asrt_/),
        profile: {
          id: account.id,
          name: account.name,
          username: account.username,
          avatar_url: `https://img.example.com/${account.id}.png`,
        },
      });
    });

    test('a code is single-use', async () => {
      nextAccount();
      const query = await signIn(xClientId);
      const first = await verify({ sign_in_code: query.sign_in_code });
      expect(first.status).toBe(201);

      const again = await verify({ sign_in_code: query.sign_in_code });

      expect(again.status).toBe(400);
      expect(again.body.error.code).toBe('OAUTH_SIGN_IN_CODE_INVALID');
    });

    test('an expired code is refused', async () => {
      nextAccount();
      const query = await signIn(xClientId);
      await db.OauthSignInCode.update(
        { expiresAt: new Date(Date.now() - 1000) },
        { where: {} }
      );

      const res = await verify({ sign_in_code: query.sign_in_code });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('OAUTH_SIGN_IN_CODE_INVALID');
    });

    test("another project's credential is refused and leaves the code", async () => {
      nextAccount();
      const query = await signIn(xClientId);

      const other = await authenticatedTestClient(setup.adminToken)
        .post('/api/v1/oauth-connections/sign-in/verify')
        .send({
          project_id: setup.otherProjectId,
          sign_in_code: query.sign_in_code,
          audience: AUDIENCE,
          policy_ids: [tokenPolicy],
        });
      const own = await verify({ sign_in_code: query.sign_in_code });

      expect(other.status).toBe(400);
      expect(other.body.error.code).toBe('OAUTH_SIGN_IN_CODE_INVALID');
      expect(own.status).toBe(201);
    });

    test('a policy the caller does not hold is refused as by POST /actor-tokens, and leaves the code', async () => {
      nextAccount();
      const query = await signIn(xClientId);
      const granted = await createProjectPolicy({
        adminToken: setup.adminToken,
        projectId: setup.projectId,
        actions: ['files:GetFile'],
      });

      const refused = await verify({
        sign_in_code: query.sign_in_code,
        policy_ids: [granted],
      });
      const allowed = await verify({ sign_in_code: query.sign_in_code });

      expect(refused.status).toBe(403);
      expect(refused.body.error.code).toBe('POLICY_GRANT_NOT_HELD');
      expect(allowed.status).toBe(201);
    });

    test('400 naming policy_ids without any', async () => {
      nextAccount();
      const query = await signIn(xClientId);

      const res = await verify({
        sign_in_code: query.sign_in_code,
        policy_ids: undefined,
      });

      expect(res.status).toBe(400);
      expect(res.body.error.meta.field).toBe('policy_ids');
    });

    test('an unknown code is refused', async () => {
      const res = await verify({ sign_in_code: 'osic_unknown' });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('OAUTH_SIGN_IN_CODE_INVALID');
    });

    test('401 unauthenticated', async () => {
      const res = await testClient
        .post('/api/v1/oauth-connections/sign-in/verify')
        .send({ sign_in_code: 'osic_x', audience: AUDIENCE });

      expect(res.status).toBe(401);
    });

    test('403 without actors:CreateActorToken, leaving the code', async () => {
      nextAccount();
      const query = await signIn(xClientId);
      const token = await createScopedPrincipal({
        adminToken: setup.adminToken,
        projectId: setup.projectId,
        username: `signin-notoken-${crypto.randomUUID()}`,
        actions: ['actors:GetActor'],
      });

      const res = await verify({ sign_in_code: query.sign_in_code }, token);
      const own = await verify({ sign_in_code: query.sign_in_code });

      expect(res.status).toBe(403);
      expect(own.status).toBe(201);
    });
  });
});
