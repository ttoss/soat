import { createHash, randomBytes } from 'node:crypto';

import { db } from '../../../../src/db';
import { signToken, verifyToken } from '../../../../src/lib/signedTokens';
import { decodeJwtClaims } from '../../fixtures/jwtClaims';
import { authenticatedTestClient, loginAs, testClient } from '../../testClient';

const verifyOauthAccessToken = (token: string) => {
  return verifyToken({ token, accept: ['oauth'] });
};

const REDIRECT_URI = 'https://client.example.com/cb';

const pkce = () => {
  const verifier = randomBytes(32).toString('hex');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
};

const authorizeQuery = (clientId: string, challenge: string): string => {
  return new URLSearchParams({
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    scope: 'mcp:access',
    state: 'state-123',
    code_challenge: challenge,
    code_challenge_method: 'S256',
  }).toString();
};

/** The consent screen's query string `/authorize` redirects to, for a new request. */
const consentScreenQuery = async (
  clientId: string,
  challenge: string
): Promise<string> => {
  const res = await testClient.get(
    `/authorize?${authorizeQuery(clientId, challenge)}`
  );
  expect(res.status).toBe(302);
  const location = new URL(res.headers.location as string, 'http://app');
  expect(location.pathname).toBe('/app/oauth/consent');
  return location.search.replace(/^\?/, '');
};

const registerPublicClient = async (): Promise<string> => {
  const reg = await testClient.post('/register').send({
    redirect_uris: [REDIRECT_URI],
    token_endpoint_auth_method: 'none',
  });
  return reg.body.client_id as string;
};

describe('OAuth authorization server (SPA consent)', () => {
  let adminToken: string;
  let projectId: string;

  beforeAll(async () => {
    await testClient
      .post('/api/v1/users/bootstrap')
      .send({ username: 'oauthadmin', password: 'supersecret' });
    adminToken = await loginAs('oauthadmin', 'supersecret');

    const project = await authenticatedTestClient(adminToken)
      .post('/api/v1/projects')
      .send({ name: 'oauth-flow-project' });
    projectId = project.body.id;
  });

  describe('verifyOauthAccessToken', () => {
    test('rejects a malformed token', () => {
      expect(verifyOauthAccessToken('not-a-jwt')).toBeNull();
    });
  });

  describe('POST /api/v1/oauth/consent with authorize_query', () => {
    test('approves the pending request and returns the authorize_url that redeems it', async () => {
      const clientId = await registerPublicClient();
      const { challenge } = pkce();
      const consentQuery = await consentScreenQuery(clientId, challenge);
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/oauth/consent')
        .send({
          project_id: projectId,
          selection: { kind: 'all' },
          authorize_query: consentQuery,
        });
      expect(res.status).toBe(200);
      const url = new URL(res.body.authorize_url, 'http://server');
      expect(url.pathname).toBe('/authorize');
      expect(url.searchParams.get('client_id')).toBe(clientId);
      expect(url.searchParams.get('code_challenge')).toBe(challenge);
      expect(url.searchParams.get('consent_request')).toBe(
        new URLSearchParams(consentQuery).get('consent_request')
      );
      expect(url.searchParams.get('consent_resume')).toBeTruthy();
      expect(res.headers['set-cookie']).toBeUndefined();
    });

    test('400 when authorize_query carries no consent_request', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/oauth/consent')
        .send({
          project_id: projectId,
          selection: { kind: 'all' },
          authorize_query: authorizeQuery('client-abc', pkce().challenge),
        });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('404 when the consent_request names no pending request', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/oauth/consent')
        .send({
          project_id: projectId,
          selection: { kind: 'all' },
          authorize_query: 'consent_request=never-issued',
        });
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('RESOURCE_NOT_FOUND');
    });
  });

  // ── /authorize redirects to the app consent screen when no grant stored ────
  describe('GET /authorize without consent', () => {
    test('redirects to the app consent screen', async () => {
      const reg = await testClient.post('/register').send({
        redirect_uris: [REDIRECT_URI],
        token_endpoint_auth_method: 'none',
      });
      const { challenge } = pkce();
      const res = await testClient.get('/authorize').query({
        client_id: reg.body.client_id,
        redirect_uri: REDIRECT_URI,
        response_type: 'code',
        scope: 'mcp:access',
        state: 'no-cookie',
        code_challenge: challenge,
        code_challenge_method: 'S256',
      });
      expect(res.status).toBe(302);
      expect(res.headers.location).toContain('/app/oauth/consent');
    });
  });

  // ── /authorize without a state param (state is optional) ──────────────────
  describe('GET /authorize without a state param', () => {
    test('redirects to the app consent screen without a state param', async () => {
      const reg = await testClient.post('/register').send({
        redirect_uris: [REDIRECT_URI],
        token_endpoint_auth_method: 'none',
      });
      const { challenge } = pkce();
      const res = await testClient.get('/authorize').query({
        client_id: reg.body.client_id,
        redirect_uri: REDIRECT_URI,
        response_type: 'code',
        scope: 'mcp:access',
        code_challenge: challenge,
        code_challenge_method: 'S256',
      });
      expect(res.status).toBe(302);
      expect(res.headers.location).toContain('/app/oauth/consent');
    });
  });

  // ── /token rejects an authorization code that was never issued ─────────────
  describe('POST /token with an unknown authorization code', () => {
    test('rejects with invalid_grant', async () => {
      const reg = await testClient.post('/register').send({
        redirect_uris: [REDIRECT_URI],
        token_endpoint_auth_method: 'none',
      });
      const { verifier } = pkce();

      const res = await testClient.post('/token').type('form').send({
        grant_type: 'authorization_code',
        code: 'never-issued-code',
        redirect_uri: REDIRECT_URI,
        client_id: reg.body.client_id,
        code_verifier: verifier,
      });
      expect(res.status).toBe(400);
    });
  });

  // ── full register → consent → authorize → token flow ───────────────────────
  describe('authorization code flow with PKCE', () => {
    test('issues an access token and refresh token carrying the consented scope and project', async () => {
      // 1. Dynamic client registration (public client).
      const reg = await testClient.post('/register').send({
        redirect_uris: [REDIRECT_URI],
        token_endpoint_auth_method: 'none',
        client_name: 'Test MCP Client',
      });
      expect([200, 201]).toContain(reg.status);
      const clientId = reg.body.client_id;
      expect(clientId).toBeTruthy();

      const { verifier, challenge } = pkce();

      // 2. /authorize holds the request and sends the user to the consent
      //    screen; the app records the decision (bearer auth) → authorize_url.
      const decision = await authenticatedTestClient(adminToken)
        .post('/api/v1/oauth/consent')
        .send({
          project_id: projectId,
          selection: { kind: 'actions', actions: ['agents:CreateAgent'] },
          authorize_query: await consentScreenQuery(clientId, challenge),
        });
      expect(decision.status).toBe(200);

      // 3. App navigates to authorize_url, which redeems the approval.
      const authorize = await testClient.get(decision.body.authorize_url);
      expect(authorize.status).toBe(302);
      const location = authorize.headers.location as string;
      expect(location.startsWith(REDIRECT_URI)).toBe(true);
      const code = new URL(location).searchParams.get('code');
      expect(code).toBeTruthy();

      // 4. Exchange the code for an access token (PKCE verifier).
      const token = await testClient.post('/token').type('form').send({
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT_URI,
        client_id: clientId,
        code_verifier: verifier,
      });
      expect(token.status).toBe(200);
      expect(token.body.access_token).toBeTruthy();
      // A refresh token must be issued alongside the access token.
      expect(token.body.refresh_token).toBeTruthy();

      // 5. The issued token carries the subject, granted scope, and project.
      const payload = verifyOauthAccessToken(token.body.access_token);
      expect(payload).not.toBeNull();
      expect(payload?.sub).toBeTruthy();
      expect(payload?.publicId).toBeTruthy();
      expect(payload?.publicId).toBe(payload?.sub);
      expect(payload?.role).toBe('admin');
      expect(payload?.prj).toBe(projectId);
      expect(String(payload?.scope)).toContain('agents:CreateAgent');
    });
  });

  // ── refresh_token grant ──────────────────────────────────────────────────
  describe('refresh_token grant', () => {
    const completeAuthFlow = async () => {
      const reg = await testClient.post('/register').send({
        redirect_uris: [REDIRECT_URI],
        token_endpoint_auth_method: 'none',
        client_name: 'Refresh Token Test Client',
      });
      const id = reg.body.client_id as string;

      const { verifier, challenge } = pkce();

      const decision = await authenticatedTestClient(adminToken)
        .post('/api/v1/oauth/consent')
        .send({
          project_id: projectId,
          selection: { kind: 'all' },
          authorize_query: await consentScreenQuery(id, challenge),
        });

      const authorize = await testClient.get(decision.body.authorize_url);
      const code = new URL(
        authorize.headers.location as string
      ).searchParams.get('code');

      const token = await testClient.post('/token').type('form').send({
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT_URI,
        client_id: id,
        code_verifier: verifier,
      });

      return { clientId: id, refreshToken: token.body.refresh_token as string };
    };

    test('exchanges a refresh token for a new access token and rotated refresh token', async () => {
      const { clientId, refreshToken } = await completeAuthFlow();

      const res = await testClient.post('/token').type('form').send({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: clientId,
      });
      expect(res.status).toBe(200);
      expect(res.body.access_token).toBeTruthy();
      // Rotation: a new refresh token is issued.
      expect(res.body.refresh_token).toBeTruthy();
      expect(res.body.refresh_token).not.toBe(refreshToken);

      const payload = verifyOauthAccessToken(res.body.access_token);
      expect(payload?.sub).toBeTruthy();
    });

    test('an expired refresh token is rejected and deleted from the store', async () => {
      const { clientId, refreshToken } = await completeAuthFlow();

      const row = await db.OauthRefreshToken.findOne({
        where: { clientId },
        order: [['id', 'DESC']],
      });
      expect(row).not.toBeNull();
      await row!.update({ expiresAt: new Date(Date.now() - 1000) });

      const res = await testClient.post('/token').type('form').send({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: clientId,
      });
      // The OAuth2 library rejects an expired refresh token with the
      // standard invalid_grant error (400).
      expect(res.status).toBe(400);

      const afterRow = await db.OauthRefreshToken.findOne({
        where: { id: row!.id as number },
      });
      expect(afterRow).toBeNull();
    });

    test('a refresh narrowed to a scope set without the project is refused, and the token stays usable', async () => {
      const { clientId, refreshToken } = await completeAuthFlow();

      const narrowed = await testClient.post('/token').type('form').send({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: clientId,
        scope: 'mcp:access',
      });
      expect(narrowed.status).toBe(400);
      expect(narrowed.body.error).toBe('invalid_grant');

      const retry = await testClient.post('/token').type('form').send({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: clientId,
      });
      expect(retry.status).toBe(200);
      expect(verifyOauthAccessToken(retry.body.access_token)?.prj).toBe(
        projectId
      );
    });

    test('a refresh narrowed to a scope set keeping the project carries it', async () => {
      const { clientId, refreshToken } = await completeAuthFlow();

      const res = await testClient
        .post('/token')
        .type('form')
        .send({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: clientId,
          scope: `mcp:access prj:${projectId}`,
        });
      expect(res.status).toBe(200);
      const payload = verifyOauthAccessToken(res.body.access_token);
      expect(payload?.prj).toBe(projectId);
      expect(payload?.scope).toBe(`mcp:access prj:${projectId}`);
    });

    test('replayed refresh token is rejected (reuse detection)', async () => {
      const { clientId, refreshToken } = await completeAuthFlow();

      // Use the refresh token once to rotate it.
      const first = await testClient.post('/token').type('form').send({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: clientId,
      });
      expect(first.status).toBe(200);

      // Presenting the same (now-consumed) token again must be rejected.
      const second = await testClient.post('/token').type('form').send({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: clientId,
      });
      expect([400, 401]).toContain(second.status);
    });
  });

  // ── consent is enforced at request time (not just carried in the token) ─────
  describe('access token consent enforcement', () => {
    const issueAccessToken = async (selection: unknown): Promise<string> => {
      const reg = await testClient.post('/register').send({
        redirect_uris: [REDIRECT_URI],
        token_endpoint_auth_method: 'none',
      });
      const clientId = reg.body.client_id as string;
      const { verifier, challenge } = pkce();

      const decision = await authenticatedTestClient(adminToken)
        .post('/api/v1/oauth/consent')
        .send({
          project_id: projectId,
          selection,
          authorize_query: await consentScreenQuery(clientId, challenge),
        });

      const authorize = await testClient.get(decision.body.authorize_url);
      const code = new URL(
        authorize.headers.location as string
      ).searchParams.get('code');

      const token = await testClient.post('/token').type('form').send({
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT_URI,
        client_id: clientId,
        code_verifier: verifier,
      });
      return token.body.access_token as string;
    };

    test('module-scoped consent denies actions outside the consented module', async () => {
      // Token consents only to the `agents` module; reading the project itself
      // is an action outside that module and must be denied — even though the
      // subject is an admin (whose JWT would otherwise have full access).
      const accessToken = await issueAccessToken({
        kind: 'modules',
        modules: ['agents'],
      });

      const res = await authenticatedTestClient(accessToken).get(
        `/api/v1/projects/${projectId}`
      );
      expect(res.status).toBe(403);
    });

    test('all-permissions consent allows access within the consented project', async () => {
      const accessToken = await issueAccessToken({ kind: 'all' });

      const res = await authenticatedTestClient(accessToken).get(
        `/api/v1/projects/${projectId}`
      );
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(projectId);
    });

    test('consent cannot reach beyond the consented project', async () => {
      const other = await authenticatedTestClient(adminToken)
        .post('/api/v1/projects')
        .send({ name: 'oauth-other-project' });

      const accessToken = await issueAccessToken({ kind: 'all' });

      const res = await authenticatedTestClient(accessToken).get(
        `/api/v1/projects/${other.body.id}`
      );
      expect(res.status).toBe(403);
    });
  });

  // ── the owning user's policies are the ceiling, even via OAuth ──────────────
  describe('access token cannot exceed the owning user (user ceiling)', () => {
    let fileId: string;
    let readOnlyOauthToken: string;

    beforeAll(async () => {
      // A non-admin user whose own policies permit reading files but not
      // deleting them.
      const userRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/users')
        .send({ username: 'oauthceiling', password: 'supersecret' });
      const userPublicId = userRes.body.id;

      const policyRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [{ effect: 'Allow', action: ['files:GetFile'] }],
          },
        });

      await authenticatedTestClient(adminToken)
        .put(`/api/v1/users/${userPublicId}/policies`)
        .send({ policy_ids: [policyRes.body.id] });

      const fileRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/files')
        .send({ project_id: projectId, filename: 'ceiling.txt' });
      fileId = fileRes.body.id;

      // An OAuth token for that user consenting to ALL permissions (`*`). The
      // broad consent must not let the token exceed the user's read-only ceiling.
      readOnlyOauthToken = signToken({
        typ: 'oauth',
        claims: {
          sub: userPublicId,
          publicId: userPublicId,
          role: 'user',
          scope: `* mcp:access prj:${projectId}`,
          prj: projectId,
        },
        expiresInSeconds: 3600,
      });
    });

    test('an all-permissions token can still do what the user is allowed (read)', async () => {
      const res = await authenticatedTestClient(readOnlyOauthToken).get(
        `/api/v1/files/${fileId}`
      );
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(fileId);
    });

    test('an all-permissions token cannot do what the user is denied (delete)', async () => {
      const res = await authenticatedTestClient(readOnlyOauthToken).delete(
        `/api/v1/files/${fileId}`
      );
      expect(res.status).toBe(403);
    });

    test('a token carrying a scope claim but no project is refused', async () => {
      const userPublicId = decodeJwtClaims(readOnlyOauthToken).sub;
      const projectlessToken = signToken({
        typ: 'oauth',
        claims: {
          sub: userPublicId,
          publicId: userPublicId,
          role: 'user',
          scope: '* mcp:access',
        },
        expiresInSeconds: 3600,
      });

      const res = await authenticatedTestClient(projectlessToken).get(
        `/api/v1/files/${fileId}`
      );
      expect(res.status).toBe(401);
    });

    test('a project-scoped token with no scope claim grants nothing', async () => {
      const userPublicId = decodeJwtClaims(readOnlyOauthToken).sub;
      const unscopedToken = signToken({
        typ: 'oauth',
        claims: {
          sub: userPublicId,
          publicId: userPublicId,
          role: 'user',
          prj: projectId,
        },
        expiresInSeconds: 3600,
      });

      const res = await authenticatedTestClient(unscopedToken).get(
        `/api/v1/files/${fileId}`
      );
      expect(res.status).toBe(403);
    });
  });
});

describe('OAuth single use and approver binding', () => {
  let adminToken: string;
  let otherUserToken: string;
  let projectId: string;

  beforeAll(async () => {
    await testClient
      .post('/api/v1/users/bootstrap')
      .send({ username: 'oauthadmin', password: 'supersecret' });
    adminToken = await loginAs('oauthadmin', 'supersecret');

    await authenticatedTestClient(adminToken)
      .post('/api/v1/users')
      .send({ username: 'oauth-other', password: 'otherpass', role: 'admin' });
    otherUserToken = await loginAs('oauth-other', 'otherpass');

    const project = await authenticatedTestClient(adminToken)
      .post('/api/v1/projects')
      .send({ name: 'oauth-binding-project' });
    projectId = project.body.id;
  });

  const approve = (token: string, consentQuery: string) => {
    return authenticatedTestClient(token)
      .post('/api/v1/oauth/consent')
      .send({
        project_id: projectId,
        selection: { kind: 'all' },
        authorize_query: consentQuery,
      });
  };

  /** The approver's `authorize_url` with the resume secret taken out. */
  const withoutResumeSecret = (authorizeUrl: string): string => {
    const url = new URL(authorizeUrl, 'http://server');
    url.searchParams.delete('consent_resume');
    return `${url.pathname}${url.search}`;
  };

  /** A fresh client's refresh token, so each one has its own owner chain. */
  const issueRefreshToken = async () => {
    const clientId = await registerPublicClient();
    const { verifier, challenge } = pkce();
    const decision = await approve(
      adminToken,
      await consentScreenQuery(clientId, challenge)
    );
    const authorize = await testClient.get(decision.body.authorize_url);
    const code = new URL(authorize.headers.location as string).searchParams.get(
      'code'
    );
    const issued = await testClient.post('/token').type('form').send({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
      client_id: clientId,
      code_verifier: verifier,
    });
    expect(issued.status).toBe(200);
    return { clientId, refreshToken: issued.body.refresh_token as string };
  };

  describe('POST /token authorization_code', () => {
    test('concurrent redemptions of one code: exactly one succeeds', async () => {
      for (let round = 0; round < 5; round += 1) {
        const clientId = await registerPublicClient();
        const { verifier, challenge } = pkce();
        const decision = await approve(
          adminToken,
          await consentScreenQuery(clientId, challenge)
        );
        const authorize = await testClient.get(decision.body.authorize_url);
        const code = new URL(
          authorize.headers.location as string
        ).searchParams.get('code');
        const results = await Promise.all(
          Array.from({ length: 4 }, () => {
            return testClient.post('/token').type('form').send({
              grant_type: 'authorization_code',
              code,
              redirect_uri: REDIRECT_URI,
              client_id: clientId,
              code_verifier: verifier,
            });
          })
        );

        const outcomes = results
          .map((r) => {
            return r.status === 200 ? 'issued' : `${r.status} ${r.body.error}`;
          })
          .sort();
        expect(outcomes).toEqual([
          '400 invalid_grant',
          '400 invalid_grant',
          '400 invalid_grant',
          'issued',
        ]);
      }
    });
  });

  describe('POST /token refresh_token', () => {
    // The race needs both requests to read the token before either writes,
    // which one burst does not always produce; several bursts make it certain.
    test('concurrent refreshes with one token: exactly one succeeds', async () => {
      for (let round = 0; round < 10; round += 1) {
        const { clientId, refreshToken } = await issueRefreshToken();
        const results = await Promise.all(
          Array.from({ length: 8 }, () => {
            return testClient.post('/token').type('form').send({
              grant_type: 'refresh_token',
              refresh_token: refreshToken,
              client_id: clientId,
            });
          })
        );

        const outcomes = results
          .map((r) => {
            return r.status === 200 ? 'issued' : `${r.status} ${r.body.error}`;
          })
          .sort();
        expect(outcomes).toEqual([
          '400 invalid_grant',
          '400 invalid_grant',
          '400 invalid_grant',
          '400 invalid_grant',
          '400 invalid_grant',
          '400 invalid_grant',
          '400 invalid_grant',
          'issued',
        ]);
      }
    });
  });

  describe('GET /authorize after a consent', () => {
    test("a request without the approver's resume secret is sent back to consent and gets no code", async () => {
      const clientId = await registerPublicClient();
      const { challenge } = pkce();
      const decision = await approve(
        adminToken,
        await consentScreenQuery(clientId, challenge)
      );
      expect(decision.status).toBe(200);

      const replay = await testClient.get(
        withoutResumeSecret(decision.body.authorize_url)
      );
      expect(replay.status).toBe(302);
      expect(replay.headers.location).toContain('/app/oauth/consent');
      expect(replay.headers.location).not.toContain('code=');

      const approver = await testClient.get(decision.body.authorize_url);
      expect(approver.status).toBe(302);
      const location = new URL(approver.headers.location as string);
      expect(`${location.origin}${location.pathname}`).toBe(REDIRECT_URI);
      expect(location.searchParams.get('code')).toBeTruthy();
      expect(location.searchParams.get('state')).toBe('state-123');
    });

    test("the approver's resume URL redeems once", async () => {
      const clientId = await registerPublicClient();
      const { challenge } = pkce();
      const decision = await approve(
        adminToken,
        await consentScreenQuery(clientId, challenge)
      );

      const first = await testClient.get(decision.body.authorize_url);
      expect(first.headers.location).toContain('code=');

      const second = await testClient.get(decision.body.authorize_url);
      expect(second.status).toBe(302);
      expect(second.headers.location).toContain('/app/oauth/consent');
    });
  });

  describe('POST /api/v1/oauth/consent on an approved request', () => {
    test('another session cannot approve it again, and the code goes to the first approver', async () => {
      const clientId = await registerPublicClient();
      const { verifier, challenge } = pkce();
      const consentQuery = await consentScreenQuery(clientId, challenge);

      const first = await approve(adminToken, consentQuery);
      expect(first.status).toBe(200);

      const second = await approve(otherUserToken, consentQuery);
      expect(second.status).toBe(404);
      expect(second.body.error.code).toBe('RESOURCE_NOT_FOUND');
      expect(second.body.authorize_url).toBeUndefined();

      const authorize = await testClient.get(first.body.authorize_url);
      const code = new URL(
        authorize.headers.location as string
      ).searchParams.get('code');
      const token = await testClient.post('/token').type('form').send({
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT_URI,
        client_id: clientId,
        code_verifier: verifier,
      });
      expect(token.status).toBe(200);
      const adminPublicId = (
        await authenticatedTestClient(adminToken).get('/api/v1/users/me')
      ).body.id;
      expect(verifyOauthAccessToken(token.body.access_token)?.sub).toBe(
        adminPublicId
      );
    });
  });
});

/**
 * RFC 8414 discovery. The flow above is only reachable by a client that can
 * *find* it, and an OAuth-aware MCP client finds it exactly one way: by
 * fetching this document and reading the endpoints out of it. Nothing else in
 * this file would notice if the metadata stopped being served — the tests drive
 * `/authorize` and `/token` by their known paths — so the discovery contract is
 * pinned here on its own.
 */
describe('GET /.well-known/oauth-authorization-server (RFC 8414)', () => {
  test('advertises the endpoints and capabilities of the authorization server', async () => {
    const res = await testClient.get('/.well-known/oauth-authorization-server');

    expect(res.status).toBe(200);
    expect(typeof res.body.issuer).toBe('string');
    expect(res.body.authorization_endpoint).toBe(
      `${res.body.issuer}/authorize`
    );
    expect(res.body.token_endpoint).toBe(`${res.body.issuer}/token`);
    // Dynamic Client Registration (RFC 7591) is what lets an MCP client
    // onboard itself with no operator step — the self-serve half of the flow.
    expect(res.body.registration_endpoint).toBe(`${res.body.issuer}/register`);
    expect(res.body.response_types_supported).toContain('code');
    expect(res.body.grant_types_supported).toEqual(
      expect.arrayContaining(['authorization_code', 'refresh_token'])
    );
    // PKCE is mandatory in OAuth 2.1; `plain` must not be offered.
    expect(res.body.code_challenge_methods_supported).toEqual(['S256']);
    expect(res.body.scopes_supported).toContain('mcp:access');
  });

  test('is reachable without a credential', async () => {
    // Discovery precedes authentication by definition: a client that needed a
    // token to learn where to get a token could never start.
    const res = await testClient.get('/.well-known/oauth-authorization-server');

    expect(res.status).toBe(200);
  });
});
