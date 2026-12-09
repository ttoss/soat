import crypto from 'node:crypto';

import { DEFAULT_SIGNATURE_TOLERANCE_SECONDS } from '@ttoss/auth-core';
import { db } from 'src/db';
import { EVENT_READ_ACTIONS } from 'src/lib/eventReadActions';

import { expectAdminListSpansProjects } from '../../fixtures/adminUnscopedList';
import {
  createScopedPrincipal,
  setupProjectWithUsers,
  testGrant,
} from '../../fixtures/bootstrap';
import { pollGet } from '../../fixtures/poll';
import { triggerWorkAuthority } from '../../fixtures/triggerWorkAuthority';
import { mockCreateGeneration } from '../../setupTestsAfterEnv';
import {
  authenticatedTestClient,
  loginAs,
  testClient,
  workRequest,
} from '../../testClient';

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

describe('Triggers', () => {
  let adminToken: string;
  let userToken: string;
  let noPermToken: string;
  let limitedToken: string; // has triggers:CreateTrigger but no target-start action
  let projectId: string;
  let otherProjectId: string;

  let orchestrationId: string;
  let agentId: string;
  let httpToolId: string;
  let mcpToolId: string;
  let clientToolId: string;
  let evalId: string;
  let triggerPolicyId: string;

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'triggers',
      policyActions: [
        'triggers:ListTriggers',
        'triggers:CreateTrigger',
        'triggers:GetTrigger',
        'triggers:UpdateTrigger',
        'triggers:DeleteTrigger',
        'triggers:FireTrigger',
        'triggers:GetTriggerSecret',
        'triggers:RotateTriggerSecret',
        'triggers:ListTriggerFirings',
        'triggers:GetTriggerFiring',
        'orchestrations:CreateOrchestration',
        'orchestrations:StartRun',
        'orchestrations:GetRun',
        'agents:CreateAgent',
        'agents:CreateAgentGeneration',
        'tools:CreateTool',
        'tools:CallTool',
        'ai-providers:CreateAiProvider',
        'evaluations:RunEval',
        'evaluations:GetEval',
        'evaluations:GetEvalRun',
        'secrets:CreateSecret',
        'secrets:UseSecret',
        'formations:CreateFormation',
        // An event trigger must read every namespace it subscribes to.
        ...new Set(Object.values(EVENT_READ_ACTIONS)),
      ],
      createOtherProject: true,
      createNoPermUser: true,
    });

    adminToken = setup.adminToken;
    userToken = setup.userToken;
    noPermToken = setup.noPermToken as string;
    projectId = setup.projectId;
    triggerPolicyId = setup.policyId;
    otherProjectId = setup.otherProjectId as string;

    // A user that can create triggers but cannot start any target — used to
    // prove the no-privilege-escalation guard.
    await authenticatedTestClient(adminToken)
      .post('/api/v1/users')
      .send({ username: 'triggerslimited', password: 'limitedpass' });
    const limitedUserId = (
      await authenticatedTestClient(adminToken).get('/api/v1/users')
    ).body.data.find((u: { username: string; id: string }) => {
      return u.username === 'triggerslimited';
    }).id;
    const limitedPolicy = await authenticatedTestClient(adminToken)
      .post('/api/v1/policies')
      .send({
        name: 'triggers-limited',
        document: {
          statement: [
            {
              effect: 'Allow',
              action: ['triggers:CreateTrigger', 'triggers:GetTrigger'],
            },
          ],
        },
      });
    await authenticatedTestClient(adminToken)
      .put(`/api/v1/users/${limitedUserId}/policies`)
      .send({ policy_ids: [limitedPolicy.body.id] });
    limitedToken = await loginAs('triggerslimited', 'limitedpass');

    // Targets in the project.
    const aiProv = await authenticatedTestClient(adminToken)
      .post('/api/v1/ai-providers')
      .send({
        project_id: projectId,
        name: 'Triggers Test Provider',
        provider: 'ollama',
        default_model: 'llama3.2',
      });
    agentId = (
      await authenticatedTestClient(adminToken).post('/api/v1/agents').send({
        project_id: projectId,
        name: 'Triggers Test Agent',
        ai_provider_id: aiProv.body.id,
      })
    ).body.id;

    orchestrationId = (
      await authenticatedTestClient(adminToken)
        .post('/api/v1/orchestrations')
        .send({
          project_id: projectId,
          name: 'Triggers Test Orchestration',
          nodes: [
            {
              id: 'start',
              type: 'transform',
              expression: { var: '' },
              state_mapping: { 'state.result': { var: 'output.output' } },
            },
          ],
          edges: [],
        })
    ).body.id;

    httpToolId = (
      await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'triggers-http-tool',
          execute: { url: 'http://127.0.0.1:9/unreachable' },
        })
    ).body.id;

    mcpToolId = (
      await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({ project_id: projectId, name: 'triggers-mcp-tool', type: 'mcp' })
    ).body.id;

    clientToolId = (
      await authenticatedTestClient(adminToken).post('/api/v1/tools').send({
        project_id: projectId,
        name: 'triggers-client-tool',
        type: 'client',
      })
    ).body.id;

    const datasetId = (
      await authenticatedTestClient(adminToken)
        .post('/api/v1/datasets')
        .send({ project_id: projectId, name: 'triggers-dataset' })
    ).body.id;
    await authenticatedTestClient(adminToken)
      .post(`/api/v1/datasets/${datasetId}/items`)
      .send({ input: [{ role: 'user', content: 'capital of France?' }] });
    evalId = (
      await authenticatedTestClient(adminToken)
        .post('/api/v1/evals')
        .send({
          policy_ids: await testGrant({ token: adminToken }),
          project_id: projectId,
          name: 'triggers-eval',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [{ type: 'exact_match', name: 'exact_match' }],
        })
    ).body.id;
  });

  describe('POST /api/v1/triggers', () => {
    test('creates a manual orchestration trigger', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'manual-orch',
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
          input: { foo: 'bar' },
        });

      expect(res.status).toBe(201);
      expect(res.body.id).toMatch(/^trg_/);
      expect(res.body.name).toBe('manual-orch');
      expect(res.body.type).toBe('manual');
      expect(res.body.target_type).toBe('orchestration');
      expect(res.body.target_id).toBe(orchestrationId);
      expect(res.body.active).toBe(true);
      expect(res.body.project_id).toBe(projectId);
      // manual triggers have no secret
      expect(res.body.secret).toBeUndefined();
    });

    test('creates a webhook trigger and returns its secret on create', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'webhook-agent',
          type: 'webhook',
          target_type: 'agent',
          target_id: agentId,
        });

      expect(res.status).toBe(201);
      expect(res.body.type).toBe('webhook');
      expect(typeof res.body.secret).toBe('string');
      expect(res.body.secret.length).toBeGreaterThan(0);
    });

    test('creates a schedule trigger and computes next_fire_at', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'schedule-tool',
          type: 'schedule',
          target_type: 'tool',
          target_id: httpToolId,
          cron: '0 8 * * *',
        });

      expect(res.status).toBe(201);
      expect(res.body.cron).toBe('0 8 * * *');
      expect(res.body.next_fire_at).toBeTruthy();
      expect(res.body.secret).toBeUndefined();
    });

    test('rejects a schedule trigger without cron (400)', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'schedule-nocron',
          type: 'schedule',
          target_type: 'orchestration',
          target_id: orchestrationId,
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('TRIGGER_ACTION_NOT_ALLOWED');
    });

    test('rejects cron on a non-schedule trigger (400)', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'manual-with-cron',
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
          cron: '0 8 * * *',
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('TRIGGER_ACTION_NOT_ALLOWED');
    });

    test('rejects an invalid cron expression (400)', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'schedule-badcron',
          type: 'schedule',
          target_type: 'orchestration',
          target_id: orchestrationId,
          cron: 'not a cron',
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_CRON_EXPRESSION');
    });

    // Created inactive: a live event trigger here fires an orchestration run on
    // every later event in the file's project.
    test('creates an event trigger from event_pattern, read back as events', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'event-ingested',
          type: 'event',
          active: false,
          target_type: 'orchestration',
          target_id: orchestrationId,
          event_pattern: 'documents.ingested',
        });

      expect(res.status).toBe(201);
      expect(res.body.type).toBe('event');
      expect(res.body.events).toEqual(['documents.ingested']);
      expect(res.body.event_pattern).toBeUndefined();
      expect(res.body.event_resources).toBeNull();
      expect(res.body.event_data).toBeNull();
      expect(res.body.cron).toBeNull();
      // Only webhook triggers carry a signing secret; an event trigger's
      // authenticity comes from the bus, not an HMAC.
      expect(res.body.secret).toBeUndefined();
    });

    test('accepts a namespace wildcard and a bare wildcard pattern', async () => {
      const prefix = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'event-documents-any',
          type: 'event',
          active: false,
          target_type: 'orchestration',
          target_id: orchestrationId,
          events: ['documents.*'],
        });
      expect(prefix.status).toBe(201);
      expect(prefix.body.events).toEqual(['documents.*']);

      const all = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'event-any',
          type: 'event',
          active: false,
          target_type: 'orchestration',
          target_id: orchestrationId,
          events: ['*'],
        });
      expect(all.status).toBe(201);
      expect(all.body.events).toEqual(['*']);
    });

    test('accepts an author-authored name outside every platform namespace', async () => {
      // An orchestration `emit_event` node emits names naturali engine does not own;
      // subscribing to one is the point of the type, so it is not registry-checked.
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'event-custom',
          type: 'event',
          active: false,
          target_type: 'orchestration',
          target_id: orchestrationId,
          events: ['orders.shipped'],
        });

      expect(res.status).toBe(201);
      expect(res.body.events).toEqual(['orders.shipped']);
    });

    test('rejects a typo inside a platform namespace (400)', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'event-typo',
          type: 'event',
          active: false,
          target_type: 'orchestration',
          target_id: orchestrationId,
          events: ['documents.ingsted'],
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_EVENT_PATTERN');
    });

    test('rejects a malformed pattern (400)', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'event-malformed',
          type: 'event',
          active: false,
          target_type: 'orchestration',
          target_id: orchestrationId,
          events: ['documents.*.created'],
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_EVENT_PATTERN');
    });

    test('rejects an event trigger without events (400)', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'event-nopattern',
          type: 'event',
          active: false,
          target_type: 'orchestration',
          target_id: orchestrationId,
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('TRIGGER_ACTION_NOT_ALLOWED');
    });

    test('rejects events on a non-event trigger (400)', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'manual-with-pattern',
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
          events: ['documents.ingested'],
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('TRIGGER_ACTION_NOT_ALLOWED');
    });

    describe('event filter', () => {
      const createEventTrigger = (args: {
        name: string;
        fields: Record<string, unknown>;
      }) => {
        return authenticatedTestClient(userToken)
          .post('/api/v1/triggers')
          .send({
            policy_ids: [triggerPolicyId],
            project_id: projectId,
            name: args.name,
            type: 'event',
            active: false,
            target_type: 'orchestration',
            target_id: orchestrationId,
            ...args.fields,
          });
      };

      test('stores events, event_resources and event_data', async () => {
        const res = await createEventTrigger({
          name: 'event-filtered',
          fields: {
            events: ['documents.ingested', 'collections.*'],
            event_resources: [`srn:project/${projectId}/document/*`],
            event_data: { status: 'ready', size: { gte: 1000 } },
          },
        });

        expect(res.status).toBe(201);
        expect(res.body.events).toEqual([
          'documents.ingested',
          'collections.*',
        ]);
        expect(res.body.event_resources).toEqual([
          `srn:project/${projectId}/document/*`,
        ]);
        expect(res.body.event_data).toEqual({
          status: 'ready',
          size: { gte: 1000 },
        });
      });

      test('refuses events and event_pattern together (400)', async () => {
        const res = await createEventTrigger({
          name: 'event-both',
          fields: { events: ['*'], event_pattern: '*' },
        });

        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_FAILED');
      });

      test('refuses an event_resources item that is not an SRN pattern (400)', async () => {
        const res = await createEventTrigger({
          name: 'event-bad-resource',
          fields: { events: ['*'], event_resources: ['documents'] },
        });

        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_FAILED');
      });

      test('refuses an event_data operator outside the filter grammar (400)', async () => {
        const res = await createEventTrigger({
          name: 'event-bad-data',
          fields: { events: ['*'], event_data: { size: { near: 3 } } },
        });

        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_FAILED');
      });

      test('refuses event_resources on a non-event trigger (400)', async () => {
        const res = await authenticatedTestClient(userToken)
          .post('/api/v1/triggers')
          .send({
            policy_ids: [triggerPolicyId],
            project_id: projectId,
            name: 'manual-with-resources',
            type: 'manual',
            target_type: 'orchestration',
            target_id: orchestrationId,
            event_resources: ['*'],
          });

        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('TRIGGER_ACTION_NOT_ALLOWED');
      });

      test('an update replaces event_resources and null clears event_data', async () => {
        const created = await createEventTrigger({
          name: 'event-update',
          fields: { events: ['*'], event_data: { status: 'ready' } },
        });
        const res = await authenticatedTestClient(userToken)
          .patch(`/api/v1/triggers/${created.body.id}`)
          .send({ event_resources: ['*'], event_data: null });

        expect(res.status).toBe(200);
        expect(res.body.event_resources).toEqual(['*']);
        expect(res.body.event_data).toBeNull();
        expect(res.body.events).toEqual(['*']);
      });
    });

    test('rejects action on a non-tool target (400)', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'orch-with-action',
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
          action: 'doThing',
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('TRIGGER_ACTION_NOT_ALLOWED');
    });

    test('rejects an mcp tool target without action (400)', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'mcp-noaction',
          type: 'manual',
          target_type: 'tool',
          target_id: mcpToolId,
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('TRIGGER_ACTION_NOT_ALLOWED');
    });

    test('creates an mcp tool trigger with an action', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'mcp-withaction',
          type: 'manual',
          target_type: 'tool',
          target_id: mcpToolId,
          action: 'someTool',
        });

      expect(res.status).toBe(201);
      expect(res.body.action).toBe('someTool');
    });

    test('creates a builtin tool trigger whose action arrives with the call', async () => {
      const builtinTool = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'triggers-builtin-tool',
          type: 'builtin',
          actions: ['list-tools'],
        });
      expect(builtinTool.status).toBe(201);

      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'builtin-noaction',
          type: 'manual',
          target_type: 'tool',
          target_id: builtinTool.body.id,
        });

      expect(res.status).toBe(201);
      expect(res.body.action).toBeNull();
    });

    test('rejects a client tool target (400)', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'client-tool-trigger',
          type: 'manual',
          target_type: 'tool',
          target_id: clientToolId,
          action: 'x',
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('TRIGGER_ACTION_NOT_ALLOWED');
    });

    test('rejects a target that does not exist in the project (400)', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'missing-target',
          type: 'manual',
          target_type: 'orchestration',
          target_id: 'orch_doesnotexist',
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('TRIGGER_TARGET_NOT_FOUND');
    });

    test('rejects a duplicate name in the same project (409)', async () => {
      await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'dup-name',
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
        });
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'dup-name',
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
        });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('NAME_CONFLICT');
    });

    test('creates a trigger acting under its policy_ids', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'with-policy',
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
        });

      expect(res.status).toBe(201);
      expect(res.body.policy_ids).toEqual([triggerPolicyId]);
      expect(res.body.policy_id).toBeUndefined();
    });

    test('rejects a trigger without policy_ids (400)', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          project_id: projectId,
          name: 'without-policy',
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('rejects empty policy_ids (400)', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [],
          project_id: projectId,
          name: 'empty-policy',
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('rejects a non-existent policy in policy_ids (400)', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: ['pol_doesnotexist'],
          project_id: projectId,
          name: 'bad-policy',
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
        });
      expect(res.status).toBe(400);
    });

    test('unauthenticated request returns 401', async () => {
      const res = await testClient.post('/api/v1/triggers').send({
        policy_ids: [triggerPolicyId],
        project_id: projectId,
        name: 'noauth',
        type: 'manual',
        target_type: 'orchestration',
        target_id: orchestrationId,
      });
      expect(res.status).toBe(401);
    });

    test('user without triggers permission returns 403', async () => {
      const res = await authenticatedTestClient(noPermToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'noperm',
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
        });
      expect(res.status).toBe(403);
    });

    test('no privilege escalation: create requires the target-start action (403)', async () => {
      const res = await authenticatedTestClient(limitedToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'escalation',
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
        });
      expect(res.status).toBe(403);
    });
  });

  describe('GET /api/v1/triggers', () => {
    test('an admin without project_id lists every project', async () => {
      await authenticatedTestClient(userToken).post('/api/v1/triggers').send({
        project_id: projectId,
        name: 'admin-listed',
        type: 'manual',
        target_type: 'orchestration',
        target_id: orchestrationId,
      });
      await expectAdminListSpansProjects({
        adminToken,
        path: '/api/v1/triggers',
        projectId,
      });
    });

    test('lists triggers in the project', async () => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/triggers?project_id=${projectId}`
      );
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data.length).toBeGreaterThan(0);
      // secrets never leak in list responses
      for (const t of res.body.data) {
        expect(t.secret).toBeUndefined();
      }
    });

    test('filters by type', async () => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/triggers?project_id=${projectId}&type=webhook`
      );
      expect(res.status).toBe(200);
      expect(
        res.body.data.every((t: { type: string }) => {
          return t.type === 'webhook';
        })
      ).toBe(true);
    });

    test('filters by target_type', async () => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/triggers?project_id=${projectId}&target_type=tool`
      );
      expect(res.status).toBe(200);
      expect(
        res.body.data.every((t: { target_type: string }) => {
          return t.target_type === 'tool';
        })
      ).toBe(true);
    });

    test('unauthenticated request returns 401', async () => {
      const res = await testClient.get('/api/v1/triggers');
      expect(res.status).toBe(401);
    });

    test('user without permission scoped to project_id returns 403', async () => {
      const res = await authenticatedTestClient(noPermToken).get(
        `/api/v1/triggers?project_id=${projectId}`
      );
      expect(res.status).toBe(403);
    });

    test.each(['type', 'target_type'])(
      'a %s outside the vocabulary is refused, not answered empty',
      async (name) => {
        const res = await authenticatedTestClient(userToken).get(
          `/api/v1/triggers?project_id=${projectId}&${name}=bogus`
        );
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_FAILED');
        expect(res.body.error.meta.parameter).toBe(name);
        expect(res.body.error.meta.invalid).toEqual(['bogus']);
      }
    );
  });

  describe('GET /api/v1/triggers/count', () => {
    const walkList = async (query: string): Promise<number> => {
      let seen = 0;
      let cursor: string | null = null;
      do {
        const res = await authenticatedTestClient(userToken).get(
          `/api/v1/triggers?${query}&limit=1${cursor ? `&cursor=${cursor}` : ''}`
        );
        expect(res.status).toBe(200);
        seen += res.body.data.length;
        cursor = res.body.next_cursor;
      } while (cursor);
      return seen;
    };

    test('counts the triggers the list returns', async () => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/triggers/count?project_id=${projectId}`
      );
      expect(res.status).toBe(200);
      expect(res.body.count).toBeGreaterThan(0);
      expect(res.body.count).toBe(await walkList(`project_id=${projectId}`));
    });

    test('a filter narrows the count as it narrows the list', async () => {
      const all = await authenticatedTestClient(userToken).get(
        `/api/v1/triggers/count?project_id=${projectId}`
      );
      const webhooks = await authenticatedTestClient(userToken).get(
        `/api/v1/triggers/count?project_id=${projectId}&type=webhook`
      );
      expect(webhooks.status).toBe(200);
      expect(webhooks.body.count).toBeGreaterThan(0);
      expect(webhooks.body.count).toBeLessThan(all.body.count);
      expect(webhooks.body.count).toBe(
        await walkList(`project_id=${projectId}&type=webhook`)
      );
    });

    test('an admin without project_id counts every project', async () => {
      const res = await authenticatedTestClient(adminToken).get(
        '/api/v1/triggers/count'
      );
      const scoped = await authenticatedTestClient(adminToken).get(
        `/api/v1/triggers/count?project_id=${projectId}`
      );
      expect(res.status).toBe(200);
      expect(scoped.body.count).toBeGreaterThan(0);
      expect(res.body.count).toBeGreaterThanOrEqual(scoped.body.count);
    });

    test('unauthenticated request returns 401', async () => {
      const res = await testClient.get('/api/v1/triggers/count');
      expect(res.status).toBe(401);
    });

    test('user without permission scoped to project_id returns 403', async () => {
      const res = await authenticatedTestClient(noPermToken).get(
        `/api/v1/triggers/count?project_id=${projectId}`
      );
      expect(res.status).toBe(403);
    });

    test.each(['type', 'target_type'])(
      'a %s outside the vocabulary is refused, not answered empty',
      async (name) => {
        const res = await authenticatedTestClient(userToken).get(
          `/api/v1/triggers/count?project_id=${projectId}&${name}=bogus`
        );
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_FAILED');
        expect(res.body.error.meta.parameter).toBe(name);
        expect(res.body.error.meta.invalid).toEqual(['bogus']);
      }
    );
  });

  describe('GET /api/v1/triggers/:trigger_id', () => {
    let triggerId: string;

    beforeAll(async () => {
      triggerId = (
        await authenticatedTestClient(userToken)
          .post('/api/v1/triggers')
          .send({
            policy_ids: [triggerPolicyId],
            project_id: projectId,
            name: 'get-one',
            type: 'manual',
            target_type: 'orchestration',
            target_id: orchestrationId,
          })
      ).body.id;
    });

    test('returns a trigger by id without a secret', async () => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/triggers/${triggerId}`
      );
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(triggerId);
      expect(res.body.secret).toBeUndefined();
    });

    test('returns 404 for an unknown trigger', async () => {
      const res = await authenticatedTestClient(userToken).get(
        '/api/v1/triggers/trg_missing'
      );
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('RESOURCE_NOT_FOUND');
    });

    test('unauthenticated request returns 401', async () => {
      const res = await testClient.get(`/api/v1/triggers/${triggerId}`);
      expect(res.status).toBe(401);
    });

    test('user without permission returns 404', async () => {
      const res = await authenticatedTestClient(noPermToken).get(
        `/api/v1/triggers/${triggerId}`
      );
      expect(res.status).toBe(404);
    });
  });

  describe('PATCH /api/v1/triggers/:trigger_id', () => {
    let triggerId: string;

    beforeAll(async () => {
      triggerId = (
        await authenticatedTestClient(userToken)
          .post('/api/v1/triggers')
          .send({
            policy_ids: [triggerPolicyId],
            project_id: projectId,
            name: 'patch-one',
            type: 'manual',
            target_type: 'orchestration',
            target_id: orchestrationId,
            active: true,
          })
      ).body.id;
    });

    test('updates name and active', async () => {
      const res = await authenticatedTestClient(userToken)
        .patch(`/api/v1/triggers/${triggerId}`)
        .send({ name: 'patch-one-renamed', active: false });
      expect(res.status).toBe(200);
      expect(res.body.name).toBe('patch-one-renamed');
      expect(res.body.active).toBe(false);
    });

    test('replaces policy_ids', async () => {
      const policyRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [
              { effect: 'Allow', action: ['orchestrations:StartRun'] },
            ],
          },
        });

      const res = await authenticatedTestClient(userToken)
        .patch(`/api/v1/triggers/${triggerId}`)
        .send({ policy_ids: [policyRes.body.id] });
      expect(res.status).toBe(200);
      expect(res.body.policy_ids).toEqual([policyRes.body.id]);
    });

    test('refuses emptying policy_ids (400)', async () => {
      const res = await authenticatedTestClient(userToken)
        .patch(`/api/v1/triggers/${triggerId}`)
        .send({ policy_ids: [] });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('changing target_type re-validates the target and re-checks permission', async () => {
      const res = await authenticatedTestClient(userToken)
        .patch(`/api/v1/triggers/${triggerId}`)
        .send({ target_type: 'tool', target_id: httpToolId });
      expect(res.status).toBe(200);
      expect(res.body.target_type).toBe('tool');
      expect(res.body.target_id).toBe(httpToolId);
    });

    test('changing target_type without the new target-start action returns 403', async () => {
      const orchTrigger = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'patch-no-escalation',
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
        });

      const policyRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [
              {
                effect: 'Allow',
                action: ['triggers:UpdateTrigger', 'triggers:GetTrigger'],
              },
            ],
          },
        });
      const keyRes = await authenticatedTestClient(userToken)
        .post('/api/v1/api-keys')
        .send({
          name: 'No CallTool Key',
          project_id: projectId,
          policy_ids: [policyRes.body.id],
        });
      expect(keyRes.status).toBe(201);

      const res = await authenticatedTestClient(keyRes.body.key as string)
        .patch(`/api/v1/triggers/${orchTrigger.body.id}`)
        .send({ target_type: 'tool', target_id: httpToolId });
      expect(res.status).toBe(403);
    });

    test('updating a schedule trigger with an invalid cron returns 400', async () => {
      const scheduleId = (
        await authenticatedTestClient(userToken)
          .post('/api/v1/triggers')
          .send({
            policy_ids: [triggerPolicyId],
            project_id: projectId,
            name: 'patch-schedule',
            type: 'schedule',
            target_type: 'orchestration',
            target_id: orchestrationId,
            cron: '0 8 * * *',
          })
      ).body.id;

      const invalid = await authenticatedTestClient(userToken)
        .patch(`/api/v1/triggers/${scheduleId}`)
        .send({ cron: 'bogus' });
      expect(invalid.status).toBe(400);
      expect(invalid.body.error.code).toBe('INVALID_CRON_EXPRESSION');

      // A valid cron update recomputes next_fire_at.
      const valid = await authenticatedTestClient(userToken)
        .patch(`/api/v1/triggers/${scheduleId}`)
        .send({ cron: '30 9 * * 1' });
      expect(valid.status).toBe(200);
      expect(valid.body.cron).toBe('30 9 * * 1');
      expect(valid.body.next_fire_at).toBeTruthy();
    });

    test('an inactive schedule trigger has no next_fire_at until re-activated', async () => {
      const created = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'schedule-inactive-toggle',
          type: 'schedule',
          target_type: 'orchestration',
          target_id: orchestrationId,
          cron: '0 8 * * *',
          active: false,
        });
      expect(created.status).toBe(201);
      expect(created.body.next_fire_at).toBeNull();

      const cronWhileInactive = await authenticatedTestClient(userToken)
        .patch(`/api/v1/triggers/${created.body.id}`)
        .send({ cron: '30 9 * * 1' });
      expect(cronWhileInactive.status).toBe(200);
      expect(cronWhileInactive.body.next_fire_at).toBeNull();

      const activated = await authenticatedTestClient(userToken)
        .patch(`/api/v1/triggers/${created.body.id}`)
        .send({ active: true });
      expect(activated.status).toBe(200);
      expect(new Date(activated.body.next_fire_at).getTime()).toBeGreaterThan(
        Date.now()
      );

      const deactivated = await authenticatedTestClient(userToken)
        .patch(`/api/v1/triggers/${created.body.id}`)
        .send({ active: false });
      expect(deactivated.status).toBe(200);
      expect(deactivated.body.next_fire_at).toBeNull();

      const fetched = await authenticatedTestClient(userToken).get(
        `/api/v1/triggers/${created.body.id}`
      );
      expect(fetched.body.next_fire_at).toBeNull();
    });

    test('returns 404 for an unknown trigger', async () => {
      const res = await authenticatedTestClient(userToken)
        .patch('/api/v1/triggers/trg_missing')
        .send({ name: 'x' });
      expect(res.status).toBe(404);
    });

    test('unauthenticated request returns 401', async () => {
      const res = await testClient
        .patch(`/api/v1/triggers/${triggerId}`)
        .send({ name: 'x' });
      expect(res.status).toBe(401);
    });

    test('user without permission returns 404', async () => {
      const res = await authenticatedTestClient(noPermToken)
        .patch(`/api/v1/triggers/${triggerId}`)
        .send({ name: 'x' });
      expect(res.status).toBe(404);
    });
  });

  describe('DELETE /api/v1/triggers/:trigger_id', () => {
    let triggerId: string;

    beforeAll(async () => {
      triggerId = (
        await authenticatedTestClient(userToken)
          .post('/api/v1/triggers')
          .send({
            policy_ids: [triggerPolicyId],
            project_id: projectId,
            name: 'delete-one',
            type: 'manual',
            target_type: 'orchestration',
            target_id: orchestrationId,
          })
      ).body.id;
    });

    test('unauthenticated request returns 401', async () => {
      const res = await testClient.delete(`/api/v1/triggers/${triggerId}`);
      expect(res.status).toBe(401);
    });

    test('user without permission returns 404', async () => {
      const res = await authenticatedTestClient(noPermToken).delete(
        `/api/v1/triggers/${triggerId}`
      );
      expect(res.status).toBe(404);
    });

    test('deletes a trigger', async () => {
      const res = await authenticatedTestClient(userToken).delete(
        `/api/v1/triggers/${triggerId}`
      );
      expect(res.status).toBe(204);

      const after = await authenticatedTestClient(userToken).get(
        `/api/v1/triggers/${triggerId}`
      );
      expect(after.status).toBe(404);
    });

    test('returns 404 for an unknown trigger', async () => {
      const res = await authenticatedTestClient(userToken).delete(
        '/api/v1/triggers/trg_missing'
      );
      expect(res.status).toBe(404);
    });
  });

  describe('trigger secrets', () => {
    let webhookTriggerId: string;
    let manualTriggerId: string;
    let initialSecret: string;

    beforeAll(async () => {
      const wh = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'secret-webhook',
          type: 'webhook',
          target_type: 'orchestration',
          target_id: orchestrationId,
        });
      webhookTriggerId = wh.body.id;
      initialSecret = wh.body.secret;

      manualTriggerId = (
        await authenticatedTestClient(userToken)
          .post('/api/v1/triggers')
          .send({
            policy_ids: [triggerPolicyId],
            project_id: projectId,
            name: 'secret-manual',
            type: 'manual',
            target_type: 'orchestration',
            target_id: orchestrationId,
          })
      ).body.id;
    });

    test('GET secret returns the webhook secret', async () => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/triggers/${webhookTriggerId}/secret`
      );
      expect(res.status).toBe(200);
      expect(res.body.secret).toBe(initialSecret);
    });

    test('GET secret on a non-webhook trigger returns 400', async () => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/triggers/${manualTriggerId}/secret`
      );
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('TRIGGER_ACTION_NOT_ALLOWED');
    });

    test('GET secret returns 404 for an unknown trigger', async () => {
      const res = await authenticatedTestClient(userToken).get(
        '/api/v1/triggers/trg_missing/secret'
      );
      expect(res.status).toBe(404);
    });

    test('GET secret unauthenticated returns 401', async () => {
      const res = await testClient.get(
        `/api/v1/triggers/${webhookTriggerId}/secret`
      );
      expect(res.status).toBe(401);
    });

    test('GET secret without permission returns 404', async () => {
      const res = await authenticatedTestClient(noPermToken).get(
        `/api/v1/triggers/${webhookTriggerId}/secret`
      );
      expect(res.status).toBe(404);
    });

    test('rotate-secret returns a new secret', async () => {
      const res = await authenticatedTestClient(userToken).post(
        `/api/v1/triggers/${webhookTriggerId}/rotate-secret`
      );
      expect(res.status).toBe(200);
      expect(typeof res.body.secret).toBe('string');
      expect(res.body.secret).not.toBe(initialSecret);

      // the new secret is now returned by GET secret
      const after = await authenticatedTestClient(userToken).get(
        `/api/v1/triggers/${webhookTriggerId}/secret`
      );
      expect(after.body.secret).toBe(res.body.secret);

      const row = await db.Trigger.findOne({
        where: { publicId: webhookTriggerId },
      });
      expect(row!.secret).not.toBe(res.body.secret);
    });

    test('the secret is stored encrypted at rest, not in plaintext', async () => {
      const row = await db.Trigger.findOne({
        where: { publicId: webhookTriggerId },
      });

      const current = await authenticatedTestClient(userToken).get(
        `/api/v1/triggers/${webhookTriggerId}/secret`
      );

      expect(row!.secret).not.toBe(current.body.secret);
    });

    // A stored value this key cannot decrypt is never read as plaintext: it is
    // refused with a named error pointing at rotate-secret, rather than the raw
    // `unable to authenticate data` a bare decrypt would surface.
    test('an undecryptable stored secret is refused, its hint naming the remedy', async () => {
      const row = await db.Trigger.findOne({
        where: { publicId: webhookTriggerId },
      });
      const undecryptableSecret = 'b'.repeat(64);
      await row!.update({ secret: undecryptableSecret });

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/triggers/${webhookTriggerId}/secret`
      );

      expect(res.status).toBe(500);
      expect(res.body.error.code).toBe('SECRET_NOT_DECRYPTABLE');
      expect(res.body.error.hint).toMatch(/rotate/i);
      // The undecryptable value is never echoed back in the failure.
      expect(JSON.stringify(res.body)).not.toContain(undecryptableSecret);
    });

    test('rotate-secret on a non-webhook trigger returns 400', async () => {
      const res = await authenticatedTestClient(userToken).post(
        `/api/v1/triggers/${manualTriggerId}/rotate-secret`
      );
      expect(res.status).toBe(400);
    });

    test('rotate-secret unauthenticated returns 401', async () => {
      const res = await testClient.post(
        `/api/v1/triggers/${webhookTriggerId}/rotate-secret`
      );
      expect(res.status).toBe(401);
    });

    test('rotate-secret without permission returns 404', async () => {
      const res = await authenticatedTestClient(noPermToken).post(
        `/api/v1/triggers/${webhookTriggerId}/rotate-secret`
      );
      expect(res.status).toBe(404);
    });
  });

  // A scheduled firing has no caller to attach a credential to, so the bag is
  // stored on the trigger. It is write-only, like an eval run's: accepted on
  // write, never read back, so the record cannot be used to recover a value.
  describe('tool_context on a trigger', () => {
    test('is accepted on create and never returned', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: `ctx-create-${Date.now()}`,
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
          tool_context: { advertiserId: 'adv_123' },
        });

      expect(res.status).toBe(201);
      expect(res.body.tool_context).toBeUndefined();

      const read = await authenticatedTestClient(userToken).get(
        `/api/v1/triggers/${res.body.id}`
      );
      expect(read.status).toBe(200);
      expect(read.body.tool_context).toBeUndefined();
    });

    test('a key that cannot become a header is refused', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: `ctx-badkey-${Date.now()}`,
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
          tool_context: { 'bad key': 'v' },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TOOL_CONTEXT_KEY');
    });

    test('a {{secret:...}} reference to a secret that does not exist is refused at create', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: `ctx-badsecret-${Date.now()}`,
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
          tool_context: { token: '{{secret:sec_doesnotexist}}' },
        });

      // Refused here rather than at fire time — the point of allowing a stored
      // reference is that a firing nobody is watching does not discover it.
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('SECRET_NOT_FOUND');
    });

    // A firing resolves only the id form; any other `{{secret:...}}` reaches
    // the target as a literal, so it is refused on the write that declared it.
    test('a {{secret:...}} naming a secret by name is refused at create', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: `ctx-secret-name-${Date.now()}`,
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
          tool_context: { ocaToken: '{{secret:probe-no-such-secret}}' },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TEMPLATE_TOKEN');
      expect(res.body.error.meta.tokens).toEqual([
        '{{secret:probe-no-such-secret}}',
      ]);
    });

    test('a name reference is refused even when a secret of that name exists', async () => {
      const secretName = `trigger-ctx-by-name-${Date.now()}`;
      const secret = await authenticatedTestClient(userToken)
        .post('/api/v1/secrets')
        .send({ project_id: projectId, name: secretName, value: 'v' });
      expect(secret.status).toBe(201);

      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: `ctx-secret-existing-name-${Date.now()}`,
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
          tool_context: { ocaToken: `Bearer {{secret:${secretName}}}` },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TEMPLATE_TOKEN');
    });

    test('a name reference is refused on update and the stored bag is kept', async () => {
      const created = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: `ctx-secret-name-update-${Date.now()}`,
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
          tool_context: { advertiserId: 'adv_123' },
        });
      expect(created.status).toBe(201);

      const res = await authenticatedTestClient(userToken)
        .patch(`/api/v1/triggers/${created.body.id}`)
        .send({
          tool_context: { ocaToken: '{{secret:probe-no-such-secret}}' },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TEMPLATE_TOKEN');
      const stored = await db.Trigger.findOne({
        where: { publicId: created.body.id },
      });
      expect(stored?.toolContext).toEqual({ advertiserId: 'adv_123' });
    });

    test('a firing forwards the stored bag to the run it starts', async () => {
      const created = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: `ctx-fire-${Date.now()}`,
          type: 'manual',
          target_type: 'agent',
          target_id: agentId,
          input: { message: 'go' },
          tool_context: { advertiserId: 'adv_123' },
        });
      expect(created.status).toBe(201);

      mockCreateGeneration.mockResolvedValueOnce({
        id: 'gen_ctx1',
        traceId: 'trc_ctx1',
        status: 'completed',
        output: { model: 'llama3.2', content: 'done', finishReason: 'stop' },
      });

      const fired = await authenticatedTestClient(userToken)
        .post(`/api/v1/triggers/${created.body.id}/fire`)
        .send({});
      expect(fired.status).toBe(200);

      expect(mockCreateGeneration).toHaveBeenCalledWith(
        expect.objectContaining({
          toolContext: { advertiserId: 'adv_123' },
        })
      );
    });

    // The point of allowing a stored bag: the credential lives in the secret
    // store and the trigger holds only its id, resolved per firing so a
    // rotation takes effect without touching the trigger.
    test('a {{secret:...}} value is resolved at fire time', async () => {
      const secret = await authenticatedTestClient(userToken)
        .post('/api/v1/secrets')
        .send({
          project_id: projectId,
          name: `trigger-ctx-${Date.now()}`,
          value: 'the-real-token',
        });
      expect(secret.status).toBe(201);

      const created = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: `ctx-secret-${Date.now()}`,
          type: 'manual',
          target_type: 'agent',
          target_id: agentId,
          input: { message: 'go' },
          tool_context: { ocaToken: `{{secret:${secret.body.id}}}` },
        });
      expect(created.status).toBe(201);

      mockCreateGeneration.mockResolvedValueOnce({
        id: 'gen_ctx3',
        traceId: 'trc_ctx3',
        status: 'completed',
        output: { model: 'llama3.2', content: 'done', finishReason: 'stop' },
      });

      const fired = await authenticatedTestClient(userToken)
        .post(`/api/v1/triggers/${created.body.id}/fire`)
        .send({});
      expect(fired.status).toBe(200);

      expect(mockCreateGeneration).toHaveBeenCalledWith(
        expect.objectContaining({ toolContext: { ocaToken: 'the-real-token' } })
      );
    });

    // The secret store's guarantee is that a value never comes back on a read:
    // even `GET /secrets/{id}` reports `has_value` and not the value. A run
    // carries the bag it was started with on its own read, so resolving a
    // stored reference into one hands the plaintext to every principal holding
    // `orchestrations:GetRun`.
    test('a resolved {{secret:...}} does not surface on an orchestration run read', async () => {
      const secret = await authenticatedTestClient(userToken)
        .post('/api/v1/secrets')
        .send({
          project_id: projectId,
          name: `trigger-ctx-run-${Date.now()}`,
          value: 'must-not-surface',
        });
      expect(secret.status).toBe(201);

      const created = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: `ctx-run-secret-${Date.now()}`,
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
          tool_context: { ocaToken: `{{secret:${secret.body.id}}}` },
        });
      expect(created.status).toBe(201);

      const fired = await authenticatedTestClient(userToken)
        .post(`/api/v1/triggers/${created.body.id}/fire`)
        .send({});
      expect(fired.status).toBe(200);

      const run = await authenticatedTestClient(userToken).get(
        `/api/v1/orchestration-runs/${fired.body.result.result_id}`
      );
      expect(run.status).toBe(200);
      expect(JSON.stringify(run.body)).not.toContain('must-not-surface');
    });

    // The stored bag is a declaration its author is validated against; a
    // fire-time bag is caller data on a live request. Resolving the latter
    // would let anyone who may fire name any secret in the project and have
    // the server hand its plaintext to the target.
    test('a {{secret:...}} supplied at fire time is not resolved', async () => {
      const secret = await authenticatedTestClient(userToken)
        .post('/api/v1/secrets')
        .send({
          project_id: projectId,
          name: `trigger-ctx-fired-${Date.now()}`,
          value: 'must-not-leak',
        });
      expect(secret.status).toBe(201);

      const created = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: `ctx-fired-secret-${Date.now()}`,
          type: 'manual',
          target_type: 'agent',
          target_id: agentId,
          input: { message: 'go' },
        });
      expect(created.status).toBe(201);

      mockCreateGeneration.mockResolvedValueOnce({
        id: 'gen_ctx4',
        traceId: 'trc_ctx4',
        status: 'completed',
        output: { model: 'llama3.2', content: 'done', finishReason: 'stop' },
      });

      const ref = `{{secret:${secret.body.id}}}`;
      const fired = await authenticatedTestClient(userToken)
        .post(`/api/v1/triggers/${created.body.id}/fire`)
        .send({ tool_context: { ocaToken: ref } });
      expect(fired.status).toBe(200);

      expect(mockCreateGeneration).toHaveBeenCalledWith(
        expect.objectContaining({ toolContext: { ocaToken: ref } })
      );
    });

    // A firing whose target is a tool reaches it with no generation in
    // between, so nothing downstream would overwrite a forged identity key:
    // both halves of the bag drop them instead.
    test('drops the reserved identity keys from the stored and the fired bag', async () => {
      const created = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: `ctx-reserved-${Date.now()}`,
          type: 'manual',
          target_type: 'agent',
          target_id: agentId,
          input: { message: 'go' },
          tool_context: { Session_ID: 'ses_forged', locale: 'pt-BR' },
        });
      expect(created.status).toBe(201);

      const stored = await db.Trigger.findOne({
        where: { publicId: created.body.id },
      });
      expect(stored?.toolContext).toEqual({ locale: 'pt-BR' });

      mockCreateGeneration.mockResolvedValueOnce({
        id: 'gen_ctx_reserved',
        traceId: 'trc_ctx_reserved',
        status: 'completed',
        output: { model: 'llama3.2', content: 'done', finishReason: 'stop' },
      });

      const fired = await authenticatedTestClient(userToken)
        .post(`/api/v1/triggers/${created.body.id}/fire`)
        .send({ tool_context: { actor_id: 'act_forged', tenant: 'acme' } });
      expect(fired.status).toBe(200);

      expect(mockCreateGeneration).toHaveBeenCalledWith(
        expect.objectContaining({
          toolContext: { locale: 'pt-BR', tenant: 'acme' },
        })
      );
    });

    test('a fire-time bag overrides the stored one per key', async () => {
      const created = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: `ctx-override-${Date.now()}`,
          type: 'manual',
          target_type: 'agent',
          target_id: agentId,
          input: { message: 'go' },
          tool_context: { advertiserId: 'adv_123', locale: 'pt-BR' },
        });
      expect(created.status).toBe(201);

      mockCreateGeneration.mockResolvedValueOnce({
        id: 'gen_ctx2',
        traceId: 'trc_ctx2',
        status: 'completed',
        output: { model: 'llama3.2', content: 'done', finishReason: 'stop' },
      });

      const fired = await authenticatedTestClient(userToken)
        .post(`/api/v1/triggers/${created.body.id}/fire`)
        .send({ tool_context: { advertiserId: 'adv_999' } });
      expect(fired.status).toBe(200);

      expect(mockCreateGeneration).toHaveBeenCalledWith(
        expect.objectContaining({
          toolContext: { advertiserId: 'adv_999', locale: 'pt-BR' },
        })
      );
    });

    test('a formation-declared trigger carries the bag', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/formations')
        .send({
          project_id: projectId,
          name: `ctx-formation-${Date.now()}`,
          template: {
            resources: {
              CtxTrigger: {
                type: 'trigger',
                properties: {
                  policy_ids: [triggerPolicyId],
                  name: `ctx-tpl-${Date.now()}`,
                  type: 'manual',
                  target_type: 'agent',
                  target_id: agentId,
                  tool_context: { advertiserId: 'adv_tpl' },
                },
              },
            },
          },
        });

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('active');
      expect(res.body.resources[0].status).toBe('created');

      const read = await authenticatedTestClient(userToken).get(
        `/api/v1/triggers/${res.body.resources[0].physical_resource_id}`
      );
      expect(read.status).toBe(200);
      expect(read.body.tool_context).toBeUndefined();
    });

    // The template walk reaches the same validation a direct create does, which
    // is what shows the bag is forwarded rather than dropped on the way.
    test('a formation-declared bag is held to the same key rule', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/formations')
        .send({
          project_id: projectId,
          name: `ctx-formation-bad-${Date.now()}`,
          template: {
            resources: {
              CtxBadTrigger: {
                type: 'trigger',
                properties: {
                  policy_ids: [triggerPolicyId],
                  name: `ctx-tpl-bad-${Date.now()}`,
                  type: 'manual',
                  target_type: 'agent',
                  target_id: agentId,
                  tool_context: { 'bad key': 'v' },
                },
              },
            },
          },
        });

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('failed');
      expect(res.body.resources[0].status).toBe('failed');
    });

    test('a formation-declared bag is held to the same secret reference rule', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/formations')
        .send({
          project_id: projectId,
          name: `ctx-formation-secret-name-${Date.now()}`,
          template: {
            resources: {
              CtxNameTrigger: {
                type: 'trigger',
                properties: {
                  policy_ids: [triggerPolicyId],
                  name: `ctx-tpl-secret-name-${Date.now()}`,
                  type: 'manual',
                  target_type: 'agent',
                  target_id: agentId,
                  tool_context: { ocaToken: '{{secret:probe-no-such-secret}}' },
                },
              },
            },
          },
        });

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('failed');
      expect(res.body.resources[0].status).toBe('failed');
    });

    // A `${...}` placeholder is substituted before the trigger is written, so
    // the stored bag holds the id form a firing resolves.
    test('a formation-declared bag may reference a template secret by sub', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/formations')
        .send({
          project_id: projectId,
          name: `ctx-formation-secret-sub-${Date.now()}`,
          template: {
            resources: {
              CtxSecret: {
                type: 'secret',
                properties: {
                  name: `ctx-tpl-secret-${Date.now()}`,
                  value: 'v',
                },
              },
              CtxSubTrigger: {
                type: 'trigger',
                properties: {
                  policy_ids: [triggerPolicyId],
                  name: `ctx-tpl-secret-sub-${Date.now()}`,
                  type: 'manual',
                  target_type: 'agent',
                  target_id: agentId,
                  tool_context: {
                    ocaToken: { sub: '{{secret:${CtxSecret}}}' },
                  },
                },
              },
            },
          },
        });

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('active');
      const triggerId = res.body.resources.find((r: { logical_id: string }) => {
        return r.logical_id === 'CtxSubTrigger';
      }).physical_resource_id;
      const stored = await db.Trigger.findOne({
        where: { publicId: triggerId },
      });
      expect(stored?.toolContext).toEqual({
        ocaToken: expect.stringMatching(/^\{\{secret:sec_[A-Za-z0-9]+\}\}$/),
      });
    });
  });

  describe('POST /api/v1/triggers/:trigger_id/fire', () => {
    let orchTriggerId: string;
    let agentTriggerId: string;
    let inactiveTriggerId: string;

    beforeAll(async () => {
      orchTriggerId = (
        await authenticatedTestClient(userToken)
          .post('/api/v1/triggers')
          .send({
            policy_ids: [triggerPolicyId],
            project_id: projectId,
            name: 'fire-orch',
            type: 'manual',
            target_type: 'orchestration',
            target_id: orchestrationId,
            input: { seed: 1 },
          })
      ).body.id;

      agentTriggerId = (
        await authenticatedTestClient(userToken)
          .post('/api/v1/triggers')
          .send({
            policy_ids: [triggerPolicyId],
            project_id: projectId,
            name: 'fire-agent',
            type: 'manual',
            target_type: 'agent',
            target_id: agentId,
          })
      ).body.id;

      inactiveTriggerId = (
        await authenticatedTestClient(userToken)
          .post('/api/v1/triggers')
          .send({
            policy_ids: [triggerPolicyId],
            project_id: projectId,
            name: 'fire-inactive',
            type: 'manual',
            target_type: 'orchestration',
            target_id: orchestrationId,
            active: false,
          })
      ).body.id;
    });

    afterEach(() => {
      jest.clearAllMocks();
    });

    test('fires an orchestration trigger synchronously and records a firing', async () => {
      const before = new Date().toISOString();
      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/triggers/${orchTriggerId}/fire`)
        .send({ input: { extra: 2, fired_at: 'caller-supplied' } });

      expect(res.status).toBe(200);
      expect(res.body.id).toMatch(/^trg_fire_/);
      expect(res.body.source).toBe('manual');
      expect(res.body.status).toBe('completed');
      expect(res.body.result.target_type).toBe('orchestration');
      expect(res.body.result.result_id).toMatch(/^orch_run_/);
      // effective input is the shallow merge of static + fire-time input, and
      // the firing's own time overrides a supplied `fired_at`
      expect(res.body.input).toEqual({
        seed: 1,
        extra: 2,
        fired_at: expect.stringMatching(ISO_INSTANT),
      });
      expect(res.body.input.fired_at >= before).toBe(true);
      expect(res.body.input.fired_at <= new Date().toISOString()).toBe(true);
      expect(res.body.completed_at).toBeTruthy();
    });

    test('fires a tool trigger and records the firing outcome', async () => {
      const toolTriggerId = (
        await authenticatedTestClient(userToken)
          .post('/api/v1/triggers')
          .send({
            policy_ids: [triggerPolicyId],
            project_id: projectId,
            name: 'fire-tool',
            type: 'manual',
            target_type: 'tool',
            target_id: httpToolId,
            input: { url: 'https://example.invalid' },
          })
      ).body.id;

      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/triggers/${toolTriggerId}/fire`)
        .send({});

      // A tool's input is its call's arguments, checked against its own
      // schema, so no `fired_at` is added.
      expect(res.body.input).toEqual({ url: 'https://example.invalid' });
      // The firing always yields an auditable record; a bare http tool with no
      // reachable endpoint records a `failed` outcome rather than throwing.
      expect(res.status).toBe(200);
      expect(res.body.result?.target_type ?? 'tool').toBe('tool');
      expect(['completed', 'failed']).toContain(res.body.status);
      if (res.body.status === 'failed') {
        expect(res.body.error).toBeTruthy();
      }
    });

    test('fires an agent trigger with a verbatim messages array', async () => {
      mockCreateGeneration.mockResolvedValueOnce({
        id: 'gen_fire_msgs',
        traceId: 'trc_2',
        status: 'completed',
        output: { model: 'llama3.2', content: 'ok', finishReason: 'stop' },
      });

      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/triggers/${agentTriggerId}/fire`)
        .send({
          input: { messages: [{ role: 'user', content: 'from array' }] },
        });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('completed');
      expect(mockCreateGeneration).toHaveBeenCalledWith(
        expect.objectContaining({
          messages: [{ role: 'user', content: 'from array' }],
        })
      );
    });

    test('fires an agent trigger with a generic object input', async () => {
      mockCreateGeneration.mockResolvedValueOnce({
        id: 'gen_fire_obj',
        traceId: 'trc_3',
        status: 'completed',
        output: { model: 'llama3.2', content: 'ok', finishReason: 'stop' },
      });

      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/triggers/${agentTriggerId}/fire`)
        .send({ input: { topic: 'weather', when: 'today' } });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('completed');
      // a non-empty object with no message/messages is JSON-encoded into one user message
      const call = mockCreateGeneration.mock.calls[0][0] as {
        messages: Array<{ role: string; content: string }>;
      };
      expect(call.messages).toHaveLength(1);
      expect(call.messages[0].role).toBe('user');
      expect(call.messages[0].content).toContain('weather');
    });

    test('fires an agent trigger using the mocked generation boundary', async () => {
      mockCreateGeneration.mockResolvedValueOnce({
        id: 'gen_fire_1',
        traceId: 'trc_1',
        status: 'completed',
        output: { model: 'llama3.2', content: 'ok', finishReason: 'stop' },
      });

      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/triggers/${agentTriggerId}/fire`)
        .send({ input: { message: 'hello' } });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('completed');
      expect(res.body.result.target_type).toBe('agent');
      expect(res.body.result.result_id).toBe('gen_fire_1');
      expect(mockCreateGeneration).toHaveBeenCalledWith(
        expect.objectContaining({
          agentId,
          messages: [{ role: 'user', content: 'hello' }],
        })
      );
    });

    test('a manual fire records its caller as acted_as', async () => {
      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/triggers/${orchTriggerId}/fire`)
        .send({});

      expect(res.status).toBe(200);
      expect(res.body.acted_as).toEqual({
        principal_type: 'user',
        principal_id: expect.stringMatching(/^user_/),
        acts_for: null,
      });
    });

    test("a manual fire through an API key acts as the key's grant ∩ policy_ids", async () => {
      const fireOnly = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [{ effect: 'Allow', action: ['triggers:FireTrigger'] }],
          },
        });
      const createKey = async (policyIds: string[]) => {
        const res = await authenticatedTestClient(userToken)
          .post('/api/v1/api-keys')
          .send({
            name: `fire-key-${policyIds[0]}`,
            project_id: projectId,
            policy_ids: policyIds,
          });
        expect(res.status).toBe(201);
        return res.body as { id: string; key: string };
      };
      const narrowKey = await createKey([fireOnly.body.id]);
      const fullKey = await createKey([triggerPolicyId]);

      const refused = await authenticatedTestClient(narrowKey.key)
        .post(`/api/v1/triggers/${orchTriggerId}/fire`)
        .send({});
      const fired = await authenticatedTestClient(fullKey.key)
        .post(`/api/v1/triggers/${orchTriggerId}/fire`)
        .send({});

      expect(refused.status).toBe(200);
      expect(refused.body.status).toBe('failed');
      expect(refused.body.error.code).toBe('FORBIDDEN');
      expect(fired.status).toBe(200);
      expect(fired.body.acted_as).toEqual({
        principal_type: 'api_key',
        principal_id: fullKey.id,
        acts_for: null,
      });
    });

    test("a firing fails when the trigger's policy_ids cannot start its orchestration", async () => {
      const narrow = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [{ effect: 'Allow', action: ['triggers:GetTrigger'] }],
          },
        });
      const created = await authenticatedTestClient(adminToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [narrow.body.id],
          project_id: projectId,
          name: 'fire-narrow-policy',
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
        });

      const res = await authenticatedTestClient(adminToken)
        .post(`/api/v1/triggers/${created.body.id}/fire`)
        .send({});

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('failed');
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    test("a firing fails when the trigger's policy_ids cannot start its agent", async () => {
      const narrow = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [{ effect: 'Allow', action: ['triggers:GetTrigger'] }],
          },
        });
      const created = await authenticatedTestClient(adminToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [narrow.body.id],
          project_id: projectId,
          name: 'fire-narrow-agent',
          type: 'manual',
          target_type: 'agent',
          target_id: agentId,
          input: { prompt: 'hello' },
        });
      expect(created.status).toBe(201);

      const res = await authenticatedTestClient(adminToken)
        .post(`/api/v1/triggers/${created.body.id}/fire`)
        .send({});

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('failed');
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    test('empty agent input returns 400 TRIGGER_INPUT_INVALID', async () => {
      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/triggers/${agentTriggerId}/fire`)
        .send({});

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('TRIGGER_INPUT_INVALID');
    });

    test('firing an inactive trigger returns 409', async () => {
      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/triggers/${inactiveTriggerId}/fire`)
        .send({});
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('TRIGGER_NOT_ACTIVE');
    });

    test('unauthenticated fire returns 401', async () => {
      const res = await testClient
        .post(`/api/v1/triggers/${orchTriggerId}/fire`)
        .send({});
      expect(res.status).toBe(401);
    });

    test('fire without triggers:FireTrigger returns 404', async () => {
      const res = await authenticatedTestClient(noPermToken)
        .post(`/api/v1/triggers/${orchTriggerId}/fire`)
        .send({});
      expect(res.status).toBe(404);
    });

    test('recursion guard: work a firing began cannot fire (403)', async () => {
      const res = await workRequest({
        authority: triggerWorkAuthority({
          triggerPublicId: orchTriggerId,
          projectPublicId: projectId,
        }),
        method: 'post',
        path: `/api/v1/triggers/${orchTriggerId}/fire`,
        body: {},
      });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('TRIGGER_RECURSION_FORBIDDEN');
    });

    test('a firing nobody called acts under policy_ids alone', async () => {
      // Boundary policy that allows only listing triggers.
      const policy = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          name: 'runas-boundary',
          document: {
            statement: [{ effect: 'Allow', action: ['triggers:ListTriggers'] }],
          },
        });
      const boundTrigger = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [policy.body.id],
          project_id: projectId,
          name: 'runas-bound',
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
        });

      const asFiring = (request: {
        method: 'get' | 'post';
        path: string;
        body?: unknown;
      }) => {
        return workRequest({
          authority: triggerWorkAuthority({
            triggerPublicId: boundTrigger.body.id,
            projectPublicId: projectId,
          }),
          ...request,
        });
      };

      // policy_ids allow ListTriggers → the firing's work can list.
      const listRes = await asFiring({
        method: 'get',
        path: `/api/v1/triggers?project_id=${projectId}`,
      });
      expect(listRes.status).toBe(200);

      // A by-id refusal reads the firing's policies for the project it names.
      const getRes = await asFiring({
        method: 'get',
        path: `/api/v1/triggers/${boundTrigger.body.id}`,
      });
      expect(getRes.status).toBe(403);

      // policy_ids do not allow creating triggers → the creator's own
      // (broader) permissions do not reach the firing.
      const createRes = await asFiring({
        method: 'post',
        path: '/api/v1/triggers',
        body: {
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'runas-should-fail',
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
        },
      });
      expect(createRes.status).toBe(403);
    });

    test('a manual fire acts as its caller, whoever created the trigger', async () => {
      // A throwaway user creates a trigger, then is deleted.
      await authenticatedTestClient(adminToken)
        .post('/api/v1/users')
        .send({ username: 'triggersephemeral', password: 'ephemeralpass' });
      const ephemeralUsers = (
        await authenticatedTestClient(adminToken).get('/api/v1/users')
      ).body.data;
      const ephemeralId = ephemeralUsers.find(
        (u: { username: string; id: string }) => {
          return u.username === 'triggersephemeral';
        }
      ).id;
      const ephemeralPolicy = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          name: 'triggers-ephemeral',
          document: {
            statement: [
              {
                effect: 'Allow',
                action: ['triggers:CreateTrigger', 'orchestrations:StartRun'],
              },
            ],
          },
        });
      await authenticatedTestClient(adminToken)
        .put(`/api/v1/users/${ephemeralId}/policies`)
        .send({ policy_ids: [ephemeralPolicy.body.id] });
      const ephemeralToken = await loginAs(
        'triggersephemeral',
        'ephemeralpass'
      );

      const ephemeralTrigger = await authenticatedTestClient(ephemeralToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [ephemeralPolicy.body.id],
          project_id: projectId,
          name: 'fire-ephemeral',
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
        });
      expect(ephemeralTrigger.status).toBe(201);

      const deleteRes = await authenticatedTestClient(adminToken).delete(
        `/api/v1/users/${ephemeralId}`
      );
      expect(deleteRes.status).toBe(204);

      const res = await authenticatedTestClient(adminToken)
        .post(`/api/v1/triggers/${ephemeralTrigger.body.id}/fire`)
        .send({});
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('completed');
      expect(res.body.acted_as.principal_type).toBe('user');
    });
  });

  describe('orchestration input_schema validation at fire time', () => {
    let schemaTriggerId: string;

    beforeAll(async () => {
      const orch = await authenticatedTestClient(adminToken)
        .post('/api/v1/orchestrations')
        .send({
          project_id: projectId,
          name: 'schema-orch',
          nodes: [
            {
              id: 'start',
              type: 'transform',
              expression: { var: '' },
              state_mapping: { 'state.result': { var: 'output.output' } },
            },
          ],
          edges: [],
          input_schema: {
            type: 'object',
            required: ['count'],
            properties: {
              count: { type: 'integer' },
              amount: { type: ['number', 'null'] },
            },
          },
        });
      schemaTriggerId = (
        await authenticatedTestClient(userToken)
          .post('/api/v1/triggers')
          .send({
            policy_ids: [triggerPolicyId],
            project_id: projectId,
            name: 'fire-schema',
            type: 'manual',
            target_type: 'orchestration',
            target_id: orch.body.id,
          })
      ).body.id;
    });

    test('missing required input field returns 400', async () => {
      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/triggers/${schemaTriggerId}/fire`)
        .send({ input: {} });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('TRIGGER_INPUT_INVALID');
    });

    test('wrong input type returns 400', async () => {
      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/triggers/${schemaTriggerId}/fire`)
        .send({ input: { count: 'not-a-number' } });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('TRIGGER_INPUT_INVALID');
      expect(res.body.error.meta.violations).toEqual([
        { path: '/count', message: 'must be integer' },
      ]);
    });

    test('a value matching a type array fires', async () => {
      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/triggers/${schemaTriggerId}/fire`)
        .send({ input: { count: 1, amount: 400 } });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('completed');
    });

    test('a value outside a type array returns 400 naming its path', async () => {
      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/triggers/${schemaTriggerId}/fire`)
        .send({ input: { count: 1, amount: 'x' } });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('TRIGGER_INPUT_INVALID');
      expect(res.body.error.meta.violations).toEqual([
        { path: '/amount', message: 'must be number,null' },
      ]);
    });

    test('valid input fires successfully', async () => {
      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/triggers/${schemaTriggerId}/fire`)
        .send({ input: { count: 3 } });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('completed');
    });
  });

  describe('trigger firings queries', () => {
    let firedTriggerId: string;
    let firingId: string;

    beforeAll(async () => {
      firedTriggerId = (
        await authenticatedTestClient(userToken)
          .post('/api/v1/triggers')
          .send({
            policy_ids: [triggerPolicyId],
            project_id: projectId,
            name: 'firings-query',
            type: 'manual',
            target_type: 'orchestration',
            target_id: orchestrationId,
          })
      ).body.id;
      firingId = (
        await authenticatedTestClient(userToken)
          .post(`/api/v1/triggers/${firedTriggerId}/fire`)
          .send({})
      ).body.id;
    });

    test('lists firings for a trigger', async () => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/trigger-firings?trigger_id=${firedTriggerId}`
      );
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data.length).toBeGreaterThanOrEqual(1);
      expect(res.body.next_cursor).toBeNull();
      expect(res.body.data[0].trigger_id).toBe(firedTriggerId);
    });

    test('requires trigger_id (400)', async () => {
      const res = await authenticatedTestClient(userToken).get(
        '/api/v1/trigger-firings'
      );
      expect(res.status).toBe(400);
    });

    test('an unknown trigger_id returns 404', async () => {
      const res = await authenticatedTestClient(userToken).get(
        '/api/v1/trigger-firings?trigger_id=trg_doesnotexist0'
      );
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('RESOURCE_NOT_FOUND');
    });

    test('an absurd limit is clamped to MAX_LIST_LIMIT', async () => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/trigger-firings?trigger_id=${firedTriggerId}&limit=1000000`
      );
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBeLessThanOrEqual(100);
    });

    test('pages with limit and cursor', async () => {
      await authenticatedTestClient(userToken)
        .post(`/api/v1/triggers/${firedTriggerId}/fire`)
        .send({});
      const first = await authenticatedTestClient(userToken).get(
        `/api/v1/trigger-firings?trigger_id=${firedTriggerId}&limit=1`
      );
      expect(first.status).toBe(200);
      expect(first.body.data).toHaveLength(1);
      expect(typeof first.body.next_cursor).toBe('string');

      const second = await authenticatedTestClient(userToken).get(
        `/api/v1/trigger-firings?trigger_id=${firedTriggerId}&limit=1&cursor=${first.body.next_cursor}`
      );
      expect(second.status).toBe(200);
      expect(second.body.data).toHaveLength(1);
      expect(second.body.data[0].id).not.toBe(first.body.data[0].id);
    });

    test('gets a firing by id', async () => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/trigger-firings/${firingId}`
      );
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(firingId);
      expect(res.body.status).toBe('completed');
    });

    test('unknown firing returns 404', async () => {
      const res = await authenticatedTestClient(userToken).get(
        '/api/v1/trigger-firings/trg_fire_missing'
      );
      expect(res.status).toBe(404);
    });

    test('getting a firing by id without permission returns 404', async () => {
      const res = await authenticatedTestClient(noPermToken).get(
        `/api/v1/trigger-firings/${firingId}`
      );
      expect(res.status).toBe(404);
    });

    test('unauthenticated get firing by id returns 401', async () => {
      const res = await testClient.get(`/api/v1/trigger-firings/${firingId}`);
      expect(res.status).toBe(401);
    });

    test('unauthenticated firings list returns 401', async () => {
      const res = await testClient.get(
        `/api/v1/trigger-firings?trigger_id=${firedTriggerId}`
      );
      expect(res.status).toBe(401);
    });

    test('firings list without permission returns 404', async () => {
      const res = await authenticatedTestClient(noPermToken).get(
        `/api/v1/trigger-firings?trigger_id=${firedTriggerId}`
      );
      expect(res.status).toBe(404);
    });
  });

  describe('POST /hooks/triggers/:trigger_id (inbound)', () => {
    let hookTriggerId: string;
    let hookSecret: string;

    const sign = (args: {
      secret: string;
      body: string;
      timestamp?: number;
    }) => {
      const t = args.timestamp ?? Math.floor(Date.now() / 1000);
      const v1 = crypto
        .createHmac('sha256', args.secret)
        .update(`${t}.${args.body}`)
        .digest('hex');
      return `t=${t},v1=${v1}`;
    };

    const pollFiring = (firingId: string) => {
      return pollGet({
        token: userToken,
        path: `/api/v1/trigger-firings/${firingId}`,
        select: (body) => {
          return body;
        },
        predicate: (body) => {
          return ['completed', 'failed'].includes(body.status as string);
        },
      });
    };

    beforeAll(async () => {
      const created = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'inbound-hook',
          type: 'webhook',
          target_type: 'orchestration',
          target_id: orchestrationId,
        });
      hookTriggerId = created.body.id;
      hookSecret = created.body.secret;
    });

    test('accepts a validly-signed delivery with 202 and audits the firing', async () => {
      const body = JSON.stringify({ event: 'push', ref: 'main' });
      const res = await testClient
        .post(`/hooks/triggers/${hookTriggerId}`)
        .set('Content-Type', 'application/json')
        .set('X-Naturali-Engine-Signature', sign({ secret: hookSecret, body }))
        .send(body);

      expect(res.status).toBe(202);
      expect(res.body.firing_id).toMatch(/^trg_fire_/);
      expect(res.body.trigger_id).toBe(hookTriggerId);
      expect(res.body.status).toBe('queued');

      const firing = await pollFiring(res.body.firing_id);
      expect(firing.source).toBe('webhook');
      expect(firing.status).toBe('completed');
      expect(firing.input).toEqual({
        event: 'push',
        ref: 'main',
        fired_at: expect.stringMatching(ISO_INSTANT),
      });
    });

    // A firing nobody called runs under the trigger's own grant: the user who
    // created it is not part of its authority.
    test('a delivery fires after the trigger creator is deleted', async () => {
      const username = `hookcreator${Math.random().toString(36).slice(2, 8)}`;
      const created = await authenticatedTestClient(adminToken)
        .post('/api/v1/users')
        .send({ username, password: 'hookcreatorpass' });
      expect(created.status).toBe(201);
      await authenticatedTestClient(adminToken)
        .put(`/api/v1/users/${created.body.id}/policies`)
        .send({ policy_ids: [triggerPolicyId] });
      const creatorToken = await loginAs(username, 'hookcreatorpass');

      const trigger = await authenticatedTestClient(creatorToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: `orphan-hook-${username}`,
          type: 'webhook',
          target_type: 'orchestration',
          target_id: orchestrationId,
        });
      expect(trigger.status).toBe(201);

      const deleted = await authenticatedTestClient(adminToken).delete(
        `/api/v1/users/${created.body.id}`
      );
      expect(deleted.status).toBe(204);

      const body = JSON.stringify({ event: 'orphaned' });
      const res = await testClient
        .post(`/hooks/triggers/${trigger.body.id}`)
        .set('Content-Type', 'application/json')
        .set(
          'X-Naturali-Engine-Signature',
          sign({ secret: trigger.body.secret, body })
        )
        .send(body);
      expect(res.status).toBe(202);

      const firing = await pollFiring(res.body.firing_id);
      expect(firing.status).toBe('completed');
      expect(firing.acted_as).toEqual({
        principal_type: 'trigger',
        principal_id: trigger.body.id,
        acts_for: null,
      });
    });

    // Clears the window even when the request lands seconds after signing.
    const OUTSIDE_WINDOW_MARGIN_SECONDS = 60;

    describe('timestamped signature', () => {
      test('accepts t=,v1= within the tolerance window and keys the firing by its digest', async () => {
        const body = JSON.stringify({ event: 'timestamped' });
        const signature = sign({ secret: hookSecret, body });
        const res = await testClient
          .post(`/hooks/triggers/${hookTriggerId}`)
          .set('Content-Type', 'application/json')
          .set('X-Naturali-Engine-Signature', signature)
          .send(body);

        expect(res.status).toBe(202);
        const firing = await pollFiring(res.body.firing_id);
        expect(firing.idempotency_key).toBe(
          `${signature.split('v1=')[1]}:${hookTriggerId}`
        );
      });

      test('a timestamp older than the tolerance window returns 401', async () => {
        const body = JSON.stringify({ event: 'stale' });
        const res = await testClient
          .post(`/hooks/triggers/${hookTriggerId}`)
          .set('Content-Type', 'application/json')
          .set(
            'X-Naturali-Engine-Signature',
            sign({
              secret: hookSecret,
              body,
              timestamp:
                Math.floor(Date.now() / 1000) -
                (DEFAULT_SIGNATURE_TOLERANCE_SECONDS +
                  OUTSIDE_WINDOW_MARGIN_SECONDS),
            })
          )
          .send(body);
        expect(res.status).toBe(401);
        expect(res.body.error.code).toBe('UNAUTHORIZED');
      });

      test('a timestamp further ahead than the tolerance window returns 401', async () => {
        const body = JSON.stringify({ event: 'future' });
        const res = await testClient
          .post(`/hooks/triggers/${hookTriggerId}`)
          .set('Content-Type', 'application/json')
          .set(
            'X-Naturali-Engine-Signature',
            sign({
              secret: hookSecret,
              body,
              timestamp:
                Math.floor(Date.now() / 1000) +
                (DEFAULT_SIGNATURE_TOLERANCE_SECONDS +
                  OUTSIDE_WINDOW_MARGIN_SECONDS),
            })
          )
          .send(body);
        expect(res.status).toBe(401);
      });

      test('a digest over another timestamp returns 401', async () => {
        const body = JSON.stringify({ event: 'forged' });
        const now = Math.floor(Date.now() / 1000);
        const old = sign({
          secret: hookSecret,
          body,
          timestamp: now - 1000,
        });
        const forged = `t=${now},${old.split(',')[1]}`;
        const res = await testClient
          .post(`/hooks/triggers/${hookTriggerId}`)
          .set('Content-Type', 'application/json')
          .set('X-Naturali-Engine-Signature', forged)
          .send(body);
        expect(res.status).toBe(401);
      });

      test.each([
        [
          'no v1',
          (t: number) => {
            return `t=${t}`;
          },
        ],
        [
          'no t',
          () => {
            return `v1=${'0'.repeat(64)}`;
          },
        ],
        [
          'a non-numeric t',
          () => {
            return `t=abc,v1=${'0'.repeat(64)}`;
          },
        ],
      ])('a header with %s returns 401', async (_label, header) => {
        const body = JSON.stringify({ event: 'malformed' });
        const res = await testClient
          .post(`/hooks/triggers/${hookTriggerId}`)
          .set('Content-Type', 'application/json')
          .set(
            'X-Naturali-Engine-Signature',
            header(Math.floor(Date.now() / 1000))
          )
          .send(body);
        expect(res.status).toBe(401);
      });

      test.each([
        [
          'its elements reversed',
          (signature: string) => {
            return signature.split(',').reverse().join(',');
          },
        ],
        [
          'a space after the comma',
          (signature: string) => {
            return signature.replace(',', ', ');
          },
        ],
      ])('a valid digest with %s returns 401', async (_label, reshape) => {
        const body = JSON.stringify({ event: 'reshaped' });
        const res = await testClient
          .post(`/hooks/triggers/${hookTriggerId}`)
          .set('Content-Type', 'application/json')
          .set(
            'X-Naturali-Engine-Signature',
            reshape(sign({ secret: hookSecret, body }))
          )
          .send(body);
        expect(res.status).toBe(401);
      });

      test('a replayed delivery returns 409 HOOK_DELIVERY_REPLAYED and fires nothing', async () => {
        const body = JSON.stringify({ event: 'replayed' });
        const signature = sign({ secret: hookSecret, body });
        const send = () => {
          return testClient
            .post(`/hooks/triggers/${hookTriggerId}`)
            .set('Content-Type', 'application/json')
            .set('X-Naturali-Engine-Signature', signature)
            .send(body);
        };

        const first = await send();
        expect(first.status).toBe(202);
        const replay = await send();
        expect(replay.status).toBe(409);
        expect(replay.body.error.code).toBe('HOOK_DELIVERY_REPLAYED');

        const firings = await authenticatedTestClient(userToken).get(
          `/api/v1/trigger-firings?trigger_id=${hookTriggerId}&limit=100`
        );
        const replayed = firings.body.data.filter(
          (firing: { input: { event?: unknown } | null }) => {
            return firing.input?.event === 'replayed';
          }
        );
        expect(replayed).toHaveLength(1);
      });

      test('the same body signed at another timestamp is a new delivery', async () => {
        const body = JSON.stringify({ event: 'resent' });
        const now = Math.floor(Date.now() / 1000);
        const send = (timestamp: number) => {
          return testClient
            .post(`/hooks/triggers/${hookTriggerId}`)
            .set('Content-Type', 'application/json')
            .set(
              'X-Naturali-Engine-Signature',
              sign({ secret: hookSecret, body, timestamp })
            )
            .send(body);
        };
        expect((await send(now - 1)).status).toBe(202);
        expect((await send(now)).status).toBe(202);
      });
    });

    test('a bare-body sha256= signature with a valid HMAC returns 401', async () => {
      const body = JSON.stringify({ event: 'bare' });
      const digest = crypto
        .createHmac('sha256', hookSecret)
        .update(body)
        .digest('hex');
      const res = await testClient
        .post(`/hooks/triggers/${hookTriggerId}`)
        .set('Content-Type', 'application/json')
        .set('X-Naturali-Engine-Signature', `sha256=${digest}`)
        .send(body);
      expect(res.status).toBe(401);
    });

    test('wraps a non-object JSON body as { payload }', async () => {
      const body = '42';
      const res = await testClient
        .post(`/hooks/triggers/${hookTriggerId}`)
        .set('Content-Type', 'application/json')
        .set('X-Naturali-Engine-Signature', sign({ secret: hookSecret, body }))
        .send(body);

      expect(res.status).toBe(202);
      const firing = await pollFiring(res.body.firing_id);
      expect(firing.input).toEqual({
        payload: 42,
        fired_at: expect.stringMatching(ISO_INSTANT),
      });
    });

    test('NATURALI_ENGINE_HEADER_PREFIX names the signature header the hook reads', async () => {
      const saved = process.env.NATURALI_ENGINE_HEADER_PREFIX;
      process.env.NATURALI_ENGINE_HEADER_PREFIX = 'X-Acme-';
      try {
        const body = JSON.stringify({ event: 'push' });
        const prefixed = await testClient
          .post(`/hooks/triggers/${hookTriggerId}`)
          .set('Content-Type', 'application/json')
          .set('X-Acme-Signature', sign({ secret: hookSecret, body }))
          .send(body);
        const unprefixed = await testClient
          .post(`/hooks/triggers/${hookTriggerId}`)
          .set('Content-Type', 'application/json')
          .set(
            'X-Naturali-Engine-Signature',
            sign({ secret: hookSecret, body })
          )
          .send(body);

        expect(prefixed.status).toBe(202);
        expect(unprefixed.status).toBe(401);
      } finally {
        if (saved === undefined)
          delete process.env.NATURALI_ENGINE_HEADER_PREFIX;
        else process.env.NATURALI_ENGINE_HEADER_PREFIX = saved;
      }
    });

    test('missing signature returns 401', async () => {
      const body = JSON.stringify({ a: 1 });
      const res = await testClient
        .post(`/hooks/triggers/${hookTriggerId}`)
        .set('Content-Type', 'application/json')
        .send(body);
      expect(res.status).toBe(401);
    });

    test('bad signature returns 401', async () => {
      const body = JSON.stringify({ a: 1 });
      const res = await testClient
        .post(`/hooks/triggers/${hookTriggerId}`)
        .set('Content-Type', 'application/json')
        .set(
          'X-Naturali-Engine-Signature',
          sign({ secret: 'wrong-secret', body })
        )
        .send(body);
      expect(res.status).toBe(401);
    });

    test('unknown trigger returns 404', async () => {
      const body = JSON.stringify({ a: 1 });
      const res = await testClient
        .post('/hooks/triggers/trg_missing')
        .set('Content-Type', 'application/json')
        .set('X-Naturali-Engine-Signature', sign({ secret: hookSecret, body }))
        .send(body);
      expect(res.status).toBe(404);
    });

    test('non-webhook trigger returns 404 (existence not leaked)', async () => {
      const manual = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'inbound-manual',
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
        });
      const body = JSON.stringify({ a: 1 });
      const res = await testClient
        .post(`/hooks/triggers/${manual.body.id}`)
        .set('Content-Type', 'application/json')
        .set('X-Naturali-Engine-Signature', sign({ secret: hookSecret, body }))
        .send(body);
      expect(res.status).toBe(404);
    });

    test('inactive trigger returns 409 (only after a valid signature)', async () => {
      const created = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'inbound-inactive',
          type: 'webhook',
          target_type: 'orchestration',
          target_id: orchestrationId,
        });
      await authenticatedTestClient(userToken)
        .patch(`/api/v1/triggers/${created.body.id}`)
        .send({ active: false });

      const body = JSON.stringify({ a: 1 });
      const res = await testClient
        .post(`/hooks/triggers/${created.body.id}`)
        .set('Content-Type', 'application/json')
        .set(
          'X-Naturali-Engine-Signature',
          sign({ secret: created.body.secret, body })
        )
        .send(body);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('TRIGGER_NOT_ACTIVE');
    });

    test('invalid JSON body returns 400', async () => {
      const body = 'not-json{';
      const res = await testClient
        .post(`/hooks/triggers/${hookTriggerId}`)
        .set('Content-Type', 'application/json')
        .set('X-Naturali-Engine-Signature', sign({ secret: hookSecret, body }))
        .send(body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('HOOK_INVALID_JSON');
    });

    test('a body over 1 MiB returns 413', async () => {
      const body = JSON.stringify({ big: 'x'.repeat(1024 * 1024 + 10) });
      const res = await testClient
        .post(`/hooks/triggers/${hookTriggerId}`)
        .set('Content-Type', 'application/json')
        .set('X-Naturali-Engine-Signature', sign({ secret: hookSecret, body }))
        .send(body);
      expect(res.status).toBe(413);
    });
  });

  describe('cross-project isolation', () => {
    test('cannot bind a trigger in one project to a target from another', async () => {
      // orchestrationId lives in `projectId`. Creating a trigger scoped to
      // `otherProjectId` must not resolve that target — the target lookup is
      // confined to the trigger's project, so this fails at target validation.
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: otherProjectId,
          name: 'cross-project',
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
        });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('TRIGGER_TARGET_NOT_FOUND');
    });
  });

  // A schedule trigger on an Eval runs a suite on a cadence. The dispatch starts
  // a queued run: an eval is unbounded work, one generation per dataset item, so
  // blocking the scheduler tick on it is what `sync-async.md` exists to prevent.
  describe('eval targets', () => {
    let evalTriggerId: string;
    const workerWasDisabled = process.env.EVAL_WORKER_DISABLED;

    beforeAll(async () => {
      // The firing kicks the eval worker; without this it would drain the run's
      // items in the background against a `mockCreateGeneration` with nothing
      // queued, racing these assertions. Restored in `afterAll`.
      process.env.EVAL_WORKER_DISABLED = 'true';

      evalTriggerId = (
        await authenticatedTestClient(userToken)
          .post('/api/v1/triggers')
          .send({
            policy_ids: [triggerPolicyId],
            project_id: projectId,
            name: 'nightly-eval',
            type: 'schedule',
            target_type: 'eval',
            target_id: evalId,
            cron: '0 3 * * *',
          })
      ).body.id;
    });

    afterEach(() => {
      jest.clearAllMocks();
    });

    afterAll(() => {
      if (workerWasDisabled === undefined) {
        delete process.env.EVAL_WORKER_DISABLED;
      } else {
        process.env.EVAL_WORKER_DISABLED = workerWasDisabled;
      }
    });

    test('creates a schedule trigger targeting an eval', async () => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/triggers/${evalTriggerId}`
      );
      expect(res.status).toBe(200);
      expect(res.body.target_type).toBe('eval');
      expect(res.body.target_id).toBe(evalId);
      expect(res.body.next_fire_at).toBeTruthy();
    });

    test('an eval outside the project is rejected', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'unknown-eval-trigger',
          type: 'manual',
          target_type: 'eval',
          target_id: 'eval_missing',
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('TRIGGER_TARGET_NOT_FOUND');
    });

    test('an action is rejected on an eval target', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'eval-with-action',
          type: 'manual',
          target_type: 'eval',
          target_id: evalId,
          action: 'run',
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('TRIGGER_ACTION_NOT_ALLOWED');
    });

    test('creating an eval trigger without evaluations:RunEval returns 403', async () => {
      const res = await authenticatedTestClient(limitedToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [triggerPolicyId],
          project_id: projectId,
          name: 'escalating-eval-trigger',
          type: 'manual',
          target_type: 'eval',
          target_id: evalId,
        });

      expect(res.status).toBe(403);
    });

    test('firing an eval trigger queues a run that records its trigger origin', async () => {
      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/triggers/${evalTriggerId}/fire`)
        .send({});

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('completed');
      expect(res.body.result.target_type).toBe('eval');
      expect(res.body.result.status).toBe('queued');
      const runId = res.body.result.result_id as string;
      expect(runId).toMatch(/^evrun_/);
      // Not a single generation yet: the firing hands the work to the queue
      // instead of running the dataset inline on the scheduler's tick.
      expect(mockCreateGeneration).not.toHaveBeenCalled();

      const run = await authenticatedTestClient(userToken).get(
        `/api/v1/evals/${evalId}/runs/${runId}`
      );
      expect(run.status).toBe(200);
      expect(run.body.status).toBe('queued');
      expect(run.body.trigger_id).toBe(evalTriggerId);
    });

    test('a fire-time agent_version that names no archived config is rejected', async () => {
      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/triggers/${evalTriggerId}/fire`)
        .send({ input: { agent_version: 99 } });

      // The firing record exists and carries the rejection — a run is never
      // created for a request that could not be planned.
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('failed');
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });
  });

  // by-id handlers must authorize against a project SRN — not the implicit `*`
  // default — or such a principal can list but never get/update/delete.
  /**
   * A firing runs with the creator's authority, so the target is what decides
   * what a trigger can do. Repointing it is therefore the same privilege
   * question the create route already asks — and asking it only when
   * `target_type` changed left the far more ordinary move, swapping one
   * orchestration for another, unchecked.
   */
  describe('repointing a trigger re-checks the target-start action', () => {
    let repointToken: string;
    let allowedOrchestrationId: string;
    let forbiddenOrchestrationId: string;
    let triggerId: string;

    const createOrchestration = async (name: string) => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/orchestrations')
        .send({
          project_id: projectId,
          name,
          nodes: [
            {
              id: 'start',
              type: 'transform',
              expression: { var: '' },
              state_mapping: { 'state.result': { var: 'output.output' } },
            },
          ],
          edges: [],
        });
      return res.body.id as string;
    };

    beforeAll(async () => {
      allowedOrchestrationId = await createOrchestration('repoint-allowed');
      forbiddenOrchestrationId = await createOrchestration('repoint-forbidden');

      const createUserRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/users')
        .send({ username: 'triggersrepoint', password: 'repointpass' });

      // May start exactly one orchestration, and may update any trigger.
      const policyRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [
              {
                effect: 'Allow',
                action: [
                  'triggers:GetTrigger',
                  'triggers:UpdateTrigger',
                  'triggers:CreateTrigger',
                ],
                resource: ['*'],
              },
              {
                effect: 'Allow',
                action: ['orchestrations:StartRun'],
                resource: [
                  `srn:project/${projectId}/orchestration/${allowedOrchestrationId}`,
                ],
              },
            ],
          },
        });
      await authenticatedTestClient(adminToken)
        .put(`/api/v1/users/${createUserRes.body.id}/policies`)
        .send({ policy_ids: [policyRes.body.id] });
      repointToken = await loginAs('triggersrepoint', 'repointpass');

      // Every edit is held to the trigger's policies; this one the updater holds.
      const heldRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [{ effect: 'Allow', action: ['triggers:GetTrigger'] }],
          },
        });

      triggerId = (
        await authenticatedTestClient(adminToken)
          .post('/api/v1/triggers')
          .send({
            policy_ids: [heldRes.body.id],
            project_id: projectId,
            name: 'repoint-subject',
            type: 'manual',
            target_type: 'orchestration',
            target_id: allowedOrchestrationId,
          })
      ).body.id;
    });

    test('refuses a repoint to a target the updater cannot start', async () => {
      const res = await authenticatedTestClient(repointToken)
        .patch(`/api/v1/triggers/${triggerId}`)
        .send({ target_id: forbiddenOrchestrationId });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ACTION_NOT_HELD');
    });

    test('the trigger still points at the target it was created with', async () => {
      const res = await authenticatedTestClient(adminToken).get(
        `/api/v1/triggers/${triggerId}`
      );

      expect(res.status).toBe(200);
      expect(res.body.target_id).toBe(allowedOrchestrationId);
    });

    test('allows a repoint to a target the updater can start', async () => {
      const res = await authenticatedTestClient(repointToken)
        .patch(`/api/v1/triggers/${triggerId}`)
        .send({ target_id: allowedOrchestrationId });

      expect(res.status).toBe(200);
      expect(res.body.target_id).toBe(allowedOrchestrationId);
    });

    test('allows a rename from an updater who can start the target', async () => {
      const res = await authenticatedTestClient(repointToken)
        .patch(`/api/v1/triggers/${triggerId}`)
        .send({ name: 'repoint-subject-renamed' });

      expect(res.status).toBe(200);
      expect(res.body.name).toBe('repoint-subject-renamed');
    });
  });

  describe('shaping a firing re-checks the target-start action', () => {
    let shaperToken: string;
    let triggerId: string;

    beforeAll(async () => {
      const createUserRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/users')
        .send({ username: 'triggersshaper', password: 'shaperpass' });

      // May update and fire any trigger, but start no target.
      const policyRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [
              {
                effect: 'Allow',
                action: [
                  'triggers:GetTrigger',
                  'triggers:UpdateTrigger',
                  'triggers:FireTrigger',
                ],
                resource: ['*'],
              },
            ],
          },
        });
      await authenticatedTestClient(adminToken)
        .put(`/api/v1/users/${createUserRes.body.id}/policies`)
        .send({ policy_ids: [policyRes.body.id] });
      shaperToken = await loginAs('triggersshaper', 'shaperpass');

      const heldRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [{ effect: 'Allow', action: ['triggers:GetTrigger'] }],
          },
        });

      triggerId = (
        await authenticatedTestClient(adminToken)
          .post('/api/v1/triggers')
          .send({
            policy_ids: [heldRes.body.id],
            project_id: projectId,
            name: 'shape-subject',
            type: 'manual',
            target_type: 'orchestration',
            target_id: orchestrationId,
            input: { seed: 1 },
          })
      ).body.id;
    });

    test('refuses a fire carrying input from a caller who cannot start the target', async () => {
      const res = await authenticatedTestClient(shaperToken)
        .post(`/api/v1/triggers/${triggerId}/fire`)
        .send({ input: { seed: 2 } });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    test('refuses a fire carrying tool_context from a caller who cannot start the target', async () => {
      const res = await authenticatedTestClient(shaperToken)
        .post(`/api/v1/triggers/${triggerId}/fire`)
        .send({ tool_context: { region: 'eu' } });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    test('fails a fire from a caller who cannot start the target: it acts as caller ∩ policy_ids', async () => {
      const res = await authenticatedTestClient(shaperToken)
        .post(`/api/v1/triggers/${triggerId}/fire`)
        .send({});

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('failed');
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    test('refuses an input update from a caller who cannot start the target', async () => {
      const res = await authenticatedTestClient(shaperToken)
        .patch(`/api/v1/triggers/${triggerId}`)
        .send({ input: { seed: 3 } });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ACTION_NOT_HELD');
    });

    test('refuses a tool_context update from a caller who cannot start the target', async () => {
      const res = await authenticatedTestClient(shaperToken)
        .patch(`/api/v1/triggers/${triggerId}`)
        .send({ tool_context: { region: 'eu' } });

      expect(res.status).toBe(403);
    });

    test('refuses a policy_ids update from a caller who cannot start the target', async () => {
      const res = await authenticatedTestClient(shaperToken)
        .patch(`/api/v1/triggers/${triggerId}`)
        .send({ policy_ids: [triggerPolicyId] });

      expect(res.status).toBe(403);
    });

    test('keeps the stored input after a refused update', async () => {
      const res = await authenticatedTestClient(adminToken).get(
        `/api/v1/triggers/${triggerId}`
      );

      expect(res.status).toBe(200);
      expect(res.body.input).toEqual({ seed: 1 });
    });

    test('refuses a rename from a caller who cannot start the target', async () => {
      const res = await authenticatedTestClient(shaperToken)
        .patch(`/api/v1/triggers/${triggerId}`)
        .send({ name: 'shape-subject-renamed' });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ACTION_NOT_HELD');
    });
  });

  describe('SRN-scoped principal (project-scoped credential)', () => {
    let scopedToken: string;

    beforeAll(async () => {
      scopedToken = await createScopedPrincipal({
        adminToken,
        projectId,
        username: 'triggersscoped',
        actions: [
          'triggers:GetTrigger',
          'triggers:UpdateTrigger',
          'triggers:DeleteTrigger',
          'triggers:ListTriggerFirings',
          'orchestrations:StartRun',
        ],
      });
    });

    test('can get, list firings, update, and delete triggers', async () => {
      const held = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [{ effect: 'Allow', action: ['triggers:GetTrigger'] }],
          },
        });
      const created = await authenticatedTestClient(adminToken)
        .post('/api/v1/triggers')
        .send({
          policy_ids: [held.body.id],
          project_id: projectId,
          name: 'scoped-trigger',
          type: 'manual',
          target_type: 'orchestration',
          target_id: orchestrationId,
        });
      const id = created.body.id;

      const getRes = await authenticatedTestClient(scopedToken).get(
        `/api/v1/triggers/${id}`
      );
      expect(getRes.status).toBe(200);
      expect(getRes.body.id).toBe(id);

      const firingsRes = await authenticatedTestClient(scopedToken).get(
        `/api/v1/trigger-firings?trigger_id=${id}`
      );
      expect(firingsRes.status).toBe(200);

      const patchRes = await authenticatedTestClient(scopedToken)
        .patch(`/api/v1/triggers/${id}`)
        .send({ name: 'scoped-trigger-renamed' });
      expect(patchRes.status).toBe(200);

      const delRes = await authenticatedTestClient(scopedToken).delete(
        `/api/v1/triggers/${id}`
      );
      expect(delRes.status).toBe(204);
    });
  });
});
