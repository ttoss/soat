import type { Server, ServerResponse } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { authenticatedTestClient, loginAs, testClient } from '../../testClient';

/**
 * A resource of the grantee project that starts a resource another project
 * shares with it — an ingestion rule's converter, a trigger's target, a
 * playbook's executor — is judged on the shared resource's one name,
 * `srn:project/<publisher>/<type>/<id>`, so a grantee policy naming that name
 * grants the start and a `Deny` naming it refuses it.
 */
describe('Starts of a shared resource', () => {
  let providerStub: Server;
  let toolStub: Server;
  let adminToken: string;
  let publisherId: string;
  let granteeId: string;
  let sharedAgentId: string;
  let sharedToolId: string;
  let globCount = 0;

  const admin = () => {
    return authenticatedTestClient(adminToken);
  };

  const publisherSrn = (type: 'agent' | 'tool', id: string) => {
    return `srn:project/${publisherId}/${type}/${id}`;
  };

  const listen = async (server: Server): Promise<string> => {
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = server.address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  };

  const close = (server: Server) => {
    return new Promise<void>((resolve) => {
      server.close(() => {
        return resolve();
      });
    });
  };

  const respondWith = (body: unknown) => {
    return createServer((req, res: ServerResponse) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      });
    });
  };

  const granteePolicy = async (statement: Record<string, unknown>[]) => {
    const policy = await admin()
      .post('/api/v1/policies')
      .send({ project_id: granteeId, document: { statement } });
    expect(policy.status).toBe(201);
    return policy.body.id as string;
  };

  const shareAccepted = async (args: {
    type: 'agent' | 'tool';
    id: string;
  }) => {
    const share = await admin()
      .post('/api/v1/shares')
      .send({
        project_id: publisherId,
        resource: publisherSrn(args.type, args.id),
        grantee: granteeId,
      });
    expect(share.status).toBe(201);
    const accepted = await admin()
      .post(`/api/v1/shares/${share.body.id}/accept`)
      .send({ project_id: granteeId });
    expect(accepted.status).toBe(200);
  };

  /** Ingests a file the grantee's rule converts with `converter`. */
  const convert = async (args: {
    policyId: string;
    converter: { agent_id: string } | { tool_id: string };
  }) => {
    globCount += 1;
    const glob = `image/x-shared-start-${globCount}`;
    const rule = await admin()
      .post('/api/v1/ingestion-rules')
      .send({
        project_id: granteeId,
        policy_ids: [args.policyId],
        content_type_glob: glob,
        ...args.converter,
      });
    expect(rule.status).toBe(201);
    const file = await admin()
      .post('/api/v1/files/upload')
      .attach('file', Buffer.from('bytes'), {
        filename: `scan-${globCount}.bin`,
        contentType: glob,
      })
      .field('project_id', granteeId);
    expect(file.status).toBe(201);
    const document = await admin()
      .post('/api/v1/documents/ingest?wait=true')
      .send({ project_id: granteeId, file_id: file.body.id });
    const status = await admin().get(
      `/api/v1/documents/${document.body.id}/status`
    );
    return { status: document.body.status, error: status.body.error };
  };

  beforeAll(async () => {
    providerStub = createServer((req, res: ServerResponse) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'msg_stub',
            type: 'message',
            role: 'assistant',
            model: 'claude-haiku-4-5',
            content: [{ type: 'text', text: 'converted by the agent' }],
            stop_reason: 'end_turn',
            stop_sequence: null,
            usage: { input_tokens: 4, output_tokens: 2 },
          })
        );
      });
    });
    toolStub = respondWith('converted by the tool');
    const providerBaseUrl = await listen(providerStub);
    const toolUrl = `${await listen(toolStub)}/convert`;

    await testClient
      .post('/api/v1/users/bootstrap')
      .send({ username: 'sharedstartadmin', password: 'supersecret' });
    adminToken = await loginAs('sharedstartadmin', 'supersecret');

    publisherId = (
      await admin().post('/api/v1/projects').send({ name: 'Publisher' })
    ).body.id;
    granteeId = (
      await admin().post('/api/v1/projects').send({ name: 'Grantee' })
    ).body.id;

    const secret = await admin().post('/api/v1/secrets').send({
      project_id: publisherId,
      name: 'Publisher Provider Key',
      value: 'sk-publisher',
    });
    const provider = await admin().post('/api/v1/ai-providers').send({
      project_id: publisherId,
      name: 'Publisher Anthropic',
      provider: 'anthropic',
      default_model: 'claude-haiku-4-5',
      secret_id: secret.body.id,
      base_url: providerBaseUrl,
    });
    expect(provider.status).toBe(201);

    const agent = await admin().post('/api/v1/agents').send({
      project_id: publisherId,
      name: 'Shared converter agent',
      ai_provider_id: provider.body.id,
      model: 'claude-haiku-4-5',
    });
    expect(agent.status).toBe(201);
    sharedAgentId = agent.body.id;

    const tool = await admin()
      .post('/api/v1/tools')
      .send({
        project_id: publisherId,
        name: 'sharedConverterTool',
        type: 'http',
        parameters: { type: 'object', properties: {} },
        execute: { url: toolUrl, method: 'POST' },
      });
    expect(tool.status).toBe(201);
    sharedToolId = tool.body.id;

    await shareAccepted({ type: 'agent', id: sharedAgentId });
    await shareAccepted({ type: 'tool', id: sharedToolId });
  });

  afterAll(async () => {
    await close(providerStub);
    await close(toolStub);
  });

  describe('an ingestion rule in the grantee project', () => {
    test('converts with a shared agent its policy_ids allow by the publisher name', async () => {
      const policyId = await granteePolicy([
        {
          effect: 'Allow',
          action: ['agents:CreateAgentGeneration'],
          resource: [publisherSrn('agent', sharedAgentId)],
        },
      ]);

      const result = await convert({
        policyId,
        converter: { agent_id: sharedAgentId },
      });

      expect(result).toEqual({ status: 'ready', error: undefined });
    });

    test('converts with a shared tool its policy_ids allow by the publisher name', async () => {
      const policyId = await granteePolicy([
        {
          effect: 'Allow',
          action: ['tools:CallTool'],
          resource: [publisherSrn('tool', sharedToolId)],
        },
      ]);

      const result = await convert({
        policyId,
        converter: { tool_id: sharedToolId },
      });

      expect(result).toEqual({ status: 'ready', error: undefined });
    });

    test('is refused by a Deny naming the shared agent by the publisher name', async () => {
      const policyId = await granteePolicy([
        { effect: 'Allow', action: ['agents:*'] },
        {
          effect: 'Deny',
          action: ['agents:CreateAgentGeneration'],
          resource: [publisherSrn('agent', sharedAgentId)],
        },
      ]);

      const result = await convert({
        policyId,
        converter: { agent_id: sharedAgentId },
      });

      expect(result.status).toBe('failed');
      expect(result.error.message).toContain(
        publisherSrn('agent', sharedAgentId)
      );
    });

    test('is refused by a policy naming the shared agent under the grantee project', async () => {
      const policyId = await granteePolicy([
        {
          effect: 'Allow',
          action: ['agents:CreateAgentGeneration'],
          resource: [`srn:project/${granteeId}/agent/${sharedAgentId}`],
        },
      ]);

      const result = await convert({
        policyId,
        converter: { agent_id: sharedAgentId },
      });

      expect(result.status).toBe('failed');
    });
  });

  describe('a writer in the grantee project', () => {
    /** A grantee key holding one policy, which the written resource carries. */
    const writerUnder = async (statement: Record<string, unknown>[]) => {
      const policyId = await granteePolicy(statement);
      const key = await admin()
        .post('/api/v1/api-keys')
        .send({
          name: `writer ${policyId}`,
          project_id: granteeId,
          policy_ids: [policyId],
        });
      expect(key.status).toBe(201);
      return {
        policyId,
        client: authenticatedTestClient(key.body.key as string),
      };
    };

    test('creates a trigger starting a shared tool it may call by the publisher name', async () => {
      const writer = await writerUnder([
        { effect: 'Allow', action: ['triggers:CreateTrigger'] },
        {
          effect: 'Allow',
          action: ['tools:CallTool'],
          resource: [publisherSrn('tool', sharedToolId)],
        },
      ]);

      const res = await writer.client.post('/api/v1/triggers').send({
        policy_ids: [writer.policyId],
        name: 'shared-tool-trigger',
        type: 'webhook',
        target_type: 'tool',
        target_id: sharedToolId,
      });

      expect(res.body.error).toBeUndefined();
      expect(res.status).toBe(201);
    });

    test('creates an ingestion rule converting with a shared tool it may call by the publisher name', async () => {
      const writer = await writerUnder([
        { effect: 'Allow', action: ['ingestion-rules:CreateIngestionRule'] },
        {
          effect: 'Allow',
          action: ['tools:CallTool'],
          resource: [publisherSrn('tool', sharedToolId)],
        },
      ]);

      const res = await writer.client.post('/api/v1/ingestion-rules').send({
        policy_ids: [writer.policyId],
        content_type_glob: 'image/x-shared-writer',
        tool_id: sharedToolId,
      });

      expect(res.body.error).toBeUndefined();
      expect(res.status).toBe(201);
    });
  });

  describe('a playbook in the grantee project', () => {
    test('accepts a shared tool executor its policy_ids allow by the publisher name', async () => {
      const policyId = await granteePolicy([
        {
          effect: 'Allow',
          action: ['tools:CallTool'],
          resource: [publisherSrn('tool', sharedToolId)],
        },
      ]);

      const res = await admin()
        .post('/api/v1/playbooks/validate')
        .send({
          project_id: granteeId,
          policy_ids: [policyId],
          definition: {
            nodes: [
              {
                id: 'run',
                title: 'Run',
                kind: 'execute',
                final: true,
                inputs: [],
                executor: { type: 'tool', id: sharedToolId },
              },
            ],
          },
        });

      expect(res.status).toBe(200);
      expect(res.body.problems).toEqual([]);
    });
  });
});
