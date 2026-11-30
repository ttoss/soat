import { db } from 'src/db';
import { getGenerationPendingState } from 'src/lib/generationPendingState';
import { NO_PROVENANCE } from 'src/lib/generationProvenance';
import {
  createGenerationRecord,
  updateGenerationRecord,
} from 'src/lib/generations';
import { getMergedOpenApiSpec } from 'src/lib/openapiSpec';

import { settleTestGeneration } from '../../fixtures/settledGeneration';
import { mockCreateGeneration } from '../../setupTestsAfterEnv';
import { authenticatedTestClient, loginAs, testClient } from '../../testClient';

/**
 * Error surfacing on generation failure:
 * - upstream provider errors are mapped to 502 AI_PROVIDER_ERROR
 * - failed generations are persisted with status 'failed' and an error payload
 * - traces record the error of failed generations
 * - GET /api/v1/generations/:generation_id exposes generation records
 */
describe('Generations', () => {
  let adminToken: string;
  let userToken: string;
  let noPermToken: string;
  let agentId: string;
  let projectId: string;
  let failedGenerationId: string;
  let failedTraceId: string;

  beforeAll(async () => {
    const bootstrapRes = await testClient
      .post('/api/v1/users/bootstrap')
      .send({ username: 'generationsadmin', password: 'supersecret' });

    if (bootstrapRes.status === 201) {
      adminToken = await loginAs('generationsadmin', 'supersecret');
    } else {
      adminToken = await loginAs('admin', 'supersecret');
    }

    const userRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/users')
      .send({ username: 'generationsuser', password: 'generationspass' });
    userToken = await loginAs('generationsuser', 'generationspass');

    await authenticatedTestClient(adminToken)
      .post('/api/v1/users')
      .send({ username: 'generationsnoperm', password: 'generationsnopass' });
    noPermToken = await loginAs('generationsnoperm', 'generationsnopass');

    const projectRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/projects')
      .send({ name: 'Generations Test Project' });
    projectId = projectRes.body.id;

    const policyRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/policies')
      .send({
        document: {
          statement: [
            {
              effect: 'Allow',
              action: [
                'agents:CreateAgent',
                'agents:CreateAgentGeneration',
                'generations:GetGeneration',
                'generations:ListGenerations',
                'generations:UpdateGeneration',
                'generations:PurgeGenerationContent',
                'traces:GetTrace',
              ],
            },
          ],
        },
      });
    await authenticatedTestClient(adminToken)
      .put(`/api/v1/users/${userRes.body.id}/policies`)
      .send({ policy_ids: [policyRes.body.id] });

    // Provider pointing at an unreachable endpoint so a real generation
    // attempt fails with an upstream provider (API call) error.
    const aiProvRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/ai-providers')
      .send({
        project_id: projectId,
        name: 'Unreachable Provider',
        provider: 'ollama',
        default_model: 'llama3.2',
        base_url: 'http://127.0.0.1:9/v1',
      });

    const agentRes = await authenticatedTestClient(userToken)
      .post('/api/v1/agents')
      .send({
        ai_provider_id: aiProvRes.body.id,
        project_id: projectId,
        name: 'Generations Failing Agent',
      });
    agentId = agentRes.body.id;
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('provider failure surfacing on POST /api/v1/agents/:agent_id/generate?wait=true', () => {
    test('returns 502 AI_PROVIDER_ERROR with generation and trace IDs in meta', async () => {
      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/agents/${agentId}/generate?wait=true`)
        .send({ messages: [{ role: 'user', content: 'hello' }] });

      expect(response.status).toBe(502);
      expect(response.body.error.code).toBe('AI_PROVIDER_ERROR');
      expect(response.body.error.message).toBeDefined();
      expect(response.body.error.meta.generation_id).toBeDefined();
      expect(response.body.error.meta.trace_id).toBeDefined();

      failedGenerationId = response.body.error.meta.generation_id;
      failedTraceId = response.body.error.meta.trace_id;
    }, 60000);

    test('persists the failed generation with status failed and an error payload', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/generations/${failedGenerationId}`
      );

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(failedGenerationId);
      expect(response.body.status).toBe('failed');
      expect(response.body.error).toBeDefined();
      expect(response.body.error.message).toBeDefined();
      expect(response.body.trace_id).toBe(failedTraceId);
      expect(response.body.agent_id).toBe(agentId);
      expect(response.body.completed_at).toBeDefined();
    });

    // A generation nothing dispatched through a session names neither, so a
    // consumer reading the pair can tell "no end user" from "not reported".
    test('a generation outside a session names no session or actor', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/generations/${failedGenerationId}`
      );

      expect(response.status).toBe(200);
      expect(response.body.session_id).toBeNull();
      expect(response.body.actor_id).toBeNull();
    });

    test('records the error on the trace', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/traces/${failedTraceId}`
      );

      expect(response.status).toBe(200);
      expect(response.body.error).toBeDefined();
      expect(response.body.error.message).toBeDefined();
    });
  });

  describe('requires_action tool call arg casing on POST /generate', () => {
    afterEach(() => {
      jest.clearAllMocks();
    });

    // `args` mirror the caller-authored `parameters` schema, stored verbatim, so
    // the payload must return those keys unchanged or it diverges from the
    // schema the caller owns.
    test('preserves the authored casing of tool call args', async () => {
      mockCreateGeneration.mockResolvedValueOnce({
        id: 'gen_argcase_01',
        traceId: 'trc_argcase_01',
        status: 'requires_action',
        requiredAction: {
          type: 'submit_tool_outputs' as const,
          toolCalls: [
            {
              id: 'tc_argcase_01',
              toolName: 'createOptimization',
              args: {
                adAccountId: 'act_123',
                campaignId: 'cmp_456',
                input: 'single-word-key',
              },
            },
          ],
        },
      });

      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/agents/${agentId}/generate?wait=true`)
        .send({ messages: [{ role: 'user', content: 'optimize my ads' }] });

      expect(response.status).toBe(200);
      expect(response.body.status).toBe('requires_action');

      const toolCall = response.body.required_action.tool_calls[0];
      expect(toolCall.args.adAccountId).toBe('act_123');
      expect(toolCall.args.campaignId).toBe('cmp_456');
      expect(toolCall.args.input).toBe('single-word-key');

      // The snake_cased forms must NOT appear — the middleware must leave the
      // caller-authored keys untouched.
      expect(toolCall.args.ad_account_id).toBeUndefined();
      expect(toolCall.args.campaign_id).toBeUndefined();
    });
  });

  describe('GET /api/v1/generations', () => {
    test('returns 401 when unauthenticated', async () => {
      const response = await testClient.get('/api/v1/generations');
      expect(response.status).toBe(401);
    });

    test('a caller permitted in no project gets an empty page', async () => {
      const response = await authenticatedTestClient(noPermToken).get(
        '/api/v1/generations'
      );
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ data: [], next_cursor: null });
    });

    test('lists generations filtered by agent_id', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/generations?agent_id=${agentId}`
      );
      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.data)).toBe(true);
      expect(response.body.data.length).toBeGreaterThanOrEqual(1);
      for (const gen of response.body.data) {
        expect(gen.agent_id).toBe(agentId);
      }
    });

    test('unknown agent_id filter returns an empty page', async () => {
      const response = await authenticatedTestClient(userToken).get(
        '/api/v1/generations?agent_id=agent_doesnotexist0'
      );
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ data: [], next_cursor: null });
    });

    test('pages with limit and cursor, newest first, to the same rows', async () => {
      const client = authenticatedTestClient(userToken);
      const full = await client.get(
        `/api/v1/generations?agent_id=${agentId}&limit=100`
      );
      expect(full.status).toBe(200);

      const paged: string[] = [];
      let cursor: string | null = null;
      do {
        const page = await client.get('/api/v1/generations').query({
          agent_id: agentId,
          limit: 1,
          ...(cursor ? { cursor } : {}),
        });
        expect(page.status).toBe(200);
        expect(page.body.data.length).toBeLessThanOrEqual(1);
        paged.push(
          ...page.body.data.map((gen: { id: string }) => {
            return gen.id;
          })
        );
        cursor = page.body.next_cursor;
      } while (cursor);

      expect(paged).toEqual(
        full.body.data.map((gen: { id: string }) => {
          return gen.id;
        })
      );
    });

    test('an offset query param is refused', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/generations?agent_id=${agentId}&limit=1&offset=0`
      );
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('a repeated status filter ORs its values', async () => {
      const project = await db.Project.findOne({
        where: { publicId: projectId },
      });
      const seed = async (
        publicId: string,
        status?: 'completed' | 'requires_action'
      ) => {
        await createGenerationRecord({
          authority: null,
          actsAsAgent: null,
          clock: null,
          systemAdditions: null,
          publicId,
          projectId: project!.id as number,
          agentId,
          traceId: `trc_${publicId}`,
        });
        if (status) await settleTestGeneration({ publicId, status });
      };
      await seed('gen_statusor_done', 'completed');
      await seed('gen_statusor_wait', 'requires_action');
      await seed('gen_statusor_live');

      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/generations?agent_id=${agentId}&status=completed&status=requires_action&limit=100`
      );

      expect(response.status).toBe(200);
      const ids = response.body.data.map((gen: { id: string }) => {
        return gen.id;
      });
      expect(ids).toEqual(
        expect.arrayContaining(['gen_statusor_done', 'gen_statusor_wait'])
      );
      expect(ids).not.toContain('gen_statusor_live');
    });

    test('a status outside the vocabulary is refused with 400', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/generations?agent_id=${agentId}&status=done`
      );

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('admin without project scoping lists across all projects', async () => {
      const response = await authenticatedTestClient(adminToken).get(
        `/api/v1/generations?agent_id=${agentId}`
      );
      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.data)).toBe(true);
    });
  });

  describe('GET /api/v1/generations/:generation_id', () => {
    test('returns 401 when unauthenticated', async () => {
      const response = await testClient.get('/api/v1/generations/gen_x');
      expect(response.status).toBe(401);
    });

    // A read the caller may not perform is indistinguishable from absence: the
    // route authorizes against the generation's own SRN.
    test('returns 404 when user lacks permission', async () => {
      const response = await authenticatedTestClient(noPermToken).get(
        `/api/v1/generations/${failedGenerationId}`
      );
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('RESOURCE_NOT_FOUND');
    });

    test('returns 404 when generation does not exist', async () => {
      const response = await authenticatedTestClient(userToken).get(
        '/api/v1/generations/gen_does_not_exist'
      );
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('RESOURCE_NOT_FOUND');
    });

    // The edge a memory assertion walks up to reach the conversation a fact was
    // learned in. Null for a generation that served no conversation.
    test('reports the conversation a generation served', async () => {
      const conversation = await authenticatedTestClient(adminToken)
        .post('/api/v1/conversations')
        .send({ project_id: projectId });
      expect(conversation.status).toBe(201);

      const project = await db.Project.findOne({
        where: { publicId: projectId },
      });
      await createGenerationRecord({
        authority: null,
        actsAsAgent: null,
        clock: null,
        systemAdditions: null,
        publicId: 'gen_conv_edge',
        projectId: project!.id as number,
        agentId,
        traceId: 'trc_conv_edge',
        conversation: {
          id: conversation.body.id,
          firstPosition: -1,
          snapshotPosition: -1,
          window: { firstMessageId: null, lastMessageId: null, count: 0 },
          replayed: NO_PROVENANCE,
        },
      });

      const response = await authenticatedTestClient(userToken).get(
        '/api/v1/generations/gen_conv_edge'
      );

      expect(response.status).toBe(200);
      expect(response.body.conversation_id).toBe(conversation.body.id);
    });

    test('reports no conversation for a direct generation', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/generations/${failedGenerationId}`
      );

      expect(response.status).toBe(200);
      expect(response.body.conversation_id).toBeNull();
    });

    test('reports the usage source, a field the Generation schema declares', async () => {
      const project = await db.Project.findOne({
        where: { publicId: projectId },
      });
      await createGenerationRecord({
        authority: null,
        actsAsAgent: null,
        clock: null,
        systemAdditions: null,
        publicId: 'gen_eval_source',
        projectId: project!.id as number,
        agentId,
        traceId: 'trc_eval_source',
        source: 'eval',
      });

      const response = await authenticatedTestClient(userToken).get(
        '/api/v1/generations/gen_eval_source'
      );

      expect(response.status).toBe(200);
      expect(response.body.source).toBe('eval');
      const schema = getMergedOpenApiSpec().components.schemas.Generation;
      const properties =
        typeof schema === 'object' && schema !== null && 'properties' in schema
          ? schema.properties
          : {};
      const declared = Object.keys(properties ?? {});
      expect(
        Object.keys(response.body).filter((key) => {
          return !declared.includes(key);
        })
      ).toEqual([]);
    });

    test('does not expose internal numeric IDs', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/generations/${failedGenerationId}`
      );

      expect(response.status).toBe(200);
      expect(typeof response.body.project_id).toBe('string');
    });

    test('exposes the extraction summary but never the internal pending state', async () => {
      await db.Generation.update(
        {
          pendingState: {
            messages: [{ role: 'user', content: 'secret internal message' }],
          },
        },
        { where: { publicId: failedGenerationId } }
      );
      await updateGenerationRecord({
        publicId: failedGenerationId,
        // Keyed by memory rule: a store can have several, so one flat pair of
        // counts could not say which produced them.
        extraction: {
          mrule_V1StGXR8Z5jdHi6B: {
            candidates: 2,
            created: 1,
            superseded: 0,
            skipped: 1,
          },
        },
      });

      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/generations/${failedGenerationId}`
      );

      expect(response.status).toBe(200);
      expect(response.body.extraction).toEqual({
        mrule_V1StGXR8Z5jdHi6B: {
          candidates: 2,
          created: 1,
          superseded: 0,
          skipped: 1,
        },
      });
      // `pendingState` has no mapper entry at all, so it cannot leak under its
      // own name, inside the caller bag, or via any serialization of the row.
      expect(response.body.pending_state).toBeUndefined();
      expect(response.body.pendingState).toBeUndefined();
      expect(JSON.stringify(response.body)).not.toContain(
        'secret internal message'
      );
    });
  });

  // Server-owned state lives in typed columns, so `metadata` is entirely
  // caller-owned: no reserved-key blocklist to maintain, and no way to forge
  // attribution through the bag.
  describe('GET /api/v1/generations/:generation_id/memory-assertions', () => {
    test('returns 401 when unauthenticated', async () => {
      const response = await testClient.get(
        '/api/v1/generations/gen_x/memory-assertions'
      );
      expect(response.status).toBe(401);
    });

    test('returns 404 when user lacks permission', async () => {
      const response = await authenticatedTestClient(noPermToken).get(
        `/api/v1/generations/${failedGenerationId}/memory-assertions`
      );
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('RESOURCE_NOT_FOUND');
    });

    test('returns 404 when generation does not exist', async () => {
      const response = await authenticatedTestClient(userToken).get(
        '/api/v1/generations/gen_does_not_exist/memory-assertions'
      );
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('RESOURCE_NOT_FOUND');
    });

    test('a turn that wrote no memory answers an empty page', async () => {
      const response = await authenticatedTestClient(userToken)
        .get(`/api/v1/generations/${failedGenerationId}/memory-assertions`)
        .query({ limit: 10 });

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ data: [], next_cursor: null });
    });

    test('the single read carries no memory assertions', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/generations/${failedGenerationId}`
      );

      expect(response.status).toBe(200);
      expect(response.body.memory_assertions).toBeUndefined();
    });
  });

  describe('server-owned state is stored in columns, not metadata', () => {
    let attributedGenerationId: string;

    beforeAll(async () => {
      const genResponse = await authenticatedTestClient(userToken)
        .post(`/api/v1/agents/${agentId}/generate?wait=true`)
        .send({
          messages: [{ role: 'user', content: 'hello' }],
          action_id: 'act_attribution_probe',
          metadata: { ticket_id: 'OPS-4821' },
        });

      expect(genResponse.status).toBe(502);
      attributedGenerationId = genResponse.body.error.meta.generation_id;
      expect(attributedGenerationId).toBeDefined();
    }, 60000);

    test('exposes usage attribution as a top-level field, not a metadata key', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/generations/${attributedGenerationId}`
      );

      expect(response.status).toBe(200);
      expect(response.body.action_id).toBe('act_attribution_probe');
      // The caller's own bag is untouched and holds only what the caller sent.
      expect(response.body.metadata).toEqual({ ticket_id: 'OPS-4821' });
    });

    test('accepts a caller metadata key that collides with an attribution field name', async () => {
      // Harmless rather than "reserved": the bag cannot reach the column, so
      // there is nothing to protect and nothing to reject.
      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/generations/${attributedGenerationId}`)
        .send({
          metadata: {
            action_id: 'act_forged',
            orchestrationRunId: 'run_forged',
          },
        });

      expect(response.status).toBe(200);
      // The bag stored the caller's keys verbatim...
      expect(response.body.metadata.action_id).toBe('act_forged');
      expect(response.body.metadata.orchestrationRunId).toBe('run_forged');
      // ...and the real attribution is unchanged.
      expect(response.body.action_id).toBe('act_attribution_probe');
      expect(response.body.orchestration_run_id).toBeNull();
    });

    test('never exposes internal recovery state under any key', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/generations/${attributedGenerationId}`
      );

      expect(response.status).toBe(200);
      expect(response.body.pending_state).toBeUndefined();
      expect(response.body.pendingState).toBeUndefined();
      expect(response.body.metadata.pendingState).toBeUndefined();
    });
  });

  describe('caller-supplied metadata on POST /api/v1/agents/:agent_id/generate?wait=true', () => {
    test('rejects non-object metadata with 400', async () => {
      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/agents/${agentId}/generate?wait=true`)
        .send({
          messages: [{ role: 'user', content: 'hello' }],
          metadata: 'not-an-object',
        });

      expect(response.status).toBe(400);
      expect(response.body.error.message).toMatch(/object/i);
    });

    test('persists caller metadata on the generation record', async () => {
      // The provider is unreachable, so the generation fails with 502 — but the
      // record is created (with metadata) before the model call is attempted.
      const genResponse = await authenticatedTestClient(userToken)
        .post(`/api/v1/agents/${agentId}/generate?wait=true`)
        .send({
          messages: [{ role: 'user', content: 'hello' }],
          metadata: { ticket_id: 'OPS-4821', team: 'payments' },
        });

      expect(genResponse.status).toBe(502);
      const genId = genResponse.body.error.meta.generation_id;
      expect(genId).toBeDefined();

      const getResponse = await authenticatedTestClient(userToken).get(
        `/api/v1/generations/${genId}`
      );

      expect(getResponse.status).toBe(200);
      expect(getResponse.body.metadata.ticket_id).toBe('OPS-4821');
      expect(getResponse.body.metadata.team).toBe('payments');
    }, 60000);
  });

  describe('PATCH /api/v1/generations/:generation_id', () => {
    test('returns 401 when unauthenticated', async () => {
      const response = await testClient
        .patch(`/api/v1/generations/${failedGenerationId}`)
        .send({ metadata: { audit: 'x' } });
      expect(response.status).toBe(401);
    });

    test('returns 404 when user lacks permission', async () => {
      const response = await authenticatedTestClient(noPermToken)
        .patch(`/api/v1/generations/${failedGenerationId}`)
        .send({ metadata: { audit: 'x' } });
      expect(response.status).toBe(404);
    });

    test('returns 404 when generation does not exist', async () => {
      const response = await authenticatedTestClient(userToken)
        .patch('/api/v1/generations/gen_does_not_exist')
        .send({ metadata: { audit: 'x' } });
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('RESOURCE_NOT_FOUND');
    });

    test('rejects metadata that is not an object with 400', async () => {
      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/generations/${failedGenerationId}`)
        .send({ metadata: ['not', 'an', 'object'] });
      expect(response.status).toBe(400);
      expect(response.body.error.message).toMatch(/object/i);
    });

    // Attribution is a column now, so neither spelling can reach it and there is
    // nothing left to reject — the blocklist's guard is structural instead.
    test('does not let a metadata write reach usage attribution', async () => {
      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/generations/${failedGenerationId}`)
        .send({
          metadata: {
            orchestration_run_id: 'run_hijack',
            orchestrationRunId: 'run_hijack',
          },
        });

      expect(response.status).toBe(200);
      expect(response.body.orchestration_run_id).toBeNull();
    });

    test('attaches caller metadata and round-trips it on GET', async () => {
      const patchResponse = await authenticatedTestClient(userToken)
        .patch(`/api/v1/generations/${failedGenerationId}`)
        .send({
          metadata: { ticket_id: 'OPS-4821', team: 'payments' },
        });

      expect(patchResponse.status).toBe(200);
      expect(patchResponse.body.id).toBe(failedGenerationId);
      expect(patchResponse.body.metadata.ticket_id).toBe('OPS-4821');
      expect(patchResponse.body.metadata.team).toBe('payments');

      const getResponse = await authenticatedTestClient(userToken).get(
        `/api/v1/generations/${failedGenerationId}`
      );
      expect(getResponse.status).toBe(200);
      expect(getResponse.body.metadata.ticket_id).toBe('OPS-4821');
      expect(getResponse.body.metadata.team).toBe('payments');
    });

    test('merges over existing caller metadata and leaves server state untouched', async () => {
      await db.Generation.update(
        { pendingState: { messages: [] } },
        { where: { publicId: failedGenerationId } }
      );
      await updateGenerationRecord({
        publicId: failedGenerationId,
        metadata: { ticket_id: 'OPS-4821' },
        extraction: {
          mrule_V1StGXR8Z5jdHi6B: {
            candidates: 2,
            created: 1,
            superseded: 0,
            skipped: 1,
          },
        },
      });

      const patchResponse = await authenticatedTestClient(userToken)
        .patch(`/api/v1/generations/${failedGenerationId}`)
        .send({ metadata: { reviewer: 'alice' } });

      expect(patchResponse.status).toBe(200);
      // Newly attached key is present.
      expect(patchResponse.body.metadata.reviewer).toBe('alice');
      // Pre-existing caller key is preserved (merge, not replace).
      expect(patchResponse.body.metadata.ticket_id).toBe('OPS-4821');
      // Server state sits in its own columns, so a metadata merge cannot touch
      // it — and the bag holds nothing but the caller's two keys.
      expect(patchResponse.body.extraction).toEqual({
        mrule_V1StGXR8Z5jdHi6B: {
          candidates: 2,
          created: 1,
          superseded: 0,
          skipped: 1,
        },
      });
      expect(patchResponse.body.metadata).toEqual({
        ticket_id: 'OPS-4821',
        reviewer: 'alice',
      });
    });
  });

  describe('DELETE /api/v1/generations/:generation_id/content', () => {
    // Each purge is destructive, so seed a dedicated generation per test.
    const seedGeneration = async (suffix: string): Promise<string> => {
      const genResponse = await authenticatedTestClient(userToken)
        .post(`/api/v1/agents/${agentId}/generate?wait=true`)
        .send({
          messages: [{ role: 'user', content: `hello ${suffix}` }],
          action_id: `act_${suffix}`,
          metadata: { ticket_id: `OPS-${suffix}` },
        });
      expect(genResponse.status).toBe(502);
      const id = genResponse.body.error.meta.generation_id;
      await updateGenerationRecord({
        publicId: id,
        extraction: {
          mrule_V1StGXR8Z5jdHi6B: {
            candidates: 1,
            created: 1,
            superseded: 0,
            skipped: 0,
          },
        },
      });
      await db.Generation.update(
        { pendingState: { messages: [{ role: 'user', content: 'secret' }] } },
        { where: { publicId: id } }
      );
      return id;
    };

    test('returns 401 when unauthenticated', async () => {
      const response = await testClient.delete(
        `/api/v1/generations/${failedGenerationId}/content`
      );
      expect(response.status).toBe(401);
    });

    test('returns 404 when user lacks permission', async () => {
      const response = await authenticatedTestClient(noPermToken).delete(
        `/api/v1/generations/${failedGenerationId}/content`
      );
      expect(response.status).toBe(404);
    });

    test('returns 404 when generation does not exist', async () => {
      const response = await authenticatedTestClient(userToken).delete(
        '/api/v1/generations/gen_does_not_exist/content'
      );
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('RESOURCE_NOT_FOUND');
    });

    test('clears content and preserves the usage/audit skeleton', async () => {
      const genId = await seedGeneration('purge1');

      const response = await authenticatedTestClient(userToken).delete(
        `/api/v1/generations/${genId}/content`
      );

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(genId);
      expect(response.body.content_redacted_at).not.toBeNull();
      expect(response.body.content_redacted_by_principal_type).toBe('user');

      // Content fields are cleared.
      expect(response.body.metadata).toBeUndefined();
      expect(response.body.error).toBeNull();
      expect(response.body.extraction).toBeNull();

      // Usage attribution and the lifecycle skeleton survive — the billing
      // ledger must outlive a tenant's erasure of the content.
      expect(response.body.action_id).toBe('act_purge1');
      expect(response.body.status).toBe('failed');
      expect(response.body.started_at).toBeDefined();
      expect(response.body.agent_id).toBeDefined();
    }, 60000);

    test('destroys the internal recovery state, not just the response view', async () => {
      const genId = await seedGeneration('purge2');

      await authenticatedTestClient(userToken).delete(
        `/api/v1/generations/${genId}/content`
      );

      // Read the column directly: `pendingState` never appears in a response,
      // so asserting on the body could not prove the history is gone.
      const stored = await getGenerationPendingState({ publicId: genId });
      expect(stored).toBeNull();
    }, 60000);

    test('is idempotent — a second purge succeeds without moving the timestamp', async () => {
      const genId = await seedGeneration('purge3');

      const first = await authenticatedTestClient(userToken).delete(
        `/api/v1/generations/${genId}/content`
      );
      expect(first.status).toBe(200);

      const second = await authenticatedTestClient(userToken).delete(
        `/api/v1/generations/${genId}/content`
      );
      expect(second.status).toBe(200);
      expect(second.body.content_redacted_at).toBe(
        first.body.content_redacted_at
      );
    }, 60000);
  });
});
