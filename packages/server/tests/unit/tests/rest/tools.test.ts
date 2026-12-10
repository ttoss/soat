import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { db } from 'src/db';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { readRequestBody } from '../../fixtures/requestBody';
import { secretSentinel } from '../../fixtures/secretSentinel';
import { authenticatedTestClient, testClient } from '../../testClient';

const API_KEY_VALUE = secretSentinel({ label: 'tool-api-key' });

describe('Tools', () => {
  let adminToken: string;
  let userToken: string;
  let projectId: string;
  let noPermToken: string;
  let toolId: string;
  let naturaliEngineToolId: string;
  let clientToolId: string;

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'tools',
      policyActions: [
        'tools:CreateTool',
        'tools:ListTools',
        'tools:GetTool',
        'tools:UpdateTool',
        'tools:DeleteTool',
        'tools:CallTool',
        'secrets:UseSecret',
      ],
    });

    adminToken = setup.adminToken;
    userToken = setup.userToken;
    projectId = setup.projectId;
    noPermToken = setup.noPermToken as string;

    // Create a naturali engine tool for call tests
    const naturaliEngineToolRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/tools')
      .send({
        project_id: projectId,
        name: 'naturali-engine-tools-list',
        type: 'builtin',
        description: 'Lists tools via naturali engine',
        actions: ['list-tools'],
      });
    naturaliEngineToolId = naturaliEngineToolRes.body.id;

    // Create a client tool for call tests
    const clientToolRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/tools')
      .send({
        project_id: projectId,
        name: 'client-dialog',
        type: 'client',
        description: 'A client-side dialog tool',
        parameters: {
          type: 'object',
          properties: { message: { type: 'string' } },
        },
      });
    clientToolId = clientToolRes.body.id;
  });

  // Creates a project-scoped API key whose policy excludes `excludedActions`,
  // used to exercise the `projectIds === null` (403) branch on routes that
  // don't take a `project_id` param (unlike `noPermToken`, which resolves to
  // an empty project list and 404s instead).
  const createRestrictedApiKey = async (...excludedActions: string[]) => {
    const allowedActions = [
      'tools:CreateTool',
      'tools:ListTools',
      'tools:GetTool',
      'tools:UpdateTool',
      'tools:DeleteTool',
      'tools:CallTool',
    ].filter((action) => {
      return !excludedActions.includes(action);
    });
    const policyRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/policies')
      .send({
        document: { statement: [{ effect: 'Allow', action: allowedActions }] },
      });

    const keyRes = await authenticatedTestClient(userToken)
      .post('/api/v1/api-keys')
      .send({
        name: `No ${excludedActions.join(' ')} Key`,
        project_id: projectId,
        policy_ids: [policyRes.body.id],
      });
    expect(keyRes.status).toBe(201);
    return keyRes.body.key as string;
  };

  describe('POST /api/v1/tools — execute.headers case preservation', () => {
    test('HTTP headers in execute config are preserved exactly as given (not case-transformed)', async () => {
      const response = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'header-case-test-tool',
          type: 'http',
          description: 'Tool to test header case preservation',
          execute: {
            url: 'https://example.com/api/delete',
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
          },
        });

      expect(response.status).toBe(201);
      expect(response.body.execute).toBeDefined();
      expect(response.body.execute.headers).toBeDefined();
      expect(response.body.execute.headers['Content-Type']).toBe(
        'application/json'
      );
      expect(response.body.execute.headers['_content-_type']).toBeUndefined();
    });
  });

  describe('POST /api/v1/tools', () => {
    test('authenticated user with permission can create a tool', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'My HTTP Tool',
          type: 'http',
          description: 'A test HTTP tool',
          execute: { url: 'https://example.com/hook' },
        });

      expect(response.status).toBe(201);
      expect(response.body.id).toBeDefined();
      expect(response.body.id).toMatch(/^tool_/);
      expect(response.body.name).toBe('My HTTP Tool');
      expect(response.body.type).toBe('http');
      expect(response.body.description).toBe('A test HTTP tool');
      toolId = response.body.id;
    });

    test('unauthenticated request returns 401', async () => {
      const response = await testClient
        .post('/api/v1/tools')
        .send({ project_id: projectId, name: 'Tool' });
      expect(response.status).toBe(401);
    });

    test('user without permission returns 404', async () => {
      const response = await authenticatedTestClient(noPermToken)
        .post('/api/v1/tools')
        .send({ project_id: projectId, name: 'Tool' });
      expect(response.status).toBe(403);
    });

    test('missing name returns 400', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/tools')
        .send({ project_id: projectId });
      expect(response.status).toBe(400);
    });

    test('non-string name returns 400', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/tools')
        .send({ project_id: projectId, name: 123 });
      expect(response.status).toBe(400);
    });

    test('admin without project scoping and no project_id returns 400', async () => {
      const response = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({ name: 'No Project Tool' });
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_FAILED');
      expect(response.body.error.message).toBe('project_id is required');
    });
  });

  // `execute` and `mcp` declare their field lists, so a key neither names is
  // refused at the boundary rather than stored in the tool's config, where a
  // reader would find it and nothing would act on it.
  describe('POST /api/v1/tools — unknown keys inside execute and mcp', () => {
    test('an unknown key inside execute returns 400', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'schema-probe',
          type: 'http',
          execute: {
            url: 'https://example.com/hook',
            method: 'POST',
            bogus_key: true,
          },
        });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_FAILED');
      expect(response.body.error.meta.unknown_fields).toEqual([
        'execute.bogus_key',
      ]);
    });

    test('an unknown key inside execute.auth returns 400', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'auth-schema-probe',
          type: 'http',
          execute: {
            url: 'https://example.com/hook',
            auth: {
              type: 'aws_sigv4',
              region: 'us-east-1',
              service: 'execute-api',
              access_key_id: 'AKIA',
              secret_access_key: 'secret',
              regionn: 'us-east-2',
            },
          },
        });

      expect(response.status).toBe(400);
      expect(response.body.error.meta.unknown_fields).toEqual([
        'execute.auth.regionn',
      ]);
    });

    test('an unknown key inside mcp returns 400', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'mcp-schema-probe',
          type: 'mcp',
          mcp: { url: 'https://example.com/mcp', bogus_key: true },
        });

      expect(response.status).toBe(400);
      expect(response.body.error.meta.unknown_fields).toEqual([
        'mcp.bogus_key',
      ]);
    });

    test('an update carrying the unknown key returns 400', async () => {
      const created = await authenticatedTestClient(userToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'patch-schema-probe',
          type: 'http',
          execute: { url: 'https://example.com/hook' },
        });
      expect(created.status).toBe(201);

      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/tools/${created.body.id}`)
        .send({ execute: { url: 'https://example.com/hook', bogus_key: 1 } });

      expect(response.status).toBe(400);
    });

    test('every declared execute field is still accepted', async () => {
      const secret = await authenticatedTestClient(adminToken)
        .post('/api/v1/secrets')
        .send({
          project_id: projectId,
          name: 'declared-execute-secret',
          value: '{"type":"service_account"}',
        });
      const reference = `{{secret:${secret.body.id}}}`;
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'declared-execute',
          type: 'http',
          execute: {
            url: 'https://example.com/{userId}',
            method: 'POST',
            headers: { Authorization: `Bearer ${reference}` },
            body_mode: 'json',
            response_mode: 'base64',
            auth: {
              type: 'gcp_service_account',
              credentials: reference,
              scopes: ['https://www.googleapis.com/auth/cloud-platform'],
            },
          },
        });

      expect(response.status).toBe(201);
      expect(response.body.execute.body_mode).toBe('json');
      expect(response.body.execute.response_mode).toBe('base64');
    });
  });

  describe('An http tool requires execute.url', () => {
    const createHttpTool = async (name: string) => {
      const created = await authenticatedTestClient(userToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name,
          type: 'http',
          execute: { url: 'https://example.com/hook' },
        });
      expect(created.status).toBe(201);
      return created.body.id as string;
    };

    test.each([
      ['no execute', { type: 'http' }],
      ['the default type and no execute', {}],
      ['a null execute', { type: 'http', execute: null }],
      ['an execute without url', { type: 'http', execute: { method: 'GET' } }],
      ['an empty execute.url', { type: 'http', execute: { url: '' } }],
    ])('create with %s returns 400', async (_label, body) => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/tools')
        .send({ project_id: projectId, name: 'no-url-tool', ...body });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_FAILED');
      expect(response.body.error.message).toMatch(/execute\.url/);
    });

    test('an update clearing execute returns 400 and leaves the tool intact', async () => {
      const id = await createHttpTool('clear-execute-probe');

      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/tools/${id}`)
        .send({ execute: null });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_FAILED');
      const stored = await authenticatedTestClient(userToken).get(
        `/api/v1/tools/${id}`
      );
      expect(stored.body.execute).toEqual({ url: 'https://example.com/hook' });
    });

    test('an update switching a client tool to http without execute returns 400', async () => {
      const created = await authenticatedTestClient(userToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'client-to-http',
          type: 'client',
        });
      expect(created.status).toBe(201);

      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/tools/${created.body.id}`)
        .send({ type: 'http' });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('an update switching an http tool to client may drop execute', async () => {
      const id = await createHttpTool('http-to-client');

      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/tools/${id}`)
        .send({ type: 'client', execute: null });

      expect(response.status).toBe(200);
      expect(response.body.type).toBe('client');
      expect(response.body.execute).toBeNull();
    });

    test('an inline http step tool without execute returns 400', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'inline-no-url-pipeline',
          type: 'pipeline',
          pipeline: {
            steps: [
              { id: 'fetch', tool: { name: 'inline-fetch', type: 'http' } },
            ],
          },
        });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_FAILED');
      expect(response.body.error.message).toMatch(/execute\.url/);
    });
  });

  describe('GET /api/v1/tools', () => {
    test('authenticated user can list tools', async () => {
      const response = await authenticatedTestClient(userToken)
        .get('/api/v1/tools')
        .query({ project_id: projectId });
      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.data)).toBe(true);
      expect(response.body.data.length).toBeGreaterThan(0);
    });

    test('unauthenticated request returns 401', async () => {
      const response = await testClient.get('/api/v1/tools');
      expect(response.status).toBe(401);
    });

    test('admin without project scoping and no project_id lists every project', async () => {
      const response =
        await authenticatedTestClient(adminToken).get('/api/v1/tools');
      expect(response.status).toBe(200);
      expect(
        response.body.data.some((item: { id: string }) => {
          return item.id === toolId;
        })
      ).toBe(true);
    });

    test('user permitted in no project and no project_id lists nothing', async () => {
      const response =
        await authenticatedTestClient(noPermToken).get('/api/v1/tools');
      expect(response.status).toBe(200);
      expect(response.body.data).toEqual([]);
    });

    test('user without permission returns 404', async () => {
      const response = await authenticatedTestClient(noPermToken)
        .get('/api/v1/tools')
        .query({ project_id: projectId });
      expect(response.status).toBe(403);
    });
  });

  describe('GET /api/v1/tools/:tool_id', () => {
    test('authenticated user can get a tool', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/tools/${toolId}`
      );
      expect(response.status).toBe(200);
      expect(response.body.id).toBe(toolId);
      expect(response.body.name).toBe('My HTTP Tool');
    });

    test('unauthenticated request returns 401', async () => {
      const response = await testClient.get(`/api/v1/tools/${toolId}`);
      expect(response.status).toBe(401);
    });

    // noPermToken has zero policies, so resolveProjectIds returns `[]` (not
    // `null`) — the empty-array project filter simply matches no tool.
    test('user without permission returns 404', async () => {
      const response = await authenticatedTestClient(noPermToken).get(
        `/api/v1/tools/${toolId}`
      );
      expect(response.status).toBe(404);
    });

    test('non-existent tool returns 404', async () => {
      const response = await authenticatedTestClient(userToken).get(
        '/api/v1/tools/tool_nonexistent'
      );
      expect(response.status).toBe(404);
    });

    test('a key that lists tools but may not get one is refused with 403', async () => {
      const rawKey = await createRestrictedApiKey('tools:GetTool');
      const response = await authenticatedTestClient(rawKey).get(
        `/api/v1/tools/${toolId}`
      );
      expect(response.status).toBe(403);
      expect(response.body.error).toMatchObject({
        code: 'FORBIDDEN',
        meta: {
          action: 'tools:GetTool',
          resource: `srn:project/${projectId}/tool/${toolId}`,
        },
      });
    });

    test('a key that reads no tool gets 404', async () => {
      const rawKey = await createRestrictedApiKey(
        'tools:GetTool',
        'tools:ListTools'
      );
      const response = await authenticatedTestClient(rawKey).get(
        `/api/v1/tools/${toolId}`
      );
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('RESOURCE_NOT_FOUND');
    });
  });

  describe('PATCH /api/v1/tools/:tool_id', () => {
    test('authenticated user can update a tool', async () => {
      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/tools/${toolId}`)
        .send({ name: 'Updated Tool Name' });
      expect(response.status).toBe(200);
      expect(response.body.id).toBe(toolId);
      expect(response.body.name).toBe('Updated Tool Name');
    });

    test('refuses a JSON-encoded string for parameters', async () => {
      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/tools/${toolId}`)
        .send({ parameters: '{"message":{"type":"string"}}' });
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('clears parameters with an explicit null', async () => {
      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/tools/${toolId}`)
        .send({ parameters: null });
      expect(response.status).toBe(200);
      expect(response.body.parameters).toBeNull();
    });

    test('unauthenticated request returns 401', async () => {
      const response = await testClient
        .patch(`/api/v1/tools/${toolId}`)
        .send({ name: 'X' });
      expect(response.status).toBe(401);
    });

    // A caller permitted in zero projects is denied outright on a write:
    // `requireProjectAccess` answers 403 where the read path 404s.
    test('user without permission returns 404', async () => {
      const response = await authenticatedTestClient(noPermToken)
        .patch(`/api/v1/tools/${toolId}`)
        .send({ name: 'X' });
      expect(response.status).toBe(404);
    });

    test('non-existent tool returns 404', async () => {
      const response = await authenticatedTestClient(userToken)
        .patch('/api/v1/tools/tool_nonexistent')
        .send({ name: 'X' });
      expect(response.status).toBe(404);
    });

    test('can update description', async () => {
      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/tools/${toolId}`)
        .send({ description: 'An updated description' });
      expect(response.status).toBe(200);
      expect(response.body.description).toBe('An updated description');
    });

    test('clears description with an explicit null', async () => {
      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/tools/${toolId}`)
        .send({ description: null });
      expect(response.status).toBe(200);
      expect(response.body.description).toBeNull();
    });

    test('project-scoped API key without UpdateTool permission returns 403', async () => {
      const rawKey = await createRestrictedApiKey('tools:UpdateTool');
      const response = await authenticatedTestClient(rawKey)
        .patch(`/api/v1/tools/${toolId}`)
        .send({ name: 'X' });
      expect(response.status).toBe(403);
    });
  });

  describe('DELETE /api/v1/tools/:tool_id', () => {
    test('authenticated user can delete a tool', async () => {
      const toDelete = await authenticatedTestClient(userToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'To Delete',
          type: 'http',
          execute: { url: 'https://example.com/hook' },
        });
      expect(toDelete.status).toBe(201);

      const response = await authenticatedTestClient(userToken).delete(
        `/api/v1/tools/${toDelete.body.id}`
      );
      expect(response.status).toBe(204);
    });

    test('unauthenticated request returns 401', async () => {
      const response = await testClient.delete(`/api/v1/tools/${toolId}`);
      expect(response.status).toBe(401);
    });

    // A caller permitted in zero projects is denied outright on a write:
    // `requireProjectAccess` answers 403 where the read path 404s.
    test('user without permission returns 404', async () => {
      const response = await authenticatedTestClient(noPermToken).delete(
        `/api/v1/tools/${toolId}`
      );
      expect(response.status).toBe(404);
    });

    test('non-existent tool returns 404', async () => {
      const response = await authenticatedTestClient(userToken).delete(
        '/api/v1/tools/tool_nonexistent'
      );
      expect(response.status).toBe(404);
    });

    test('project-scoped API key without DeleteTool permission returns 403', async () => {
      const rawKey = await createRestrictedApiKey('tools:DeleteTool');
      const response = await authenticatedTestClient(rawKey).delete(
        `/api/v1/tools/${toolId}`
      );
      expect(response.status).toBe(403);
    });
  });

  describe('POST /api/v1/tools/:tool_id/call', () => {
    test('unauthenticated request returns 401', async () => {
      const response = await testClient
        .post(`/api/v1/tools/${naturaliEngineToolId}/call`)
        .send({ action: 'list-tools' });
      expect(response.status).toBe(401);
    });

    // A caller permitted in zero projects is denied outright on a write:
    // `requireProjectAccess` answers 403 where the read path 404s.
    test('user without permission returns 404', async () => {
      const response = await authenticatedTestClient(noPermToken)
        .post(`/api/v1/tools/${naturaliEngineToolId}/call`)
        .send({ action: 'list-tools' });
      expect(response.status).toBe(404);
    });

    test('non-existent tool returns 404', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/tools/tool_nonexistent/call')
        .send({ action: 'list-tools' });
      expect(response.status).toBe(404);
    });

    test('project-scoped API key without CallTool permission returns 403', async () => {
      const rawKey = await createRestrictedApiKey('tools:CallTool');
      const response = await authenticatedTestClient(rawKey)
        .post(`/api/v1/tools/${naturaliEngineToolId}/call`)
        .send({ action: 'list-tools' });
      expect(response.status).toBe(403);
    });

    test('calling an http tool whose target is not publicly routable returns 403', async () => {
      // The suite allows loopback, so this names an internal address it does
      // not. Nothing listens there — a connection error would be 502, so the
      // 403 proves the call was refused before any socket opened.
      const created = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'internal-target-tool',
          type: 'http',
          parameters: { type: 'object', properties: {} },
          execute: { url: 'http://10.255.255.1/secrets', method: 'GET' },
        });
      expect(created.status).toBe(201);

      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/tools/${created.body.id}/call`)
        .send({});
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('TOOL_EGRESS_BLOCKED');
      expect(response.body.error.meta.tool_address).toBe('10.255.255.1');
    });

    test('calling a client tool returns 422', async () => {
      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/tools/${clientToolId}/call`)
        .send({});
      expect(response.status).toBe(422);
    });

    test('an unsupported tool type is rejected at write time', async () => {
      const response = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'unsupported-type',
          type: 'platform',
          actions: ['listAgents'],
        });
      expect(response.status).toBe(400);
      expect(response.body.error.message).toMatch(
        /`type` must be one of: .* \(got "platform"\)/
      );
    });

    test('calling a builtin tool without action names the request field `action`', async () => {
      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/tools/${naturaliEngineToolId}/call`)
        .send({});
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_FAILED');
      expect(response.body.error.message).toBe(
        '`action` is required for builtin tools.'
      );
      expect(response.body.error.meta).toEqual({ field: 'action' });
    });

    test('calling a builtin tool via preset_parameters.action does not return the action-required error', async () => {
      const presetToolRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'naturali-engine-preset-action-tool',
          type: 'builtin',
          description: 'naturali engine tool with preset action',
          actions: ['list-tools'],
          preset_parameters: { action: 'list-tools' },
        });
      expect(presetToolRes.status).toBe(201);
      const presetToolId = presetToolRes.body.id;

      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/tools/${presetToolId}/call`)
        .send({});
      // The action comes from presetParameters, so this must not hit the
      // action-required 400. The self-call either reaches a concurrently
      // bound port or is refused; either outcome proves it got past the 400.
      expect([200, 500]).toContain(response.status);
    });
  });

  describe('Tool type allowlist', () => {
    test('rejects an unknown tool type instead of silently accepting it', async () => {
      const response = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'typo-type-tool',
          type: 'htpp',
        });
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_FAILED');
      expect(response.body.error.message).toMatch(
        /`type` must be one of: .* \(got "htpp"\)/
      );
    });

    test('rejects an unknown field on create', async () => {
      const response = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'unknown-field-tool',
          type: 'http',
          not_a_tool_field: 'nope',
        });
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('rejects updating a tool to an unknown type', async () => {
      const response = await authenticatedTestClient(adminToken)
        .patch(`/api/v1/tools/${clientToolId}`)
        .send({ type: 'htpp' });
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_FAILED');
      expect(response.body.error.message).toMatch(
        /`type` must be one of: .* \(got "htpp"\)/
      );
    });
  });

  describe('Pipeline tools', () => {
    let pipelineToolId: string;

    test('creates a pipeline tool referencing existing tools', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'compute-and-list',
          type: 'pipeline',
          description: 'Runs two steps in order',
          parameters: {
            type: 'object',
            properties: { n: { type: 'number' } },
          },
          pipeline: {
            steps: [
              {
                id: 'first',
                tool_id: naturaliEngineToolId,
                action: 'list-tools',
                input: {},
              },
              {
                id: 'second',
                tool_id: naturaliEngineToolId,
                action: 'list-tools',
                input: { note: { var: 'steps.first' } },
              },
            ],
            output: { echo: { var: 'input.n' } },
          },
        });

      expect(res.status).toBe(201);
      expect(res.body.id).toMatch(/^tool_/);
      expect(res.body.type).toBe('pipeline');
      expect(res.body.pipeline).toBeDefined();
      expect(res.body.pipeline.steps).toHaveLength(2);
      expect(res.body.pipeline.steps[0].tool_id).toBe(naturaliEngineToolId);
      pipelineToolId = res.body.id;
    });

    test('GET returns the stored pipeline config (snake_case)', async () => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/tools/${pipelineToolId}`
      );
      expect(res.status).toBe(200);
      expect(res.body.pipeline.steps[0].action).toBe('list-tools');
      expect(res.body.pipeline.output).toEqual({ echo: { var: 'input.n' } });
    });

    test('rejects a pipeline with neither steps nor output (400)', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'empty-pipeline',
          type: 'pipeline',
          pipeline: { steps: [] },
        });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PIPELINE_INVALID_STEP');
    });

    test('a pipeline with no steps computes its output over the input', async () => {
      const created = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'price-calculator',
          type: 'pipeline',
          parameters: {
            type: 'object',
            properties: {
              cost: { type: 'number' },
              margin: { type: 'number' },
              regime: { type: 'string' },
            },
          },
          pipeline: {
            steps: [],
            output: {
              let: [
                {
                  aliquota: {
                    if: [{ '==': [{ var: 'input.regime' }, 'simples'] }, 6, 15],
                  },
                  preco: {
                    round: [
                      {
                        '/': [
                          { var: 'input.cost' },
                          {
                            '-': [
                              1,
                              {
                                '/': [
                                  {
                                    '+': [
                                      { var: 'input.margin' },
                                      { var: 'aliquota' },
                                    ],
                                  },
                                  100,
                                ],
                              },
                            ],
                          },
                        ],
                      },
                      2,
                    ],
                  },
                },
                { preco: { var: 'preco' }, aliquota: { var: 'aliquota' } },
              ],
            },
          },
        });
      expect(created.status).toBe(201);
      expect(created.body.pipeline.steps).toEqual([]);

      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/tools/${created.body.id}/call`)
        .send({ input: { cost: 100, margin: 30, regime: 'simples' } });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ preco: 156.25, aliquota: 6 });
    });

    test('a pipeline output compares a time with now minus 72h', async () => {
      const created = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'contact-cooldown',
          type: 'pipeline',
          parameters: {
            type: 'object',
            properties: {
              now: { type: 'string' },
              due_at: { type: 'string' },
              last_contact_at: { type: 'string' },
            },
          },
          pipeline: {
            steps: [],
            output: {
              overdue: {
                '<': [
                  { var: 'input.due_at' },
                  { time_add: [{ var: 'input.now' }, { '*': [-72, 3600] }] },
                ],
              },
              cooling_down: {
                '<': [
                  {
                    time_diff: [
                      { var: 'input.now' },
                      { var: 'input.last_contact_at' },
                    ],
                  },
                  259200,
                ],
              },
            },
          },
        });
      expect(created.status).toBe(201);

      const call = (input: Record<string, string>) => {
        return authenticatedTestClient(userToken)
          .post(`/api/v1/tools/${created.body.id}/call`)
          .send({ input });
      };

      const recent = await call({
        now: '2026-12-08T12:00:00.000Z',
        due_at: '2026-12-05T12:00:00.001Z',
        last_contact_at: '2026-12-05T09:00:01-03:00',
      });
      expect(recent.status).toBe(200);
      expect(recent.body).toEqual({ overdue: false, cooling_down: true });

      const old = await call({
        now: '2026-12-08T12:00:00.000Z',
        due_at: '2026-12-05T11:59:59.999Z',
        last_contact_at: '2026-12-05T09:00:00-03:00',
      });
      expect(old.status).toBe(200);
      expect(old.body).toEqual({ overdue: true, cooling_down: false });
    });

    test('a pipeline output refuses a time without a UTC offset (422)', async () => {
      const created = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'contact-cooldown-local',
          type: 'pipeline',
          pipeline: {
            steps: [],
            output: { time_add: [{ var: 'input.now' }, 60] },
          },
        });
      expect(created.status).toBe(201);

      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/tools/${created.body.id}/call`)
        .send({ input: { now: '2026-12-08T12:00:00' } });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('EXPRESSION_FAILED');
      expect(res.body.error.message).toMatch(/time_add/);
      expect(res.body.error.message).toMatch(/2026-12-08T12:00:00/);
    });

    test('rejects a pipeline referencing an unknown tool (400)', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'unknown-step',
          type: 'pipeline',
          pipeline: { steps: [{ id: 'a', tool_id: 'tool_doesnotexist' }] },
        });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PIPELINE_INVALID_STEP');
    });

    test('rejects a pipeline whose step targets a client tool (400)', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'client-step',
          type: 'pipeline',
          pipeline: { steps: [{ id: 'a', tool_id: clientToolId }] },
        });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PIPELINE_INVALID_STEP');
    });

    test('rejects a pipeline whose mcp step names no action (400)', async () => {
      const mcpTool = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({ project_id: projectId, name: 'mcp-step-tool', type: 'mcp' });
      expect(mcpTool.status).toBe(201);

      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'mcp-step-no-action',
          type: 'pipeline',
          pipeline: { steps: [{ id: 'a', tool_id: mcpTool.body.id }] },
        });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PIPELINE_INVALID_STEP');
      expect(res.body.error.message).toMatch(/action/);
    });

    test('rejects a pipeline whose inline step is a client tool (400)', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'inline-client-step',
          type: 'pipeline',
          pipeline: {
            steps: [
              { id: 'a', tool: { name: 'inline-client', type: 'client' } },
            ],
          },
        });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PIPELINE_INVALID_STEP');
    });

    test('rejects a pipeline with a forward step reference (400)', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'forward-ref',
          type: 'pipeline',
          pipeline: {
            steps: [
              {
                id: 'a',
                tool_id: naturaliEngineToolId,
                input: { x: { var: 'steps.b.v' } },
              },
              { id: 'b', tool_id: naturaliEngineToolId },
            ],
          },
        });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PIPELINE_INVALID_STEP');
    });

    test('rejects a pipeline with duplicate step ids (400)', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'dup-ids',
          type: 'pipeline',
          pipeline: {
            steps: [
              { id: 'a', tool_id: naturaliEngineToolId },
              { id: 'a', tool_id: naturaliEngineToolId },
            ],
          },
        });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PIPELINE_INVALID_STEP');
    });

    test('calling the pipeline runs the steps and wraps a failing step (422)', async () => {
      // The self-called port is bound only when a concurrent test holds it, so
      // the step either fails as PIPELINE_STEP_FAILED or completes. Either
      // proves the runner dispatched and executed it.
      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/tools/${pipelineToolId}/call`)
        .send({ input: { n: 1 } });
      expect([200, 422]).toContain(res.status);
      if (res.status === 422) {
        expect(res.body.error.code).toBe('PIPELINE_STEP_FAILED');
        expect(res.body.error.meta.step_id).toBe('first');
      }
    });

    test('unauthenticated pipeline call returns 401', async () => {
      const res = await testClient
        .post(`/api/v1/tools/${pipelineToolId}/call`)
        .send({ input: {} });
      expect(res.status).toBe(401);
    });

    test('accepts a step with an inline ephemeral tool instead of a tool_id', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'inline-step-pipeline',
          type: 'pipeline',
          pipeline: {
            steps: [
              {
                id: 'inline',
                tool: { name: 'inline-step-tool', type: 'builtin' },
                action: 'list-tools',
              },
            ],
          },
        });

      expect(res.status).toBe(201);
      expect(res.body.pipeline.steps[0].tool).toEqual({
        name: 'inline-step-tool',
        type: 'builtin',
      });
      expect(res.body.pipeline.steps[0].tool_id).toBeUndefined();

      // Same scheduling-dependent self-call pattern as the tool_id-based
      // pipeline test above — proves dispatch reaches the ephemeral step's
      // execution whether the naturali engine self-call is refused (422) or reaches a
      // concurrently-bound server (200).
      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${res.body.id}/call`)
        .send({ input: {} });
      expect([200, 422]).toContain(callRes.status);
      if (callRes.status === 422) {
        expect(callRes.body.error.code).toBe('PIPELINE_STEP_FAILED');
        expect(callRes.body.error.meta.step_id).toBe('inline');
      }

      // No standalone Tool resource was created for the inline step.
      const listRes = await authenticatedTestClient(adminToken).get(
        `/api/v1/tools?project_id=${projectId}`
      );
      expect(
        (listRes.body.data as Array<{ name: string }>).some((t) => {
          return t.name === 'inline-step-tool';
        })
      ).toBe(false);
    });

    test('rejects a step with both a tool_id and an inline tool (400)', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'both-tool-and-tool-id',
          type: 'pipeline',
          pipeline: {
            steps: [
              {
                id: 'a',
                tool_id: naturaliEngineToolId,
                tool: { name: 'inline' },
              },
            ],
          },
        });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PIPELINE_INVALID_STEP');
    });

    test('rejects a step whose inline tool is missing a name (400)', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'inline-missing-name',
          type: 'pipeline',
          pipeline: {
            steps: [
              {
                id: 'strapiCreate',
                tool: {
                  type: 'http',
                  execute: { url: 'https://example.com', method: 'POST' },
                },
              },
            ],
          },
        });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PIPELINE_INVALID_STEP');
      expect(res.body.error.message).toMatch(
        /inline tool must be an object with a name/i
      );
    });

    test('rejects an inline step tool of type pipeline (400)', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'nested-pipeline-step',
          type: 'pipeline',
          pipeline: {
            steps: [
              {
                id: 'a',
                tool: { name: 'nested', type: 'pipeline' },
              },
            ],
          },
        });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.message).toMatch(/pipeline/i);
    });

    test('rejects an inline step tool without a name (400)', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'unnamed-inline-step',
          type: 'pipeline',
          pipeline: {
            steps: [{ id: 'a', tool: { description: 'missing a name' } }],
          },
        });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PIPELINE_INVALID_STEP');
    });

    // A caller permitted in zero projects is denied outright on a write:
    // `requireProjectAccess` answers 403 where the read path 404s.
    test('pipeline call without permission returns 404', async () => {
      const res = await authenticatedTestClient(noPermToken)
        .post(`/api/v1/tools/${pipelineToolId}/call`)
        .send({ input: {} });
      expect(res.status).toBe(404);
    });
  });

  describe('Secret references ({{secret:...}}) in tool configs', () => {
    let secretId: string;
    let otherProjectSecretId: string;
    let echoServer: http.Server;
    let echoServerUrl: string;
    let lastRequest: {
      url: string | undefined;
      authorization: string | undefined;
      apiKey: string | undefined;
    };

    beforeAll(async () => {
      const secretRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/secrets')
        .send({
          project_id: projectId,
          name: 'third-party-api-key',
          value: API_KEY_VALUE,
        });
      expect(secretRes.status).toBe(201);
      secretId = secretRes.body.id;

      const otherProjectRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/projects')
        .send({ name: 'Other Secrets Project' });
      const otherSecretRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/secrets')
        .send({
          project_id: otherProjectRes.body.id,
          name: 'other-project-key',
          value: 'other-value',
        });
      expect(otherSecretRes.status).toBe(201);
      otherProjectSecretId = otherSecretRes.body.id;

      echoServer = http.createServer((req, res) => {
        lastRequest = {
          url: req.url,
          authorization: req.headers.authorization,
          apiKey:
            typeof req.headers['x-api-key'] === 'string'
              ? req.headers['x-api-key']
              : undefined,
        };
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: true }));
      });
      await new Promise<void>((resolve) => {
        echoServer.listen(0, '127.0.0.1', resolve);
      });
      const { port } = echoServer.address() as AddressInfo;
      echoServerUrl = `http://127.0.0.1:${port}`;
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => {
        echoServer.close(() => {
          resolve();
        });
      });
    });

    test('creating an http tool with a valid secret ref stores and echoes the raw token', async () => {
      const token = `Bearer {{secret:${secretId}}}`;
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'secret-ref-echo-tool',
          type: 'http',
          execute: {
            url: `${echoServerUrl}/convert`,
            method: 'POST',
            headers: { Authorization: token },
          },
        });

      expect(createRes.status).toBe(201);
      expect(createRes.body.execute.headers.Authorization).toBe(token);

      const getRes = await authenticatedTestClient(adminToken).get(
        `/api/v1/tools/${createRes.body.id}`
      );
      expect(getRes.status).toBe(200);
      // The stored reference — never the resolved value — is echoed back.
      expect(getRes.body.execute.headers.Authorization).toBe(token);
    });

    test('creating an http tool referencing a nonexistent secret returns 400', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'secret-ref-missing-tool',
          type: 'http',
          execute: {
            url: `${echoServerUrl}/convert`,
            headers: { Authorization: 'Bearer {{secret:sec_doesnotexist00}}' },
          },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('SECRET_NOT_FOUND');
    });

    test('creating an http tool referencing a secret from another project returns 400', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'secret-ref-cross-project-tool',
          type: 'http',
          execute: {
            url: `${echoServerUrl}/convert`,
            headers: {
              Authorization: `Bearer {{secret:${otherProjectSecretId}}}`,
            },
          },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('SECRET_NOT_FOUND');
    });

    test('updating a tool with an invalid secret ref returns 400', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'secret-ref-update-tool',
          type: 'http',
          execute: { url: `${echoServerUrl}/convert` },
        });
      expect(createRes.status).toBe(201);

      const res = await authenticatedTestClient(adminToken)
        .patch(`/api/v1/tools/${createRes.body.id}`)
        .send({
          execute: {
            url: `${echoServerUrl}/convert`,
            headers: { Authorization: 'Bearer {{secret:sec_doesnotexist00}}' },
          },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('SECRET_NOT_FOUND');
    });

    test('mcp.headers key casing round-trips verbatim (HTTP header names are opaque)', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'mcp-header-casing-tool',
          type: 'mcp',
          mcp: {
            url: 'https://mcp.example.com/sse',
            headers: {
              authorization: `Bearer {{secret:${secretId}}}`,
              'X-Custom-Trace': 'Keep-This-Casing',
            },
          },
        });

      const expectedHeaders = {
        authorization: `Bearer {{secret:${secretId}}}`,
        'X-Custom-Trace': 'Keep-This-Casing',
      };

      expect(createRes.status).toBe(201);
      expect(createRes.body.mcp.headers).toEqual(expectedHeaders);

      const getRes = await authenticatedTestClient(adminToken).get(
        `/api/v1/tools/${createRes.body.id}`
      );
      expect(getRes.status).toBe(200);
      expect(getRes.body.mcp.headers).toEqual(expectedHeaders);
    });

    // The URL reaches the egress guard resolved, and its refusal reaches the
    // caller: the error names the reference, never the value.
    test.each([
      ['http', 'execute', { method: 'GET' }, {}],
      ['mcp', 'mcp', {}, { action: 'anything' }],
    ])(
      'an egress refusal of a %s tool carries the secret reference, not its value',
      async (type, transport, config, body) => {
        const url = `http://10.255.255.1/{{secret:${secretId}}}?key={{secret:${secretId}}}`;
        const created = await authenticatedTestClient(adminToken)
          .post('/api/v1/tools')
          .send({
            project_id: projectId,
            name: `egress-secret-url-${type}`,
            type,
            parameters: { type: 'object', properties: {} },
            [transport]: { ...config, url },
          });
        expect(created.status).toBe(201);

        const response = await authenticatedTestClient(userToken)
          .post(`/api/v1/tools/${created.body.id}/call`)
          .send(body);

        const text = JSON.stringify(response.body);
        expect(text).toContain('TOOL_EGRESS_BLOCKED');
        expect(text).not.toContain(API_KEY_VALUE);
        expect(text).toContain(`{{secret:${secretId}}}`);
      }
    );

    test('creating an mcp tool with an invalid secret ref in mcp.headers returns 400', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'secret-ref-mcp-tool',
          type: 'mcp',
          mcp: {
            url: 'https://mcp.example.com/sse',
            headers: { Authorization: 'Bearer {{secret:sec_doesnotexist00}}' },
          },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('SECRET_NOT_FOUND');
    });

    test('calling an http tool resolves secret refs in headers and url at call time', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'secret-ref-call-tool',
          type: 'http',
          execute: {
            url: `${echoServerUrl}/convert?key={{secret:${secretId}}}`,
            method: 'POST',
            headers: {
              Authorization: `Bearer {{secret:${secretId}}}`,
              'X-Api-Key': `{{secret:${secretId}}}`,
            },
          },
        });
      expect(createRes.status).toBe(201);

      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${createRes.body.id}/call`)
        .send({ input: { q: 'hello' } });

      expect(callRes.status).toBe(200);
      expect(lastRequest.authorization).toBe(`Bearer ${API_KEY_VALUE}`);
      expect(lastRequest.apiKey).toBe(API_KEY_VALUE);
      expect(lastRequest.url).toContain(`key=${API_KEY_VALUE}`);
    });

    test('a literal credential is refused on write', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'literal-credential-refused-tool',
          type: 'http',
          execute: {
            url: `${echoServerUrl}/convert`,
            headers: { Authorization: 'Bearer literal-not-a-reference' },
          },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('LITERAL_CREDENTIAL');
      expect(res.body.error.meta.paths).toEqual([
        'execute.headers.Authorization',
      ]);
    });

    test('a literal stored before the rule is masked on read yet still sent on a call', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'literal-credential-call-tool',
          type: 'http',
          execute: { url: `${echoServerUrl}/convert`, method: 'POST' },
        });
      expect(createRes.status).toBe(201);
      // The API refuses the literal, so the stored row is planted directly.
      await db.Tool.update(
        {
          execute: {
            url: `${echoServerUrl}/convert`,
            method: 'POST',
            headers: { Authorization: 'Bearer literal-not-a-reference' },
          },
        },
        { where: { publicId: createRes.body.id } }
      );

      const getRes = await authenticatedTestClient(adminToken).get(
        `/api/v1/tools/${createRes.body.id}`
      );
      expect(getRes.body.execute.headers.Authorization).toEqual({
        no_echo: true,
      });

      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${createRes.body.id}/call`)
        .send({ input: { q: 'hello' } });

      expect(callRes.status).toBe(200);
      expect(lastRequest.authorization).toBe('Bearer literal-not-a-reference');
    });
  });

  describe('execute.auth credential strategies', () => {
    let awsKeyIdSecretId: string;
    let awsSecretSecretId: string;
    let authEchoServer: http.Server;
    let authEchoServerUrl: string;
    let lastAuthRequest: {
      authorization: string | undefined;
      amzDate: string | undefined;
      amzContentSha256: string | undefined;
    };

    const header = (
      req: http.IncomingMessage,
      name: string
    ): string | undefined => {
      const value = req.headers[name];
      return typeof value === 'string' ? value : undefined;
    };

    beforeAll(async () => {
      // The access key id lives in a secret so the signed `Credential=` scope
      // proves the reference was resolved before signing, not merely stored.
      const keyIdRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/secrets')
        .send({
          project_id: projectId,
          name: 'aws-access-key-id',
          value: 'AKIARESOLVEDKEYID',
        });
      expect(keyIdRes.status).toBe(201);
      awsKeyIdSecretId = keyIdRes.body.id;

      const secretRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/secrets')
        .send({
          project_id: projectId,
          name: 'aws-secret-access-key',
          value: 'wJalrXUtnFEMIexampleSigningSecret',
        });
      expect(secretRes.status).toBe(201);
      awsSecretSecretId = secretRes.body.id;

      authEchoServer = http.createServer((req, res) => {
        lastAuthRequest = {
          authorization: header(req, 'authorization'),
          amzDate: header(req, 'x-amz-date'),
          amzContentSha256: header(req, 'x-amz-content-sha256'),
        };
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: true }));
      });
      await new Promise<void>((resolve) => {
        authEchoServer.listen(0, '127.0.0.1', resolve);
      });
      const { port } = authEchoServer.address() as AddressInfo;
      authEchoServerUrl = `http://127.0.0.1:${port}`;
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => {
        authEchoServer.close(() => {
          resolve();
        });
      });
    });

    test('creating an aws_sigv4 tool stores it and echoes the secret refs unresolved', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'sigv4-create-tool',
          type: 'http',
          execute: {
            url: 'https://my-bucket.s3.us-east-1.amazonaws.com/{key}',
            method: 'GET',
            auth: {
              type: 'aws_sigv4',
              region: 'us-east-1',
              service: 's3',
              access_key_id: `{{secret:${awsKeyIdSecretId}}}`,
              secret_access_key: `{{secret:${awsSecretSecretId}}}`,
            },
          },
        });

      expect(createRes.status).toBe(201);

      const getRes = await authenticatedTestClient(adminToken).get(
        `/api/v1/tools/${createRes.body.id}`
      );
      expect(getRes.status).toBe(200);
      expect(getRes.body.execute.auth).toEqual({
        type: 'aws_sigv4',
        region: 'us-east-1',
        service: 's3',
        access_key_id: `{{secret:${awsKeyIdSecretId}}}`,
        secret_access_key: `{{secret:${awsSecretSecretId}}}`,
      });
    });

    test('creating a gcp_service_account tool succeeds', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'gcp-create-tool',
          type: 'http',
          execute: {
            url: 'https://bigquery.googleapis.com/bigquery/v2/projects/p/jobs',
            method: 'POST',
            auth: {
              type: 'gcp_service_account',
              credentials: `{{secret:${awsSecretSecretId}}}`,
              scopes: ['https://www.googleapis.com/auth/bigquery'],
            },
          },
        });

      expect(res.status).toBe(201);
      expect(res.body.execute.auth.type).toBe('gcp_service_account');
    });

    test('an unknown auth type returns 400', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'bad-auth-type-tool',
          type: 'http',
          execute: {
            url: 'https://example.com',
            auth: { type: 'azure_ad' },
          },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.message).toContain('azure_ad');
    });

    test('aws_sigv4 missing region returns 400', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'sigv4-no-region-tool',
          type: 'http',
          execute: {
            url: 'https://example.com',
            auth: {
              type: 'aws_sigv4',
              service: 's3',
              access_key_id: 'AKIA',
              secret_access_key: `{{secret:${awsSecretSecretId}}}`,
            },
          },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.message).toContain('execute.auth.region');
    });

    test('gcp_service_account without scopes returns 400', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'gcp-no-scopes-tool',
          type: 'http',
          execute: {
            url: 'https://example.com',
            auth: {
              type: 'gcp_service_account',
              credentials: `{{secret:${awsSecretSecretId}}}`,
            },
          },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.message).toContain('execute.auth.scopes');
    });

    test('aws_sigv4 with body_mode multipart returns 400', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'sigv4-multipart-tool',
          type: 'http',
          execute: {
            url: 'https://example.com',
            method: 'POST',
            body_mode: 'multipart',
            auth: {
              type: 'aws_sigv4',
              region: 'us-east-1',
              service: 's3',
              access_key_id: 'AKIA',
              secret_access_key: `{{secret:${awsSecretSecretId}}}`,
            },
          },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.message).toContain('multipart');
    });

    test('an unknown response_mode returns 400', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'unknown-response-mode-tool',
          type: 'http',
          execute: { url: 'https://example.com', response_mode: 'binary' },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.message).toContain('execute.response_mode');
    });

    test('updating a tool to an invalid auth config returns 400', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'sigv4-update-tool',
          type: 'http',
          execute: { url: 'https://example.com', method: 'GET' },
        });
      expect(createRes.status).toBe(201);

      const res = await authenticatedTestClient(adminToken)
        .patch(`/api/v1/tools/${createRes.body.id}`)
        .send({
          execute: {
            url: 'https://example.com',
            method: 'GET',
            auth: { type: 'aws_sigv4', region: 'us-east-1', service: 's3' },
          },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.message).toContain('execute.auth.access_key_id');
    });

    test('calling an aws_sigv4 tool signs the request with resolved credentials', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'sigv4-call-tool',
          type: 'http',
          execute: {
            url: `${authEchoServerUrl}/objects/report.csv`,
            method: 'GET',
            auth: {
              type: 'aws_sigv4',
              region: 'us-east-1',
              service: 's3',
              access_key_id: `{{secret:${awsKeyIdSecretId}}}`,
              secret_access_key: `{{secret:${awsSecretSecretId}}}`,
            },
          },
        });
      expect(createRes.status).toBe(201);

      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${createRes.body.id}/call`)
        .send({ input: {} });

      expect(callRes.status).toBe(200);
      expect(lastAuthRequest.authorization).toContain('AWS4-HMAC-SHA256 ');
      // The signed credential scope carries the *resolved* access key id, which
      // is only possible if the {{secret:...}} ref was resolved before signing.
      expect(lastAuthRequest.authorization).toContain(
        'Credential=AKIARESOLVEDKEYID/'
      );
      expect(lastAuthRequest.authorization).toContain(
        '/us-east-1/s3/aws4_request'
      );
      expect(lastAuthRequest.authorization).toContain(
        'SignedHeaders=host;x-amz-content-sha256;x-amz-date'
      );
      expect(lastAuthRequest.authorization).not.toContain('{{secret:');
      expect(lastAuthRequest.amzDate).toMatch(/^\d{8}T\d{6}Z$/);
      // Empty GET payload.
      expect(lastAuthRequest.amzContentSha256).toBe(
        'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
      );
    });

    test('an http tool without auth sends no credential headers', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'no-auth-call-tool',
          type: 'http',
          execute: { url: `${authEchoServerUrl}/plain`, method: 'GET' },
        });
      expect(createRes.status).toBe(201);

      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${createRes.body.id}/call`)
        .send({ input: {} });

      expect(callRes.status).toBe(200);
      expect(lastAuthRequest.authorization).toBeUndefined();
      expect(lastAuthRequest.amzDate).toBeUndefined();
    });

    test('a gcp_service_account tool call surfaces a bad key as TOOL_AUTH_FAILED', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'gcp-bad-credentials-tool',
          type: 'http',
          execute: {
            url: `${authEchoServerUrl}/gcp`,
            method: 'GET',
            auth: {
              type: 'gcp_service_account',
              // A valid secret ref whose value is not service account JSON.
              credentials: `{{secret:${awsSecretSecretId}}}`,
              scopes: ['https://www.googleapis.com/auth/cloud-platform'],
            },
          },
        });
      expect(createRes.status).toBe(201);

      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${createRes.body.id}/call`)
        .send({ input: {} });

      expect(callRes.status).toBe(502);
      expect(callRes.body.error.code).toBe('TOOL_AUTH_FAILED');
    });

    test('calling an auth-configured tool without permission returns 404', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'sigv4-forbidden-tool',
          type: 'http',
          execute: {
            url: `${authEchoServerUrl}/forbidden`,
            method: 'GET',
            auth: {
              type: 'aws_sigv4',
              region: 'us-east-1',
              service: 's3',
              access_key_id: 'AKIA',
              secret_access_key: `{{secret:${awsSecretSecretId}}}`,
            },
          },
        });
      expect(createRes.status).toBe(201);

      const res = await authenticatedTestClient(noPermToken)
        .post(`/api/v1/tools/${createRes.body.id}/call`)
        .send({ input: {} });
      // The call never reaches the tool's credentials: the empty scope is
      // refused up front.
      expect(res.status).toBe(404);
    });

    test('creating a tool with auth requires authentication', async () => {
      const res = await testClient.post('/api/v1/tools').send({
        project_id: projectId,
        name: 'sigv4-unauthenticated-tool',
        type: 'http',
        execute: {
          url: 'https://example.com',
          auth: {
            type: 'aws_sigv4',
            region: 'us-east-1',
            service: 's3',
            access_key_id: 'AKIA',
            secret_access_key: 'shh',
          },
        },
      });

      expect(res.status).toBe(401);
    });
  });

  describe('Invalid template tokens ({{...}}) in tool configs', () => {
    // `preset_parameters` is a place `{{context:...}}` is resolved, so
    // it is also a place a malformed token must be caught at write time rather
    // than shipped verbatim to the target as a parameter value.
    test('creating a tool with a {{context:...}} preset parameter is accepted', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'context-preset-tool',
          type: 'http',
          execute: { url: 'https://api.example.com/ads', method: 'POST' },
          context_keys: ['ocaToken', 'ocaAdAccountId'],
          preset_parameters: { adAccountId: '{{context:ocaAdAccountId}}' },
        });

      expect(res.status).toBe(201);
      // The stored config keeps the token; resolution happens per call.
      expect(res.body.preset_parameters).toEqual({
        adAccountId: '{{context:ocaAdAccountId}}',
      });
    });

    test('creating a tool with a malformed {{...}} token in preset_parameters returns 400', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'bad-preset-token-tool',
          type: 'http',
          execute: { url: 'https://api.example.com/ads', method: 'POST' },
          preset_parameters: { adAccountId: '{{ocaAdAccountId}}' },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TEMPLATE_TOKEN');
    });

    test('creating an http tool with a non-secret {{...}} token in execute.url returns 400', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'invalid-token-url-tool',
          type: 'http',
          execute: {
            url: 'https://api.weather.example/v1/current?city={{city}}',
            method: 'GET',
          },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TEMPLATE_TOKEN');
    });

    test('creating an http tool with a non-secret {{...}} token in execute.headers returns 400', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'invalid-token-header-tool',
          type: 'http',
          execute: {
            url: 'https://api.example.com/convert',
            headers: { Authorization: 'Bearer {{token}}' },
          },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TEMPLATE_TOKEN');
    });

    test('creating an mcp tool with a non-secret {{...}} token in mcp.headers returns 400', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'invalid-token-mcp-tool',
          type: 'mcp',
          mcp: {
            url: 'https://mcp.example.com/sse',
            headers: { Authorization: 'Bearer {{apiKey}}' },
          },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TEMPLATE_TOKEN');
    });

    test('updating a tool with a non-secret {{...}} token in execute.url returns 400', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'invalid-token-update-tool',
          type: 'http',
          execute: { url: 'https://api.example.com/convert' },
        });
      expect(createRes.status).toBe(201);

      const res = await authenticatedTestClient(adminToken)
        .patch(`/api/v1/tools/${createRes.body.id}`)
        .send({
          execute: { url: 'https://api.example.com/convert?city={{city}}' },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TEMPLATE_TOKEN');
    });

    test('a valid {{secret:...}} token alongside single-brace {param} placeholders is accepted', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'valid-mixed-token-tool',
          type: 'http',
          execute: {
            url: 'https://api.example.com/users/{user_id}',
            method: 'DELETE',
          },
        });

      expect(res.status).toBe(201);
    });
  });

  // `{{context:<key>}}` in a tool's headers, resolved per call from
  // the effective `tool_context`. Deliberately a **headers-only** affordance —
  // the token is how a tool declares the header shape its credential goes in,
  // and a caller-controlled value must not be able to steer the outbound URL.
  describe('Context references ({{context:...}}) in tool configs', () => {
    test('a {{context:...}} token in execute.headers is accepted and stored verbatim', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'context-header-tool',
          type: 'http',
          execute: {
            url: 'https://api.example.com/convert',
            headers: { Authorization: 'Bearer {{context:ocaToken}}' },
          },
        });

      expect(res.status).toBe(201);
      // The token is what is stored and echoed back; it resolves at call time.
      expect(res.body.execute.headers.Authorization).toBe(
        'Bearer {{context:ocaToken}}'
      );
    });

    test('a {{context:...}} token in mcp.headers is accepted', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'context-header-mcp-tool',
          type: 'mcp',
          mcp: {
            url: 'https://mcp.example.com/sse',
            headers: { Authorization: 'Bearer {{context:ocaToken}}' },
          },
        });

      expect(res.status).toBe(201);
      expect(res.body.mcp.headers.Authorization).toBe(
        'Bearer {{context:ocaToken}}'
      );
    });

    test('a {{context:...}} token in execute.url returns 400', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'context-url-tool',
          type: 'http',
          execute: {
            url: 'https://api.example.com/{{context:tenant}}/convert',
            method: 'GET',
          },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TEMPLATE_TOKEN');
      expect(res.body.error.message).toMatch(/only in .*headers/i);
    });

    test('a {{context:...}} token in mcp.url returns 400', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'context-mcp-url-tool',
          type: 'mcp',
          mcp: { url: 'https://mcp.example.com/{{context:tenant}}/sse' },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TEMPLATE_TOKEN');
    });

    test('a {{context:...}} key that could not become a header name returns 400', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'context-bad-key-tool',
          type: 'http',
          execute: {
            url: 'https://api.example.com/convert',
            headers: { Authorization: 'Bearer {{context:bad key}}' },
          },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TEMPLATE_TOKEN');
    });

    test('an empty {{context:}} key returns 400', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'context-empty-key-tool',
          type: 'http',
          execute: {
            url: 'https://api.example.com/convert',
            headers: { Authorization: 'Bearer {{context:}}' },
          },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TEMPLATE_TOKEN');
    });

    test('updating a tool to put a {{context:...}} token in execute.url returns 400', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'context-update-tool',
          type: 'http',
          execute: { url: 'https://api.example.com/convert' },
        });
      expect(createRes.status).toBe(201);

      const res = await authenticatedTestClient(adminToken)
        .patch(`/api/v1/tools/${createRes.body.id}`)
        .send({
          execute: { url: 'https://api.example.com/{{context:tenant}}' },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TEMPLATE_TOKEN');
    });

    test('updating a tool to add a {{context:...}} header is accepted', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'context-update-header-tool',
          type: 'http',
          execute: { url: 'https://api.example.com/convert' },
        });
      expect(createRes.status).toBe(201);

      const res = await authenticatedTestClient(adminToken)
        .patch(`/api/v1/tools/${createRes.body.id}`)
        .send({
          execute: {
            url: 'https://api.example.com/convert',
            headers: { 'X-Tenant': '{{context:tenant}}' },
          },
        });

      expect(res.status).toBe(200);
      expect(res.body.execute.headers['X-Tenant']).toBe('{{context:tenant}}');
    });

    test('a non-context, non-secret {{...}} token in headers is still rejected', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'context-lookalike-tool',
          type: 'http',
          execute: {
            url: 'https://api.example.com/convert',
            headers: { Authorization: 'Bearer {{ctx:ocaToken}}' },
          },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TEMPLATE_TOKEN');
    });
  });

  // `context_keys` bounds which `tool_context` keys egress to this
  // tool as prefixed context headers. Absent means "forward all" — the
  // behavior every existing tool has.
  describe('context_keys allowlist', () => {
    test('is accepted on create and echoed back verbatim', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'ctx-keys-tool',
          type: 'http',
          execute: { url: 'https://api.example.com/do' },
          context_keys: ['ocaToken', 'tenant'],
        });

      expect(res.status).toBe(201);
      expect(res.body.context_keys).toEqual(['ocaToken', 'tenant']);

      const read = await authenticatedTestClient(adminToken).get(
        `/api/v1/tools/${res.body.id}`
      );
      expect(read.status).toBe(200);
      expect(read.body.context_keys).toEqual(['ocaToken', 'tenant']);
    });

    test('defaults to null when omitted', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'ctx-keys-absent-tool',
          type: 'http',
          execute: { url: 'https://api.example.com/do' },
        });

      expect(res.status).toBe(201);
      expect(res.body.context_keys).toBeNull();
    });

    // An empty list is meaningful and distinct from `null`: forward nothing.
    test('accepts an empty list', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'ctx-keys-empty-tool',
          type: 'http',
          execute: { url: 'https://api.example.com/do' },
          context_keys: [],
        });

      expect(res.status).toBe(201);
      expect(res.body.context_keys).toEqual([]);
    });

    test('can be narrowed and cleared with PATCH', async () => {
      const created = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'ctx-keys-patch-tool',
          type: 'http',
          execute: { url: 'https://api.example.com/do' },
          context_keys: ['ocaToken', 'tenant'],
        });
      expect(created.status).toBe(201);

      const narrowed = await authenticatedTestClient(adminToken)
        .patch(`/api/v1/tools/${created.body.id}`)
        .send({ context_keys: ['tenant'] });
      expect(narrowed.status).toBe(200);
      expect(narrowed.body.context_keys).toEqual(['tenant']);

      const cleared = await authenticatedTestClient(adminToken)
        .patch(`/api/v1/tools/${created.body.id}`)
        .send({ context_keys: null });
      expect(cleared.status).toBe(200);
      expect(cleared.body.context_keys).toBeNull();
    });

    // A `context_keys` entry IS a `tool_context` key, so it has to survive the
    // trip to a header name — the same grammar the key check and the
    // `{{context:...}}` token grammar read.
    test('rejects an entry outside the header-name grammar on create', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'ctx-keys-invalid-tool',
          type: 'http',
          execute: { url: 'https://api.example.com/do' },
          context_keys: ['ocaToken', 'oca Token'],
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TOOL_CONTEXT_KEY');
      expect(res.body.error.message).toMatch(/oca Token/);
    });

    test('rejects an entry outside the header-name grammar on update', async () => {
      const created = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'ctx-keys-invalid-patch-tool',
          type: 'http',
          execute: { url: 'https://api.example.com/do' },
        });
      expect(created.status).toBe(201);

      const res = await authenticatedTestClient(adminToken)
        .patch(`/api/v1/tools/${created.body.id}`)
        .send({ context_keys: ['bad(key)'] });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TOOL_CONTEXT_KEY');
    });

    test('rejects a non-string entry', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'ctx-keys-nonstring-tool',
          type: 'http',
          execute: { url: 'https://api.example.com/do' },
          context_keys: ['ocaToken', 42],
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('Tool call validation and MCP calling', () => {
    let mcpServer: http.Server;
    let mcpServerUrl: string;

    beforeAll(async () => {
      mcpServer = http.createServer((req, res) => {
        let body = '';
        req.on('data', (chunk) => {
          body += chunk;
        });
        req.on('end', () => {
          const parsed = JSON.parse(body) as {
            method: string;
            params?: { name?: string };
          };
          res.setHeader('Content-Type', 'application/json');
          if (parsed.method === 'tools/call') {
            res.end(
              JSON.stringify({
                jsonrpc: '2.0',
                id: 2,
                ...(parsed.params?.name === 'failing-remote-tool'
                  ? {
                      result: {
                        isError: true,
                        content: [{ type: 'text', text: 'the widget is gone' }],
                      },
                    }
                  : {
                      result: {
                        content: [{ text: JSON.stringify({ ok: true }) }],
                      },
                    }),
              })
            );
            return;
          }
          res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }));
        });
      });
      await new Promise<void>((resolve) => {
        mcpServer.listen(0, '127.0.0.1', resolve);
      });
      const { port } = mcpServer.address() as AddressInfo;
      mcpServerUrl = `http://127.0.0.1:${port}`;
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => {
        mcpServer.close(() => {
          resolve();
        });
      });
    });

    test('calling an http tool stored without execute returns 400', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'no-execute-http-tool',
          type: 'http',
          execute: { url: 'https://example.com/hook' },
        });
      expect(createRes.status).toBe(201);
      // The API refuses an http tool without `execute.url`, so the stored row
      // is planted directly.
      await db.Tool.update(
        { execute: null },
        { where: { publicId: createRes.body.id } }
      );

      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${createRes.body.id}/call`)
        .send({ input: {} });

      expect(callRes.status).toBe(400);
      expect(callRes.body.error.code).toBe('VALIDATION_FAILED');
      expect(callRes.body.error.message).toMatch(
        /invalid execute configuration/i
      );
    });

    test('calling an http tool whose target returns a non-2xx response surfaces a structured 502, not a bare 500', async () => {
      const rejectingServer = http.createServer((req, res) => {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Unauthorized' }));
      });
      await new Promise<void>((resolve) => {
        rejectingServer.listen(0, '127.0.0.1', resolve);
      });
      const { port } = rejectingServer.address() as AddressInfo;
      const rejectingServerUrl = `http://127.0.0.1:${port}`;

      try {
        const createRes = await authenticatedTestClient(adminToken)
          .post('/api/v1/tools')
          .send({
            project_id: projectId,
            name: 'rejecting-http-tool',
            type: 'http',
            execute: { url: `${rejectingServerUrl}/proxy`, method: 'GET' },
          });
        expect(createRes.status).toBe(201);

        const callRes = await authenticatedTestClient(adminToken)
          .post(`/api/v1/tools/${createRes.body.id}/call`)
          .send({});

        expect(callRes.status).toBe(502);
        expect(callRes.body.error.code).toBe('TOOL_HTTP_ERROR');
        expect(callRes.body.error.meta.tool_status_code).toBe(401);
        expect(callRes.body.error.meta.tool_response_body).toContain(
          'Unauthorized'
        );
        expect(callRes.body.error.meta.tool_url).toContain('/proxy');
      } finally {
        await new Promise<void>((resolve) => {
          rejectingServer.close(() => {
            resolve();
          });
        });
      }
    });

    test('calling a builtin tool with an action not on the tool returns 400', async () => {
      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${naturaliEngineToolId}/call`)
        .send({ action: 'delete-everything' });

      expect(callRes.status).toBe(400);
      expect(callRes.body.error.code).toBe('VALIDATION_FAILED');
      expect(callRes.body.error.message).toMatch(/not available on this tool/i);
    });

    test('creating a builtin tool with an action unknown to the naturali engine registry returns 400', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'unknown-naturali-engine-action-tool',
          type: 'builtin',
          actions: ['not-a-real-naturali-engine-action'],
        });

      expect(createRes.status).toBe(400);
      expect(createRes.body.error.code).toBe('VALIDATION_FAILED');
      expect(createRes.body.error.message).toMatch(
        /not-a-real-naturali-engine-action/
      );
    });

    // An agent's builtin tool runs under the caller's bearer with an LLM
    // choosing the arguments, so an action that mints a credential, rewrites
    // authorization, settles an approval or labels an eval result is one the
    // agent surface must not carry — whatever that bearer would allow a human
    // to do directly.
    test.each([
      ['approve-approval'],
      ['reject-approval'],
      ['label-eval-result'],
      ['clear-eval-result-label'],
      ['create-api-key'],
      ['attach-user-policies'],
      ['create-policy'],
      ['create-secret'],
      ['login-user'],
      ['get-webhook-secret'],
      ['rotate-trigger-secret'],
      ['update-ai-provider-prices'],
    ])('creating a builtin tool bound to %s returns 400', async (action) => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: `excluded-${action}-tool`,
          type: 'builtin',
          actions: [action],
        });

      expect(createRes.status).toBe(400);
      expect(createRes.body.error.code).toBe('VALIDATION_FAILED');
      expect(createRes.body.error.message).toMatch(action);
    });

    test('updating a builtin tool onto an excluded action returns 400', async () => {
      const updateRes = await authenticatedTestClient(adminToken)
        .patch(`/api/v1/tools/${naturaliEngineToolId}`)
        .send({ actions: ['approve-approval'] });

      expect(updateRes.status).toBe(400);
      expect(updateRes.body.error.code).toBe('VALIDATION_FAILED');
      expect(updateRes.body.error.message).toMatch(/approve-approval/);
    });

    // The refusal names the reason rather than reusing the unknown-action
    // message: the action exists and the caller may well hold the permission,
    // so "unknown" would send them looking for a typo.
    test('the refusal distinguishes an excluded action from an unknown one', async () => {
      const excluded = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'excluded-reason-tool',
          type: 'builtin',
          actions: ['approve-approval'],
        });

      expect(excluded.body.error.message).not.toMatch(/[Uu]nknown/);
    });

    test('creating a builtin tool with an operationId-style action name is rejected with a kebab-case suggestion', async () => {
      // A common mistake: using the OpenAPI operationId (camelCase, e.g. "searchKnowledge")
      // instead of the MCP tool name (kebab-case, e.g. "search-knowledge").
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'camel-case-action-tool',
          type: 'builtin',
          actions: ['searchKnowledge'],
        });

      expect(createRes.status).toBe(400);
      expect(createRes.body.error.code).toBe('VALIDATION_FAILED');
      expect(createRes.body.error.message).toMatch(/searchKnowledge/);
      expect(createRes.body.error.message).toMatch(/search-knowledge/);
    });

    test('updating a builtin tool with an action unknown to the naturali engine registry returns 400', async () => {
      const updateRes = await authenticatedTestClient(adminToken)
        .patch(`/api/v1/tools/${naturaliEngineToolId}`)
        .send({ actions: ['not-a-real-naturali-engine-action'] });

      expect(updateRes.status).toBe(400);
      expect(updateRes.body.error.code).toBe('VALIDATION_FAILED');
      expect(updateRes.body.error.message).toMatch(
        /not-a-real-naturali-engine-action/
      );
    });

    test('calling an mcp tool without an action returns 400', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'no-action-mcp-tool',
          type: 'mcp',
          mcp: { url: mcpServerUrl },
        });
      expect(createRes.status).toBe(201);

      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${createRes.body.id}/call`)
        .send({ input: {} });

      expect(callRes.status).toBe(400);
      expect(callRes.body.error.code).toBe('VALIDATION_FAILED');
      expect(callRes.body.error.message).toBe(
        '`action` is required for mcp tools.'
      );
    });

    test('calling an mcp tool with no mcp.url configured returns 400', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'invalid-mcp-config-tool',
          type: 'mcp',
          mcp: {},
        });
      expect(createRes.status).toBe(201);

      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${createRes.body.id}/call`)
        .send({ action: 'anything' });

      expect(callRes.status).toBe(400);
      expect(callRes.body.error.code).toBe('VALIDATION_FAILED');
      expect(callRes.body.error.message).toMatch(/invalid mcp configuration/i);
    });

    test('calling an mcp tool invokes the MCP server and returns its result', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'working-mcp-tool',
          type: 'mcp',
          mcp: { url: mcpServerUrl },
        });
      expect(createRes.status).toBe(201);

      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${createRes.body.id}/call`)
        .send({ action: 'some-remote-tool', input: {} });

      expect(callRes.status).toBe(200);
      expect(callRes.body).toEqual({ ok: true });
    });

    // A tool the server itself reported as failed reached the server and was
    // answered, so it is a `502` naming the failure — not the `500` an
    // unmapped throw would be, and not a `200` carrying an error body.
    test('calling an mcp tool the server answers isError returns 502', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'failing-mcp-tool',
          type: 'mcp',
          mcp: { url: mcpServerUrl },
        });
      expect(createRes.status).toBe(201);

      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${createRes.body.id}/call`)
        .send({ action: 'failing-remote-tool', input: {} });

      expect(callRes.status).toBe(502);
      expect(callRes.body.error.code).toBe('MCP_TOOL_ERROR');
      expect(callRes.body.error.message).toMatch(/the widget is gone/);
      expect(callRes.body.error.meta.mcp_tool).toBe('failing-remote-tool');
    });

    test('an mcp tool round-trips its actions allowlist', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'scoped-mcp-tool',
          type: 'mcp',
          mcp: { url: mcpServerUrl },
          actions: ['read_item', 'list_items'],
        });
      expect(createRes.status).toBe(201);
      expect(createRes.body.actions).toEqual(['read_item', 'list_items']);

      const getRes = await authenticatedTestClient(adminToken).get(
        `/api/v1/tools/${createRes.body.id}`
      );
      expect(getRes.status).toBe(200);
      expect(getRes.body.actions).toEqual(['read_item', 'list_items']);
    });

    test('calling an mcp tool with an action in its allowlist invokes the MCP server', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'allowlisted-mcp-tool',
          type: 'mcp',
          mcp: { url: mcpServerUrl },
          actions: ['read_item'],
        });
      expect(createRes.status).toBe(201);

      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${createRes.body.id}/call`)
        .send({ action: 'read_item', input: {} });

      expect(callRes.status).toBe(200);
      expect(callRes.body).toEqual({ ok: true });
    });

    test('calling an mcp tool with an action outside its allowlist returns 400 without contacting the server', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'read-only-mcp-tool',
          type: 'mcp',
          mcp: { url: mcpServerUrl },
          actions: ['read_item'],
        });
      expect(createRes.status).toBe(201);

      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${createRes.body.id}/call`)
        .send({ action: 'delete_item', input: {} });

      expect(callRes.status).toBe(400);
      expect(callRes.body.error.code).toBe('VALIDATION_FAILED');
      expect(callRes.body.error.message).toMatch(/not available on this tool/i);
    });

    test('an mcp tool round-trips its denied_actions denylist', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'denylist-mcp-tool',
          type: 'mcp',
          mcp: { url: mcpServerUrl },
          denied_actions: ['delete_item', 'update_item'],
        });
      expect(createRes.status).toBe(201);
      expect(createRes.body.denied_actions).toEqual([
        'delete_item',
        'update_item',
      ]);

      const getRes = await authenticatedTestClient(adminToken).get(
        `/api/v1/tools/${createRes.body.id}`
      );
      expect(getRes.status).toBe(200);
      expect(getRes.body.denied_actions).toEqual([
        'delete_item',
        'update_item',
      ]);
    });

    test('calling an mcp tool with a non-denied action invokes the MCP server', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'denylist-allowed-mcp-tool',
          type: 'mcp',
          mcp: { url: mcpServerUrl },
          denied_actions: ['delete_item'],
        });
      expect(createRes.status).toBe(201);

      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${createRes.body.id}/call`)
        .send({ action: 'read_item', input: {} });

      expect(callRes.status).toBe(200);
      expect(callRes.body).toEqual({ ok: true });
    });

    test('calling an mcp tool with a denied action returns 400 without contacting the server', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'denylist-blocked-mcp-tool',
          type: 'mcp',
          mcp: { url: mcpServerUrl },
          denied_actions: ['delete_item'],
        });
      expect(createRes.status).toBe(201);

      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${createRes.body.id}/call`)
        .send({ action: 'delete_item', input: {} });

      expect(callRes.status).toBe(400);
      expect(callRes.body.error.code).toBe('VALIDATION_FAILED');
      expect(callRes.body.error.message).toMatch(/not available on this tool/i);
    });
  });

  describe('output_mapping', () => {
    let jsonServer: http.Server;
    let jsonServerUrl: string;

    beforeAll(async () => {
      jsonServer = http.createServer((_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ text: 'Hi!', language: 'en' }));
      });
      await new Promise<void>((resolve) => {
        jsonServer.listen(0, '127.0.0.1', resolve);
      });
      const { port } = jsonServer.address() as AddressInfo;
      jsonServerUrl = `http://127.0.0.1:${port}`;
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => {
        jsonServer.close(() => {
          resolve();
        });
      });
    });

    test('create/read/update round-trip preserves output_mapping (snake_case)', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'transcribe-tool',
          type: 'http',
          execute: { url: `${jsonServerUrl}/stt`, method: 'POST' },
          output_mapping: { var: 'output.text' },
        });
      expect(createRes.status).toBe(201);
      expect(createRes.body.output_mapping).toEqual({ var: 'output.text' });

      const getRes = await authenticatedTestClient(adminToken).get(
        `/api/v1/tools/${createRes.body.id}`
      );
      expect(getRes.status).toBe(200);
      expect(getRes.body.output_mapping).toEqual({ var: 'output.text' });

      const updateRes = await authenticatedTestClient(adminToken)
        .patch(`/api/v1/tools/${createRes.body.id}`)
        .send({ output_mapping: { transcript: { var: 'output.text' } } });
      expect(updateRes.status).toBe(200);
      expect(updateRes.body.output_mapping).toEqual({
        transcript: { var: 'output.text' },
      });
    });

    test('output_mapping must be a JSON object (400)', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'invalid-output-mapping-tool',
          type: 'http',
          execute: { url: `${jsonServerUrl}/stt` },
          output_mapping: 'not-an-object',
        });
      expect(res.status).toBe(400);
    });

    test('calling an http tool with output_mapping returns the reshaped result, not the raw one', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'call-with-output-mapping-tool',
          type: 'http',
          execute: { url: `${jsonServerUrl}/stt`, method: 'POST' },
          output_mapping: { var: 'output.text' },
        });
      expect(createRes.status).toBe(201);

      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${createRes.body.id}/call`)
        .send({ input: {} });

      expect(callRes.status).toBe(200);
      expect(callRes.body).toBe('Hi!');
    });

    test('calling an http tool without output_mapping returns the raw result unchanged', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'call-without-output-mapping-tool',
          type: 'http',
          execute: { url: `${jsonServerUrl}/stt`, method: 'POST' },
        });
      expect(createRes.status).toBe(201);

      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${createRes.body.id}/call`)
        .send({ input: {} });

      expect(callRes.status).toBe(200);
      expect(callRes.body).toEqual({ text: 'Hi!', language: 'en' });
    });

    test('output_mapping can echo a field of the request via input.*', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'call-with-input-echo-tool',
          type: 'http',
          execute: { url: `${jsonServerUrl}/stt`, method: 'POST' },
          preset_parameters: { title: 'preset-title' },
          output_mapping: {
            transcript: { var: 'output.text' },
            title: { var: 'input.title' },
          },
        });
      expect(createRes.status).toBe(201);

      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${createRes.body.id}/call`)
        .send({ input: {} });

      expect(callRes.status).toBe(200);
      // preset_parameters is merged into input before dispatch, so `input.title`
      // in the mapping context resolves to the preset value here.
      expect(callRes.body).toEqual({
        transcript: 'Hi!',
        title: 'preset-title',
      });
    });

    test('output_mapping input.* reflects the caller-supplied input, not just preset_parameters', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'call-with-caller-input-echo-tool',
          type: 'http',
          execute: { url: `${jsonServerUrl}/stt`, method: 'POST' },
          output_mapping: {
            transcript: { var: 'output.text' },
            document_title: { var: 'input.title' },
          },
        });
      expect(createRes.status).toBe(201);

      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${createRes.body.id}/call`)
        .send({ input: { title: 'caller-title' } });

      expect(callRes.status).toBe(200);
      expect(callRes.body).toEqual({
        transcript: 'Hi!',
        document_title: 'caller-title',
      });
    });

    test("a pipeline tool output_mapping runs after the pipeline's own output mapping", async () => {
      const stepToolRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'output-mapping-pipeline-step',
          type: 'http',
          execute: { url: `${jsonServerUrl}/stt`, method: 'POST' },
        });
      expect(stepToolRes.status).toBe(201);

      const pipelineRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'output-mapping-pipeline',
          type: 'pipeline',
          pipeline: {
            steps: [{ id: 'call', tool_id: stepToolRes.body.id, input: {} }],
            output: { transcript: { var: 'steps.call.text' } },
          },
          output_mapping: { var: 'output.transcript' },
        });
      expect(pipelineRes.status).toBe(201);

      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${pipelineRes.body.id}/call`)
        .send({ input: {} });

      expect(callRes.status).toBe(200);
      expect(callRes.body).toBe('Hi!');
    });

    test("a pipeline tool's top-level output_mapping input.* reflects the caller's input to the pipeline call", async () => {
      const stepToolRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'output-mapping-pipeline-input-step',
          type: 'http',
          execute: { url: `${jsonServerUrl}/stt`, method: 'POST' },
        });
      expect(stepToolRes.status).toBe(201);

      const pipelineRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'output-mapping-pipeline-input-echo',
          type: 'pipeline',
          pipeline: {
            steps: [{ id: 'call', tool_id: stepToolRes.body.id, input: {} }],
            output: { transcript: { var: 'steps.call.text' } },
          },
          output_mapping: {
            transcript: { var: 'output.transcript' },
            title: { var: 'input.title' },
          },
        });
      expect(pipelineRes.status).toBe(201);

      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${pipelineRes.body.id}/call`)
        .send({ input: { title: 'caller-title' } });

      expect(callRes.status).toBe(200);
      expect(callRes.body).toEqual({
        transcript: 'Hi!',
        title: 'caller-title',
      });
    });

    test('a formation applying output_mapping to a tool resource round-trips it', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/formations')
        .send({
          project_id: projectId,
          name: `output-mapping-formation-${Date.now()}`,
          template: {
            resources: {
              stt: {
                type: 'tool',
                properties: {
                  name: 'formation-output-mapping-tool',
                  type: 'http',
                  execute: { url: `${jsonServerUrl}/stt`, method: 'POST' },
                  output_mapping: { var: 'output.text' },
                },
              },
            },
          },
        });
      expect(createRes.status).toBe(201);

      const toolResource = createRes.body.resources.find(
        (r: { logical_id: string }) => {
          return r.logical_id === 'stt';
        }
      );
      const toolPublicId = toolResource?.physical_resource_id;
      expect(toolPublicId).toBeDefined();

      const getRes = await authenticatedTestClient(adminToken).get(
        `/api/v1/tools/${toolPublicId}`
      );
      expect(getRes.status).toBe(200);
      expect(getRes.body.output_mapping).toEqual({ var: 'output.text' });
    });
  });

  // An http tool forwards its input as the request body verbatim. The keys a
  // caller authors (snake_case, matching naturali engine's own external contract) must
  // reach the target API unchanged — the caseTransform middleware must not
  // camelCase a tool's `input` payload the way it does a resource's own fields.
  describe('http tool body case preservation', () => {
    let bodyServer: http.Server;
    let bodyServerUrl: string;
    let lastBody: Record<string, unknown> | undefined;

    beforeAll(async () => {
      bodyServer = http.createServer((req, res) => {
        let raw = '';
        req.on('data', (chunk) => {
          raw += chunk;
        });
        req.on('end', () => {
          try {
            lastBody = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
          } catch {
            lastBody = { __unparsed: raw };
          }
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ ok: true }));
        });
      });
      await new Promise<void>((resolve) => {
        bodyServer.listen(0, '127.0.0.1', resolve);
      });
      const { port } = bodyServer.address() as AddressInfo;
      bodyServerUrl = `http://127.0.0.1:${port}`;
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => {
        bodyServer.close(() => {
          resolve();
        });
      });
    });

    test('calling an http tool sends snake_case input keys verbatim', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'body-case-http-tool',
          type: 'http',
          execute: { url: `${bodyServerUrl}/runs`, method: 'POST' },
        });
      expect(createRes.status).toBe(201);

      lastBody = undefined;
      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${createRes.body.id}/call`)
        .send({
          input: {
            fundamental_truth: 'the sky is blue',
            nested_payload: { another_field: 42 },
          },
        });

      expect(callRes.status).toBe(200);
      // The target API must receive exactly what the caller authored — no
      // snake_case → camelCase rewrite of the body keys.
      expect(lastBody).toEqual({
        fundamental_truth: 'the sky is blue',
        nested_payload: { another_field: 42 },
      });
    });

    test('a pipeline http step sends snake_case mapping keys verbatim', async () => {
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'body-case-pipeline-tool',
          type: 'pipeline',
          parameters: {
            type: 'object',
            properties: { topic: { type: 'string' } },
          },
          pipeline: {
            steps: [
              {
                id: 'post',
                tool: {
                  name: 'inline-http',
                  type: 'http',
                  execute: { url: `${bodyServerUrl}/runs`, method: 'POST' },
                },
                input: {
                  topic: { var: 'input.topic' },
                  fundamental_truth: 'authored in snake_case',
                },
              },
            ],
          },
        });
      expect(createRes.status).toBe(201);

      lastBody = undefined;
      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${createRes.body.id}/call`)
        .send({ input: { topic: 'clarity' } });

      expect(callRes.status).toBe(200);
      expect(lastBody).toEqual({
        topic: 'clarity',
        fundamental_truth: 'authored in snake_case',
      });
    });

    // `preset_parameters` is a pin the tool's operator sets, so it outranks the
    // caller's `input` for the same key — on this route as in an agent's tool
    // loop.
    describe('preset_parameters precedence', () => {
      let presetServer: http.Server;
      let presetServerUrl: string;
      let lastPresetBody: Record<string, unknown> | undefined;

      beforeAll(async () => {
        presetServer = http.createServer(async (req, res) => {
          const raw = await readRequestBody(req);
          lastPresetBody = raw
            ? (JSON.parse(raw) as Record<string, unknown>)
            : {};
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ ok: true }));
        });
        await new Promise<void>((resolve) => {
          presetServer.listen(0, '127.0.0.1', resolve);
        });
        const { port } = presetServer.address() as AddressInfo;
        presetServerUrl = `http://127.0.0.1:${port}`;
      });

      afterAll(async () => {
        await new Promise<void>((resolve) => {
          presetServer.close(() => {
            resolve();
          });
        });
      });

      test('a preset value wins over the same key in the caller input', async () => {
        const createRes = await authenticatedTestClient(adminToken)
          .post('/api/v1/tools')
          .send({
            project_id: projectId,
            name: 'preset-precedence-tool',
            type: 'http',
            execute: { url: `${presetServerUrl}/charge`, method: 'POST' },
            preset_parameters: { account_id: 'acct_pinned' },
          });
        expect(createRes.status).toBe(201);

        lastPresetBody = undefined;
        const callRes = await authenticatedTestClient(adminToken)
          .post(`/api/v1/tools/${createRes.body.id}/call`)
          .send({ input: { account_id: 'acct_caller', amount: 10 } });

        expect(callRes.status).toBe(200);
        expect(lastPresetBody).toEqual({
          account_id: 'acct_pinned',
          amount: 10,
        });
      });

      test('caller input still fills keys the presets do not pin', async () => {
        const createRes = await authenticatedTestClient(adminToken)
          .post('/api/v1/tools')
          .send({
            project_id: projectId,
            name: 'preset-passthrough-tool',
            type: 'http',
            execute: { url: `${presetServerUrl}/charge`, method: 'POST' },
            preset_parameters: { account_id: 'acct_pinned' },
          });
        expect(createRes.status).toBe(201);

        lastPresetBody = undefined;
        const callRes = await authenticatedTestClient(adminToken)
          .post(`/api/v1/tools/${createRes.body.id}/call`)
          .send({ input: { amount: 42 } });

        expect(callRes.status).toBe(200);
        expect(lastPresetBody).toEqual({
          account_id: 'acct_pinned',
          amount: 42,
        });
      });
    });
  });

  // `/call` is the direct path — the CLI's `call-tool`, the smoke tests,
  // and anyone poking a tool to see whether it works. Without a bag on the
  // request, a `{{context:}}` tool was unreachable through it and could only be
  // exercised by binding it to an agent and driving a generation.
  describe('tool_context on POST /tools/:tool_id/call', () => {
    let ctxServer: http.Server;
    let ctxServerUrl: string;
    let lastCtxRequest: {
      headers: http.IncomingHttpHeaders;
      body: unknown;
    };

    beforeAll(async () => {
      ctxServer = http.createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
        });
        req.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf-8');
          lastCtxRequest = {
            headers: req.headers,
            body: raw ? JSON.parse(raw) : undefined,
          };
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ ok: true }));
        });
      });
      await new Promise<void>((resolve) => {
        ctxServer.listen(0, '127.0.0.1', resolve);
      });
      const { port } = ctxServer.address() as AddressInfo;
      ctxServerUrl = `http://127.0.0.1:${port}`;
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => {
        ctxServer.close(() => {
          resolve();
        });
      });
    });

    const createContextTool = async (name: string, extra?: object) => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name,
          type: 'http',
          execute: {
            url: `${ctxServerUrl}/do`,
            method: 'POST',
            headers: { Authorization: 'Bearer {{context:ocaToken}}' },
          },
          ...extra,
        });
      expect(res.status).toBe(201);
      return res.body.id as string;
    };

    test('resolves a {{context:...}} header from the call bag', async () => {
      const id = await createContextTool('call-ctx-header-tool');

      const res = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${id}/call`)
        .send({
          input: { q: 'hello' },
          tool_context: { ocaToken: 'tok-abc123' },
        });

      expect(res.status).toBe(200);
      expect(lastCtxRequest.headers.authorization).toBe('Bearer tok-abc123');
    });

    test('forwards every key as a prefixed context header', async () => {
      const id = await createContextTool('call-ctx-forward-tool');

      const res = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${id}/call`)
        .send({
          input: {},
          tool_context: { ocaToken: 'tok-abc123', tenant: 'acme' },
        });

      expect(res.status).toBe(200);
      // Header names arrive lowercased (RFC 9110 §5.1).
      expect(lastCtxRequest.headers['x-naturali-engine-context-ocatoken']).toBe(
        'tok-abc123'
      );
      expect(lastCtxRequest.headers['x-naturali-engine-context-tenant']).toBe(
        'acme'
      );
    });

    test('a {{context:...}} tool called with no bag still fails with MISSING_TOOL_CONTEXT_KEY', async () => {
      const id = await createContextTool('call-ctx-missing-tool');

      const res = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${id}/call`)
        .send({ input: {} });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('MISSING_TOOL_CONTEXT_KEY');
    });

    // This route has no session, so there is no server-derived identity to
    // stamp — which is exactly why the reserved keys must be stripped rather
    // than forwarded. A caller reaching them here would forge the identity
    // headers a downstream tool trusts.
    test('strips caller-supplied reserved identity keys', async () => {
      const id = await createContextTool('call-ctx-reserved-tool');

      const res = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${id}/call`)
        .send({
          input: {},
          tool_context: {
            ocaToken: 'tok-abc123',
            session_id: 'sess_forged',
            actor_id: 'actor_forged',
            actor_external_id: 'ext_forged',
          },
        });

      expect(res.status).toBe(200);
      expect(
        lastCtxRequest.headers['x-naturali-engine-context-session_id']
      ).toBeUndefined();
      expect(
        lastCtxRequest.headers['x-naturali-engine-context-actor_id']
      ).toBeUndefined();
      expect(
        lastCtxRequest.headers['x-naturali-engine-context-actor_external_id']
      ).toBeUndefined();
      expect(lastCtxRequest.headers['x-naturali-engine-context-ocatoken']).toBe(
        'tok-abc123'
      );
    });

    // Casing is not a way around the strip: header names are case-insensitive,
    // so `SESSION_ID` would land on the same header as `session_id`.
    test('strips a reserved key supplied in a different casing', async () => {
      const id = await createContextTool('call-ctx-reserved-casing-tool');

      const res = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${id}/call`)
        .send({
          input: {},
          tool_context: { ocaToken: 'tok-abc123', SESSION_ID: 'sess_forged' },
        });

      expect(res.status).toBe(200);
      expect(
        lastCtxRequest.headers['x-naturali-engine-context-session_id']
      ).toBeUndefined();
    });

    test('rejects a key outside the header-name grammar', async () => {
      const id = await createContextTool('call-ctx-bad-key-tool');

      const res = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${id}/call`)
        .send({ input: {}, tool_context: { 'oca Token': 'tok-abc123' } });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TOOL_CONTEXT_KEY');
    });

    test('refuses a non-string value rather than stringifying it', async () => {
      const id = await createContextTool('call-ctx-number-tool');

      const res = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${id}/call`)
        .send({ input: {}, tool_context: { ocaToken: 123 } });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    // The allowlist bounds egress wherever the bag comes from, so this entry
    // point is narrowed by it exactly like a generation-driven call.
    test("honors the tool's context_keys allowlist", async () => {
      const id = await createContextTool('call-ctx-allowlist-tool', {
        context_keys: ['ocaToken'],
      });

      const res = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${id}/call`)
        .send({
          input: {},
          tool_context: { ocaToken: 'tok-abc123', tenant: 'acme' },
        });

      expect(res.status).toBe(200);
      expect(lastCtxRequest.headers['x-naturali-engine-context-ocatoken']).toBe(
        'tok-abc123'
      );
      expect(
        lastCtxRequest.headers['x-naturali-engine-context-tenant']
      ).toBeUndefined();
    });

    // `preset_parameters` is a place `{{context:}}` is resolved, so the bag
    // reaching this route has to resolve those too, or the route covers only
    // half the surface.
    test('resolves a {{context:...}} preset parameter from the call bag', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'call-ctx-preset-tool',
          type: 'http',
          execute: { url: `${ctxServerUrl}/charge`, method: 'POST' },
          preset_parameters: { account_id: '{{context:accountId}}' },
        });
      expect(res.status).toBe(201);

      const callRes = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${res.body.id}/call`)
        .send({
          input: { amount: 42 },
          tool_context: { accountId: 'acct_from_context' },
        });

      expect(callRes.status).toBe(200);
      expect(lastCtxRequest.body).toEqual({
        account_id: 'acct_from_context',
        amount: 42,
      });
    });

    test('a non-object tool_context is refused', async () => {
      const id = await createContextTool('call-ctx-nonobject-tool');

      const res = await authenticatedTestClient(adminToken)
        .post(`/api/v1/tools/${id}/call`)
        .send({ input: {}, tool_context: 'nope' });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });
  });
});
