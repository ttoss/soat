import crypto from 'node:crypto';

import {
  type AgentToolTurn,
  startAgentToolTurn,
} from '../../fixtures/agentToolTurn';
import { testGrant } from '../../fixtures/bootstrap';
import { createPlaybookCase } from '../../fixtures/playbookCase';
import { authenticatedTestClient, testClient } from '../../testClient';

/**
 * An `http` tool with `execute.auth.type: actor_token` sends a JWT the
 * project's actor issuer signs for the call's actor. Verified here the way the
 * tenant's API would: against the issuer's JWKS, by `iss` and `aud`.
 */

type Jwk = crypto.webcrypto.JsonWebKey & { kid?: string };

const decodeSegment = (segment: string): Record<string, unknown> => {
  return JSON.parse(Buffer.from(segment, 'base64url').toString('utf-8'));
};

const verify = (args: { token: string; keys: Jwk[] }) => {
  const [header, payload, signature] = args.token.split('.');
  const protectedHeader = decodeSegment(header);
  const jwk = args.keys.find((key) => {
    return key.kid === protectedHeader.kid;
  });
  if (!jwk) throw new Error('no published key for the token');
  const valid = crypto.verify(
    null,
    Buffer.from(`${header}.${payload}`),
    crypto.createPublicKey({
      key: jwk as crypto.JsonWebKeyInput['key'],
      format: 'jwk',
    }),
    Buffer.from(signature, 'base64url')
  );
  return { valid, claims: decodeSegment(payload) };
};

const bearerOf = (headers: Record<string, unknown>): string => {
  const value = headers.authorization;
  if (typeof value !== 'string') throw new Error('no Authorization header');
  return value.replace(/^Bearer /, '');
};

describe('actor issuer and execute.auth actor_token', () => {
  let turn: AgentToolTurn;
  let privateKeyPem: string;
  const savedKey = process.env.TOOL_ASSERTION_PRIVATE_KEY;

  const createActor = async (externalId?: string): Promise<string> => {
    const res = await turn
      .api()
      .post('/api/v1/actors')
      .send({
        project_id: turn.projectId,
        name: turn.unique('actor'),
        ...(externalId ? { external_id: externalId } : {}),
      });
    expect(res.status).toBe(201);
    return res.body.id;
  };

  const targetOrigin = () => {
    return new URL(turn.target.baseUrl).origin;
  };

  const actorTokenTool = async () => {
    const name = turn.unique('whoami');
    const tool = await turn.createTool({
      name,
      execute: {
        url: `${turn.target.baseUrl}/${name}`,
        method: 'POST',
        auth: { type: 'actor_token', audience: targetOrigin() },
      },
    });
    return { ...tool, path: `/${name}` };
  };

  const issuer = async () => {
    const res = await turn
      .api()
      .get('/api/v1/actor-issuer')
      .query({ project_id: turn.projectId });
    expect(res.status).toBe(200);
    return res.body;
  };

  beforeAll(async () => {
    privateKeyPem = crypto
      .generateKeyPairSync('ed25519')
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString();
    turn = await startAgentToolTurn({ prefix: 'actortoken' });
  });

  beforeEach(() => {
    process.env.TOOL_ASSERTION_PRIVATE_KEY = privateKeyPem;
    turn.target.reset();
  });

  afterAll(async () => {
    if (savedKey === undefined) delete process.env.TOOL_ASSERTION_PRIVATE_KEY;
    else process.env.TOOL_ASSERTION_PRIVATE_KEY = savedKey;
    await turn.close();
  });

  describe('GET /api/v1/actor-issuer', () => {
    test("names the project's own issuer, its JWKS and the token lifetimes", async () => {
      const body = await issuer();

      expect(body).toEqual({
        project_id: turn.projectId,
        issuer: expect.stringMatching(
          new RegExp(`/actor-issuers/${turn.projectId}$`)
        ),
        jwks_uri: expect.stringMatching(
          new RegExp(
            `/actor-issuers/${turn.projectId}/\\.well-known/jwks\\.json$`
          )
        ),
        access_token_ttl_seconds: 600,
        refresh_token_ttl_seconds: 2592000,
      });
    });

    test('401 without a credential', async () => {
      const res = await testClient
        .get('/api/v1/actor-issuer')
        .query({ project_id: turn.projectId });

      expect(res.status).toBe(401);
    });

    test('403 for a principal holding no actors:GetActorIssuer', async () => {
      const outsider = await authenticatedTestClient(turn.adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [
              {
                effect: 'Allow',
                action: ['actors:ListActors'],
                resource: ['*'],
              },
            ],
          },
        });
      expect(outsider.status).toBe(201);
      const key = await authenticatedTestClient(turn.adminToken)
        .post('/api/v1/api-keys')
        .send({
          name: turn.unique('key'),
          project_id: turn.projectId,
          policy_ids: [outsider.body.id],
        });
      expect(key.status).toBe(201);

      const res = await authenticatedTestClient(key.body.key)
        .get('/api/v1/actor-issuer')
        .query({ project_id: turn.projectId });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    test("a project key without project_id reads its own project's issuer", async () => {
      const allowed = await authenticatedTestClient(turn.adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [
              {
                effect: 'Allow',
                action: ['actors:GetActorIssuer'],
                resource: ['*'],
              },
            ],
          },
        });
      expect(allowed.status).toBe(201);
      const key = await authenticatedTestClient(turn.adminToken)
        .post('/api/v1/api-keys')
        .send({
          name: turn.unique('key'),
          project_id: turn.projectId,
          policy_ids: [allowed.body.id],
        });
      expect(key.status).toBe(201);

      const res = await authenticatedTestClient(key.body.key).get(
        '/api/v1/actor-issuer'
      );

      expect(res.status).toBe(200);
      expect(res.body.project_id).toBe(turn.projectId);
    });
  });

  describe('the issuer documents, unauthenticated', () => {
    test('serves the JWKS and the discovery document under the issuer', async () => {
      const { issuer: iss, jwks_uri: jwksUri } = await issuer();
      const path = new URL(iss).pathname;

      const discovery = await testClient.get(
        `${path}/.well-known/openid-configuration`
      );
      const jwks = await testClient.get(new URL(jwksUri).pathname);

      expect(discovery.status).toBe(200);
      expect(discovery.body.issuer).toBe(iss);
      expect(discovery.body.jwks_uri).toBe(jwksUri);
      expect(jwks.status).toBe(200);
      expect(jwks.body.keys).toHaveLength(1);
      expect(jwks.body.keys[0].d).toBeUndefined();
    });

    test('serves both under the API route, by project_id', async () => {
      const { issuer: iss, jwks_uri: jwksUri } = await issuer();

      const discovery = await testClient
        .get('/api/v1/actor-issuer/.well-known/openid-configuration')
        .query({ project_id: turn.projectId });
      const jwks = await testClient
        .get('/api/v1/actor-issuer/.well-known/jwks.json')
        .query({ project_id: turn.projectId });

      expect(discovery.status).toBe(200);
      expect(discovery.headers['cache-control']).toBe('public, max-age=300');
      expect(discovery.body.issuer).toBe(iss);
      expect(discovery.body.jwks_uri).toBe(jwksUri);
      expect(jwks.status).toBe(200);
      expect(jwks.body.keys).toHaveLength(1);
      expect(jwks.body.keys[0].d).toBeUndefined();
    });

    test.each(['jwks.json', 'openid-configuration'])(
      'the API route %s answers 400 without a project id',
      async (document) => {
        const res = await testClient.get(
          `/api/v1/actor-issuer/.well-known/${document}`
        );

        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_FAILED');
      }
    );

    test('404 for a path segment that is no project id', async () => {
      const res = await testClient.get(
        '/actor-issuers/not-a-project/.well-known/jwks.json'
      );

      expect(res.status).toBe(404);
    });
  });

  describe('ACTOR_ISSUER_URL_TEMPLATE', () => {
    const TEMPLATE =
      'https://gateway.example.com/v1/projects/{project_id}/actor-issuer';
    const savedTemplate = process.env.ACTOR_ISSUER_URL_TEMPLATE;

    beforeEach(() => {
      process.env.ACTOR_ISSUER_URL_TEMPLATE = TEMPLATE;
    });

    afterEach(() => {
      if (savedTemplate === undefined) {
        delete process.env.ACTOR_ISSUER_URL_TEMPLATE;
      } else {
        process.env.ACTOR_ISSUER_URL_TEMPLATE = savedTemplate;
      }
    });

    const expectedIssuer = () => {
      return TEMPLATE.replace('{project_id}', turn.projectId);
    };

    test('names the issuer and its JWKS from the template', async () => {
      const body = await issuer();

      expect(body.issuer).toBe(expectedIssuer());
      expect(body.jwks_uri).toBe(`${expectedIssuer()}/.well-known/jwks.json`);
    });

    test('the discovery document carries the templated issuer', async () => {
      const res = await testClient
        .get('/api/v1/actor-issuer/.well-known/openid-configuration')
        .query({ project_id: turn.projectId });

      expect(res.status).toBe(200);
      expect(res.body.issuer).toBe(expectedIssuer());
      expect(res.body.jwks_uri).toBe(
        `${expectedIssuer()}/.well-known/jwks.json`
      );
    });

    test("a minted token's iss is the templated issuer", async () => {
      const actorId = await createActor();
      const tool = await actorTokenTool();

      const res = await turn
        .api()
        .post(`/api/v1/tools/${tool.id}/call`)
        .send({ input: { amount: 1 }, actor_id: actorId });

      expect(res.status).toBe(200);
      const [request] = turn.target.requestsAt(tool.path);
      const token = bearerOf(request.headers);
      expect(decodeSegment(token.split('.')[1]).iss).toBe(expectedIssuer());
    });
  });

  describe('POST /api/v1/tools — actor_token', () => {
    test('400 when the audience is not the origin of execute.url', async () => {
      const res = await turn
        .api()
        .post('/api/v1/tools')
        .send({
          project_id: turn.projectId,
          name: turn.unique('foreign'),
          type: 'http',
          execute: {
            url: `${turn.target.baseUrl}/x`,
            auth: {
              type: 'actor_token',
              audience: 'https://elsewhere.example',
            },
          },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.message).toMatch(/audience/);
    });

    test('400 when the audience carries a path', async () => {
      const res = await turn
        .api()
        .post('/api/v1/tools')
        .send({
          project_id: turn.projectId,
          name: turn.unique('pathed'),
          type: 'http',
          execute: {
            url: `${turn.target.baseUrl}/x`,
            auth: { type: 'actor_token', audience: `${targetOrigin()}/x` },
          },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('POST /api/v1/tools/:tool_id/call — actor_token', () => {
    test('sends a bearer that verifies against the issuer JWKS and names the actor', async () => {
      const actorId = await createActor('user-77');
      const tool = await actorTokenTool();
      const { issuer: iss, jwks_uri: jwksUri } = await issuer();

      const res = await turn
        .api()
        .post(`/api/v1/tools/${tool.id}/call`)
        .send({ input: { amount: 1 }, actor_id: actorId });

      expect(res.status).toBe(200);
      const [request] = turn.target.requestsAt(tool.path);
      const jwks = await testClient.get(new URL(jwksUri).pathname);
      const { valid, claims } = verify({
        token: bearerOf(request.headers),
        keys: jwks.body.keys,
      });
      expect(valid).toBe(true);
      expect(claims).toEqual({
        iss,
        sub: actorId,
        aud: targetOrigin(),
        external_id: 'user-77',
        typ: 'actor',
        jti: expect.any(String),
        iat: expect.any(Number),
        exp: expect.any(Number),
      });
      expect((claims.exp as number) - (claims.iat as number)).toBe(600);
    });

    test('a call with no actor fails TOOL_AUTH_FAILED and sends nothing', async () => {
      const tool = await actorTokenTool();

      const res = await turn
        .api()
        .post(`/api/v1/tools/${tool.id}/call`)
        .send({ input: { amount: 1 } });

      expect(res.status).toBe(502);
      expect(res.body.error.code).toBe('TOOL_AUTH_FAILED');
      expect(res.body.error.meta.reason).toBe('actor_required');
      expect(turn.target.requestsAt(tool.path)).toHaveLength(0);
    });

    test('a deployment with no signing key answers 503 ACTOR_ISSUER_NOT_CONFIGURED', async () => {
      const actorId = await createActor();
      const tool = await actorTokenTool();
      delete process.env.TOOL_ASSERTION_PRIVATE_KEY;

      const res = await turn
        .api()
        .post(`/api/v1/tools/${tool.id}/call`)
        .send({ input: { amount: 1 }, actor_id: actorId });

      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('ACTOR_ISSUER_NOT_CONFIGURED');
      expect(turn.target.requestsAt(tool.path)).toHaveLength(0);
    });

    test("a session turn's actor is the token's subject", async () => {
      const actorId = await createActor();
      const tool = await actorTokenTool();
      const agentId = await turn.createAgent({
        tool_bindings: [{ tool_id: tool.id }],
      });
      const session = await turn
        .api()
        .post('/api/v1/sessions')
        .send({ agent_id: agentId, actor_id: actorId });
      expect(session.status).toBe(201);
      const message = await turn
        .api()
        .post(`/api/v1/sessions/${session.body.id}/messages`)
        .send({
          message: JSON.stringify({
            calls: [{ name: tool.name, args: { amount: 2 } }],
          }),
        });
      expect(message.status).toBe(201);

      const generated = await turn
        .api()
        .post(`/api/v1/sessions/${session.body.id}/generate?wait=true`)
        .send({});

      expect(generated.status).toBe(200);
      const [request] = turn.target.requestsAt(tool.path);
      const token = bearerOf(request.headers);
      expect(decodeSegment(token.split('.')[1]).sub).toBe(actorId);
    });
  });
  describe("a playbook case's tool node — actor_token", () => {
    /** A case of a playbook whose one node calls `toolId` with no input. */
    const caseRunning = async (args: { toolId: string; actorId?: string }) => {
      const playbook = await turn
        .api()
        .post('/api/v1/playbooks')
        .send({
          policy_ids: await testGrant({ token: turn.adminToken }),
          project_id: turn.projectId,
          name: turn.unique('actor-node'),
          definition: {
            nodes: [
              {
                id: 'call',
                title: 'Call',
                kind: 'execute',
                final: true,
                inputs: [],
                executor: { type: 'tool', id: args.toolId },
              },
            ],
          },
        });
      expect(playbook.status).toBe(201);
      const created = await createPlaybookCase({
        client: turn.api(),
        playbookId: playbook.body.id,
        body: {
          subject: turn.unique('subject'),
          ...(args.actorId ? { actor_id: args.actorId } : {}),
        },
      });
      expect(created.status).toBe(201);
      return created.body.id as string;
    };

    const executionOf = async (caseId: string) => {
      const res = await turn
        .api()
        .get(`/api/v1/playbook-cases/${caseId}/executions`);
      expect(res.status).toBe(200);
      return res.body.data[0];
    };

    test("the case's actor is the token's subject", async () => {
      const actorId = await createActor('case-owner');
      const tool = await actorTokenTool();

      const caseId = await caseRunning({ toolId: tool.id, actorId });

      const execution = await executionOf(caseId);
      expect({ status: execution.status, error: execution.error }).toEqual({
        status: 'completed',
        error: null,
      });
      const [request] = turn.target.requestsAt(tool.path);
      const claims = decodeSegment(bearerOf(request.headers).split('.')[1]);
      expect(claims).toMatchObject({
        sub: actorId,
        external_id: 'case-owner',
      });
    });

    test('a case with no actor fails TOOL_AUTH_FAILED and sends nothing', async () => {
      const tool = await actorTokenTool();

      const caseId = await caseRunning({ toolId: tool.id });

      const execution = await executionOf(caseId);
      expect(execution.status).toBe('failed');
      expect(execution.error.code).toBe('TOOL_AUTH_FAILED');
      expect(turn.target.requestsAt(tool.path)).toHaveLength(0);
    });
  });
});
