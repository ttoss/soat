import crypto from 'node:crypto';

import {
  createProjectPolicy,
  createScopedPrincipal,
  setupProjectWithUsers,
} from '../../fixtures/bootstrap';
import { startFakeOauthProvider } from '../../fixtures/fakeOauthProvider';
import { authenticatedTestClient, testClient } from '../../testClient';

/**
 * An actor's sign-in identities: linked by a caller, proved by an OAuth
 * client, and the one key every find-or-create of an actor resolves through.
 */

type Provider = Awaited<ReturnType<typeof startFakeOauthProvider>>;

const RETURN_URL = 'https://app.example.com/linked?from=settings';

describe('Actor identities', () => {
  let provider: Provider;
  let setup: Awaited<ReturnType<typeof setupProjectWithUsers>>;
  let xClientId: string;
  let plainClientId: string;
  let tokenPolicy: string;
  let privateKeyPem: string;
  const savedKey = process.env.TOOL_ASSERTION_PRIVATE_KEY;
  let seq = 0;

  const api = () => {
    return authenticatedTestClient(setup.userToken);
  };

  const unique = (prefix: string) => {
    return `${prefix}${crypto.randomUUID()}`;
  };

  const createActor = async (extra: Record<string, unknown> = {}) => {
    const res = await api()
      .post('/api/v1/actors')
      .send({ project_id: setup.projectId, name: 'person', ...extra });
    expect(res.status).toBe(201);
    return res.body as { id: string; identities: string[] };
  };

  const identitiesPath = (actorId: string, identity?: string) => {
    const base = `/api/v1/actors/${actorId}/identities`;
    return identity === undefined
      ? base
      : `${base}/${encodeURIComponent(identity)}`;
  };

  const link = (actorId: string, identity: string, token = setup.userToken) => {
    return authenticatedTestClient(token)
      .post(identitiesPath(actorId))
      .send({ identity });
  };

  const createClient = async (extra: Record<string, unknown>) => {
    const res = await api()
      .post('/api/v1/oauth-clients')
      .send({
        project_id: setup.projectId,
        name: 'identity',
        authorize_url: `${provider.url}/authorize`,
        token_url: `${provider.url}/token`,
        client_id: 'identity-client',
        scopes: ['users.read'],
        redirect_uri: 'https://app.example.com/oauth/callback',
        ...extra,
      });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const xIdentity = () => {
    return {
      provider: 'x',
      userinfo_url: `${provider.url}/x/2/users/me`,
      id_path: 'data.id',
      name_path: 'data.name',
      username_path: 'data.username',
    };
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

  /** Follows a started connection through the provider to its redirect. */
  const complete = async (
    started: { body: { authorize_url: string } },
    query: Record<string, string> = { code: 'good-code' }
  ) => {
    const state = new URL(started.body.authorize_url).searchParams.get(
      'state'
    ) as string;
    const done = await testClient
      .get('/api/v1/oauth-connections/callback')
      .query({ ...query, state });
    expect(done.status).toBe(302);
    return Object.fromEntries(new URL(done.headers.location).searchParams);
  };

  const startLink = (
    body: Record<string, unknown>,
    token = setup.userToken
  ) => {
    return authenticatedTestClient(token)
      .post('/api/v1/oauth-connections')
      .send({ link: true, return_url: RETURN_URL, ...body });
  };

  const linkThroughX = async (args: {
    actorId: string;
    oauthClientId?: string;
    restarted?: boolean;
  }) => {
    const started = await startLink({
      oauth_client_id: args.oauthClientId ?? xClientId,
      actor_id: args.actorId,
    });
    expect(started.status).toBe(args.restarted ? 200 : 201);
    return complete(started);
  };

  const signInThroughX = async () => {
    const started = await api().post('/api/v1/oauth-connections').send({
      oauth_client_id: xClientId,
      sign_in: true,
      return_url: 'https://app.example.com/signed-in',
    });
    expect(started.status).toBe(201);
    const query = await complete(started);
    const verified = await api()
      .post('/api/v1/oauth-connections/sign-in/verify')
      .send({
        project_id: setup.projectId,
        sign_in_code: query.sign_in_code,
        audience: 'https://app.example.com',
        policy_ids: [tokenPolicy],
      });
    expect(verified.status).toBe(201);
    return verified.body as { actor_id: string; created: boolean };
  };

  const scopedToken = (actions: string[]) => {
    return createScopedPrincipal({
      adminToken: setup.adminToken,
      projectId: setup.projectId,
      username: unique('identities-'),
      actions,
    });
  };

  beforeAll(async () => {
    privateKeyPem = crypto
      .generateKeyPairSync('ed25519')
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString();
    provider = await startFakeOauthProvider();
    setup = await setupProjectWithUsers({
      prefix: 'actoridentities',
      policyActions: ['oauth-clients:*', 'oauth-connections:*', 'actors:*'],
    });
    xClientId = await createClient({ identity: xIdentity() });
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

  describe('one person, several sign-in methods', () => {
    test('an X account linked to an email actor signs in as that actor', async () => {
      const email = `email:${unique('a')}@b.c`;
      const actor = await createActor({ external_id: email });
      const account = nextAccount();

      const linked = await linkThroughX({ actorId: actor.id });
      const signedIn = await signInThroughX();

      expect(actor.identities).toEqual([email]);
      expect(linked).toMatchObject({
        from: 'settings',
        status: 'connected',
        oauth_connection_id: expect.stringMatching(/^ocon_/),
      });
      const listed = await api().get(identitiesPath(actor.id));
      expect(listed.body.data).toEqual([
        expect.objectContaining({ identity: email, provider: 'email' }),
        expect.objectContaining({
          identity: `x:${account.id}`,
          provider: 'x',
          source: { type: 'oauth_client', id: xClientId },
        }),
      ]);
      expect(signedIn).toEqual(
        expect.objectContaining({ actor_id: actor.id, created: false })
      );
    });
  });

  describe('GET /api/v1/actors/{actor_id}', () => {
    test('names the actor identities', async () => {
      const email = `email:${unique('get')}@b.c`;
      const actor = await createActor({ external_id: email });
      await link(actor.id, `phone:${unique('+1')}`);

      const res = await api().get(`/api/v1/actors/${actor.id}`);

      expect(res.status).toBe(200);
      expect(res.body.identities).toEqual([
        email,
        expect.stringMatching(/^phone:/),
      ]);
    });

    test('an actor without external_id has no identities', async () => {
      const actor = await createActor();

      expect(actor.identities).toEqual([]);
    });
  });

  describe('GET /api/v1/actors/{actor_id}/identities', () => {
    test('lists the records: identity, provider, source, created_at', async () => {
      const email = `email:${unique('list')}@b.c`;
      const actor = await createActor({ external_id: email });

      const res = await api().get(identitiesPath(actor.id));

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([
        {
          identity: email,
          provider: 'email',
          source: {
            type: 'caller',
            principal_type: 'user',
            principal_id: expect.any(String),
            acts_for: null,
          },
          created_at: expect.any(String),
        },
      ]);
    });

    test('an external_id without a provider lists with provider null', async () => {
      const phone = `+1${Date.now()}`;
      const actor = await createActor({ external_id: phone });

      const res = await api().get(identitiesPath(actor.id));

      expect(res.body.data).toEqual([
        expect.objectContaining({ identity: phone, provider: null }),
      ]);
    });

    test('401 without credentials', async () => {
      const actor = await createActor();

      const res = await testClient.get(identitiesPath(actor.id));

      expect(res.status).toBe(401);
    });

    test('403 without actors:ListActorIdentities', async () => {
      const actor = await createActor();
      const token = await scopedToken(['actors:GetActor']);

      const res = await authenticatedTestClient(token).get(
        identitiesPath(actor.id)
      );

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    test('404 for an unknown actor', async () => {
      const res = await api().get(identitiesPath('actor_unknown00000000'));

      expect(res.status).toBe(404);
    });
  });

  describe('POST /api/v1/actors/{actor_id}/identities', () => {
    test('201 links the identity as the caller', async () => {
      const actor = await createActor();
      const identity = `google:${unique('sub')}`;

      const res = await link(actor.id, identity);

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        identity,
        provider: 'google',
        source: {
          type: 'caller',
          principal_type: 'user',
          principal_id: expect.any(String),
          acts_for: null,
        },
        created_at: expect.any(String),
      });
    });

    test('200 for an identity the actor already has', async () => {
      const actor = await createActor();
      const identity = `google:${unique('again')}`;
      await link(actor.id, identity);

      const res = await link(actor.id, identity);

      expect(res.status).toBe(200);
      expect(res.body.identity).toBe(identity);
    });

    test('409 IDENTITY_ALREADY_LINKED naming no actor for another actor identity', async () => {
      const holder = await createActor();
      const other = await createActor();
      const identity = `google:${unique('taken')}`;
      await link(holder.id, identity);

      const res = await link(other.id, identity);

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('IDENTITY_ALREADY_LINKED');
      const error = JSON.stringify(res.body.error);
      expect(error).not.toContain(holder.id);
      expect(error).not.toContain(other.id);
    });

    test('400 for an identity without a provider', async () => {
      const actor = await createActor();

      const res = await link(actor.id, 'no-provider');

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('401 without credentials', async () => {
      const actor = await createActor();

      const res = await testClient
        .post(identitiesPath(actor.id))
        .send({ identity: 'google:401' });

      expect(res.status).toBe(401);
    });

    test('403 without actors:LinkActorIdentity', async () => {
      const actor = await createActor();
      const token = await scopedToken(['actors:UpdateActor']);

      const res = await link(actor.id, `google:${unique('403')}`, token);

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    test('404 for an unknown actor', async () => {
      const res = await link('actor_unknown00000000', 'google:404');

      expect(res.status).toBe(404);
    });
  });

  describe('DELETE /api/v1/actors/{actor_id}/identities/{identity}', () => {
    test('204 unlinks one of several identities', async () => {
      const email = `email:${unique('unlink')}@b.c`;
      const actor = await createActor({ external_id: email });
      const identity = `google:${unique('gone')}`;
      await link(actor.id, identity);

      const res = await api().delete(identitiesPath(actor.id, identity));

      expect(res.status).toBe(204);
      const listed = await api().get(identitiesPath(actor.id));
      expect(
        listed.body.data.map((row: { identity: string }) => {
          return row.identity;
        })
      ).toEqual([email]);
    });

    test('unlinking the external_id identity clears external_id', async () => {
      const email = `email:${unique('ext')}@b.c`;
      const actor = await createActor({ external_id: email });
      await link(actor.id, `google:${unique('keep')}`);

      await api().delete(identitiesPath(actor.id, email));

      const res = await api().get(`/api/v1/actors/${actor.id}`);
      expect(res.body.external_id).toBeUndefined();
    });

    test('400 IDENTITY_LAST for the last identity', async () => {
      const email = `email:${unique('last')}@b.c`;
      const actor = await createActor({ external_id: email });

      const res = await api().delete(identitiesPath(actor.id, email));

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('IDENTITY_LAST');
    });

    test('404 for an identity the actor does not have', async () => {
      const actor = await createActor({
        external_id: `email:${unique('none')}@b.c`,
      });

      const res = await api().delete(identitiesPath(actor.id, 'google:none'));

      expect(res.status).toBe(404);
    });

    test('401 without credentials', async () => {
      const actor = await createActor();

      const res = await testClient.delete(identitiesPath(actor.id, 'google:x'));

      expect(res.status).toBe(401);
    });

    test('403 without actors:UnlinkActorIdentity', async () => {
      const email = `email:${unique('403')}@b.c`;
      const actor = await createActor({ external_id: email });
      await link(actor.id, `google:${unique('403')}`);
      const token = await scopedToken(['actors:UpdateActor']);

      const res = await authenticatedTestClient(token).delete(
        identitiesPath(actor.id, email)
      );

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });
  });

  describe('find-or-create resolves through identities', () => {
    test('POST /actors with another actor linked identity returns that actor', async () => {
      const holder = await createActor();
      const identity = `google:${unique('found')}`;
      await link(holder.id, identity);

      const res = await api().post('/api/v1/actors').send({
        project_id: setup.projectId,
        name: 'n',
        external_id: identity,
      });

      expect(res.status).toBe(200);
      expect(res.body.id).toBe(holder.id);
    });

    test('PATCH external_id to another actor identity is 409', async () => {
      const holder = await createActor();
      const other = await createActor();
      const identity = `google:${unique('patch')}`;
      await link(holder.id, identity);

      const res = await api()
        .patch(`/api/v1/actors/${other.id}`)
        .send({ external_id: identity });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('IDENTITY_ALREADY_LINKED');
    });

    test('PATCH external_id links it as an identity', async () => {
      const actor = await createActor();
      const identity = `google:${unique('patched')}`;

      const res = await api()
        .patch(`/api/v1/actors/${actor.id}`)
        .send({ external_id: identity });

      expect(res.status).toBe(200);
      expect(res.body.identities).toEqual([identity]);
    });
  });

  describe('lifecycle', () => {
    test('deleting the actor deletes its identities', async () => {
      const identity = `email:${unique('del')}@b.c`;
      const first = await createActor({ external_id: identity });
      await api().delete(`/api/v1/actors/${first.id}`);
      const second = await createActor();

      const res = await link(second.id, identity);

      expect(res.status).toBe(201);
    });

    test('deleting the OAuth client keeps the identities it proved', async () => {
      const clientId = await createClient({ identity: xIdentity() });
      const actor = await createActor({
        external_id: `email:${unique('client')}@b.c`,
      });
      const account = nextAccount();
      await linkThroughX({ actorId: actor.id, oauthClientId: clientId });

      const deleted = await api().delete(`/api/v1/oauth-clients/${clientId}`);

      expect(deleted.status).toBe(204);
      const listed = await api().get(identitiesPath(actor.id));
      expect(listed.body.data).toContainEqual(
        expect.objectContaining({
          identity: `x:${account.id}`,
          source: { type: 'oauth_client', id: clientId },
        })
      );
    });
  });

  describe('POST /api/v1/oauth-connections with link', () => {
    test('400 naming actor_id without one', async () => {
      const res = await startLink({ oauth_client_id: xClientId });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.meta.field).toBe('actor_id');
    });

    test('400 naming link beside sign_in', async () => {
      const actor = await createActor();

      const res = await startLink({
        oauth_client_id: xClientId,
        actor_id: actor.id,
        sign_in: true,
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.meta.field).toBe('link');
    });

    test('400 naming link for a client without identity', async () => {
      const actor = await createActor();

      const res = await startLink({
        oauth_client_id: plainClientId,
        actor_id: actor.id,
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.meta.field).toBe('link');
    });

    test('403 without actors:LinkActorIdentity on the actor', async () => {
      const actor = await createActor();
      const token = await scopedToken([
        'oauth-connections:CreateOauthConnection',
      ]);

      const res = await startLink(
        { oauth_client_id: xClientId, actor_id: actor.id },
        token
      );

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    test('linking the identity the actor already has connects again', async () => {
      const actor = await createActor();
      nextAccount();
      await linkThroughX({ actorId: actor.id });

      const again = await linkThroughX({ actorId: actor.id, restarted: true });

      expect(again.status).toBe('connected');
    });

    test('a refused consent fails the link with OAUTH_CALLBACK_FAILED', async () => {
      const actor = await createActor();
      const started = await startLink({
        oauth_client_id: xClientId,
        actor_id: actor.id,
      });

      const query = await complete(started, { error: 'access_denied' });

      expect(query).toMatchObject({
        status: 'failed',
        error: 'OAUTH_CALLBACK_FAILED',
      });
    });

    test('an unreadable identity fails the link with OAUTH_IDENTITY_FAILED', async () => {
      const actor = await createActor();
      provider.state.identityStatus = 500;

      const query = await linkThroughX({ actorId: actor.id });

      expect(query).toMatchObject({
        status: 'failed',
        error: 'OAUTH_IDENTITY_FAILED',
      });
      const listed = await api().get(identitiesPath(actor.id));
      expect(listed.body.data).toEqual([]);
    });

    test('an account linked to another actor fails with IDENTITY_ALREADY_LINKED', async () => {
      const holder = await createActor();
      const other = await createActor();
      nextAccount();
      await linkThroughX({ actorId: holder.id });

      const query = await linkThroughX({ actorId: other.id });

      expect(query).toMatchObject({
        status: 'failed',
        error: 'IDENTITY_ALREADY_LINKED',
      });
      expect(JSON.stringify(query)).not.toContain(holder.id);
      const listed = await api().get(identitiesPath(other.id));
      expect(listed.body.data).toEqual([]);
    });
  });
});
