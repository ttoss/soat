import { randomUUID } from 'node:crypto';

import { db } from 'src/db';
import { emitEvent } from 'src/lib/eventBus';
import { eventResourceName } from 'src/lib/eventPlacement';
import { fileException } from 'src/lib/exceptions';
import {
  asCustomEventName,
  type NaturaliEngineEventName,
  type NaturaliEngineResourceType,
} from 'src/lib/naturaliEngineEvents';

import { expectAdminListSpansProjects } from '../../fixtures/adminUnscopedList';
import {
  expireDueDecisions,
  openApproval,
} from '../../fixtures/approvalDecisions';
import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { pollFor } from '../../fixtures/poll';
import { authenticatedTestClient, loginAs, testClient } from '../../testClient';

// No public create endpoint — items are auto-filed by producers or filed
// `manual`. Lifecycle and dedup go through `fileException`, the only way to
// create one; the producers are driven end-to-end through their entry points.

describe('Exceptions', () => {
  let adminToken: string;
  let userToken: string;
  let noPermToken: string;
  let projectId: string;
  let projectInternalId: number;

  const listExceptions = async (query: string) => {
    return authenticatedTestClient(userToken).get(
      `/api/v1/exceptions?project_id=${projectId}${query}`
    );
  };

  // Producers file exceptions fire-and-forget off an event, so poll the
  // observable side effect rather than racing it.
  const waitForException = (
    predicate: (e: Record<string, unknown>) => boolean
  ): Promise<Record<string, unknown>> => {
    return pollFor({
      read: () => {
        return listExceptions('');
      },
      pick: (res) => {
        return (res.body.data as Record<string, unknown>[]).find(predicate);
      },
    });
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'exc',
      policyActions: [
        'agents:CreateAgentGeneration',
        'tools:CallTool',
        'exceptions:ListExceptions',
        'exceptions:GetException',
        'exceptions:AcknowledgeException',
        'exceptions:ResolveException',
        'orchestrations:CreateOrchestration',
        'orchestrations:StartRun',
        'orchestrations:GetRun',
        'guardrails:CreateGuardrail',
        'tools:CreateTool',
      ],
    });
    adminToken = setup.adminToken;
    userToken = setup.userToken;
    noPermToken = setup.noPermToken!;
    projectId = setup.projectId;
    const project = await db.Project.findOne({
      where: { publicId: projectId },
    });
    projectInternalId = project!.id as number;
  });

  describe('lifecycle', () => {
    test('file → list → get → acknowledge → resolve → already-resolved', async () => {
      const filed = await fileException({
        projectId: projectInternalId,
        kind: 'manual',
        title: 'Manual exception',
        detail: { foo: 'bar' },
      });
      expect(filed.id).toMatch(/^exc_/);
      expect(filed.status).toBe('open');
      expect(filed.severity).toBe('warning'); // manual default
      expect(filed.occurrence_count).toBe(1);

      const list = await listExceptions('');
      expect(list.status).toBe(200);
      expect(
        list.body.data.some((e: { id: string }) => {
          return e.id === filed.id;
        })
      ).toBe(true);

      const get = await authenticatedTestClient(userToken).get(
        `/api/v1/exceptions/${filed.id}`
      );
      expect(get.status).toBe(200);
      expect(get.body.id).toBe(filed.id);
      expect(get.body.project_id).toBe(projectId);
      expect(get.body.kind).toBe('manual');
      expect(get.body.acknowledged_by_principal_type).toBeNull();
      expect(get.body.resolved_by_principal_id).toBeNull();

      const ack = await authenticatedTestClient(userToken)
        .post(`/api/v1/exceptions/${filed.id}/acknowledge`)
        .send({});
      expect(ack.status).toBe(200);
      expect(ack.body.status).toBe('acknowledged');
      expect(ack.body.acknowledged_by_principal_type).toBe('user');
      expect(ack.body.acknowledged_by_principal_id).toMatch(/^user_/);

      const resolve = await authenticatedTestClient(userToken)
        .post(`/api/v1/exceptions/${filed.id}/resolve`)
        .send({ note: 'Fixed the root cause.' });
      expect(resolve.status).toBe(200);
      expect(resolve.body.status).toBe('resolved');
      expect(resolve.body.resolution_note).toBe('Fixed the root cause.');
      expect(resolve.body.resolved_by_principal_type).toBe('user');
      expect(resolve.body.resolved_by_principal_id).toMatch(/^user_/);

      const again = await authenticatedTestClient(userToken)
        .post(`/api/v1/exceptions/${filed.id}/resolve`)
        .send({});
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('EXCEPTION_ALREADY_RESOLVED');
    });

    test('a repeated status filter ORs its values', async () => {
      const file = (title: string) => {
        return fileException({
          projectId: projectInternalId,
          kind: 'manual',
          title,
        });
      };
      const open = await file('Still open');
      const acknowledged = await file('Someone is on it');
      const resolved = await file('Fixed');
      await authenticatedTestClient(userToken)
        .post(`/api/v1/exceptions/${acknowledged.id}/acknowledge`)
        .send({});
      await authenticatedTestClient(userToken)
        .post(`/api/v1/exceptions/${resolved.id}/resolve`)
        .send({});

      const res = await listExceptions(
        '&status=acknowledged&status=resolved&limit=100'
      );

      expect(res.status).toBe(200);
      const ids = res.body.data.map((e: { id: string }) => {
        return e.id;
      });
      expect(ids).toEqual(
        expect.arrayContaining([acknowledged.id, resolved.id])
      );
      expect(ids).not.toContain(open.id);
    });

    test('a status outside the vocabulary is refused with 400', async () => {
      const res = await listExceptions('&status=closed');

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test.each(['severity', 'kind'])(
      'a %s outside the vocabulary is refused with its allowed values',
      async (name) => {
        const res = await listExceptions(`&${name}=bogus`);

        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_FAILED');
        expect(res.body.error.meta.parameter).toBe(name);
        expect(res.body.error.meta.invalid).toEqual(['bogus']);
        expect(res.body.error.meta.allowed.length).toBeGreaterThan(0);
      }
    );

    test('an API key acknowledging and resolving names the key', async () => {
      const key = await authenticatedTestClient(userToken)
        .post('/api/v1/api-keys')
        .send({ name: 'exception-resolver-key' });
      expect(key.status).toBe(201);
      const filed = await fileException({
        projectId: projectInternalId,
        kind: 'manual',
        title: 'Resolved by a key',
      });

      const ack = await authenticatedTestClient(key.body.key)
        .post(`/api/v1/exceptions/${filed.id}/acknowledge`)
        .send({});
      expect(ack.status).toBe(200);
      const resolve = await authenticatedTestClient(key.body.key)
        .post(`/api/v1/exceptions/${filed.id}/resolve`)
        .send({});

      expect(resolve.status).toBe(200);
      expect(resolve.body).toMatchObject({
        acknowledged_by_principal_type: 'api_key',
        acknowledged_by_principal_id: key.body.id,
        resolved_by_principal_type: 'api_key',
        resolved_by_principal_id: key.body.id,
      });
    });

    test('unauthenticated list is 401', async () => {
      const res = await testClient.get('/api/v1/exceptions');
      expect(res.status).toBe(401);
    });

    test('list without permission is 403', async () => {
      const res = await authenticatedTestClient(noPermToken).get(
        `/api/v1/exceptions?project_id=${projectId}`
      );
      expect(res.status).toBe(403);
    });

    test('get a non-existent exception is 404', async () => {
      const res = await authenticatedTestClient(userToken).get(
        '/api/v1/exceptions/exc_doesnotexist000'
      );
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('EXCEPTION_NOT_FOUND');
    });

    test('a non-numeric limit is refused', async () => {
      const res = await listExceptions('&limit=not-a-number');
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('an admin without project_id lists every project', async () => {
      await fileException({
        projectId: projectInternalId,
        kind: 'manual',
        title: 'Admin listed',
      });
      await expectAdminListSpansProjects({
        adminToken,
        path: '/api/v1/exceptions',
        projectId,
      });
    });
  });

  describe('authorization on get / acknowledge / resolve', () => {
    let targetId: string;

    beforeAll(async () => {
      const filed = await fileException({
        projectId: projectInternalId,
        kind: 'manual',
        title: 'Auth target',
      });
      targetId = filed.id;
    });

    test('unauthenticated requests are 401', async () => {
      expect(
        (await testClient.get(`/api/v1/exceptions/${targetId}`)).status
      ).toBe(401);
      expect(
        (
          await testClient
            .post(`/api/v1/exceptions/${targetId}/acknowledge`)
            .send({})
        ).status
      ).toBe(401);
      expect(
        (
          await testClient
            .post(`/api/v1/exceptions/${targetId}/resolve`)
            .send({})
        ).status
      ).toBe(401);
    });

    test('requests without permission are 404', async () => {
      const client = authenticatedTestClient(noPermToken);
      expect((await client.get(`/api/v1/exceptions/${targetId}`)).status).toBe(
        404
      );
      expect(
        (
          await client
            .post(`/api/v1/exceptions/${targetId}/acknowledge`)
            .send({})
        ).status
      ).toBe(404);
      expect(
        (await client.post(`/api/v1/exceptions/${targetId}/resolve`).send({}))
          .status
      ).toBe(404);
    });

    // An action-only policy never exercises resource matching; this one does.
    test('a user with an SRN-scoped (not action-only) policy can get the item', async () => {
      const scopedUserRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/users')
        .send({ username: 'exc-srn-scoped', password: 'excSrnPass123' });
      const scopedPolicyRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [
              {
                effect: 'Allow',
                action: ['exceptions:GetException'],
                resource: [`srn:project/${projectId}/exception/${targetId}`],
              },
            ],
          },
        });
      await authenticatedTestClient(adminToken)
        .put(`/api/v1/users/${scopedUserRes.body.id}/policies`)
        .send({ policy_ids: [scopedPolicyRes.body.id] });
      const scopedToken = await loginAs('exc-srn-scoped', 'excSrnPass123');

      const response = await authenticatedTestClient(scopedToken).get(
        `/api/v1/exceptions/${targetId}`
      );

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(targetId);
    });
  });

  describe('dedup and severity', () => {
    test('repeated file with the same dedup_key folds into one item, incrementing occurrence_count', async () => {
      const dedupKey = 'excdedup:tripwire:1';
      const first = await fileException({
        projectId: projectInternalId,
        kind: 'guardrail_tripwire',
        title: 'Tripwire',
        dedupKey,
      });
      const second = await fileException({
        projectId: projectInternalId,
        kind: 'guardrail_tripwire',
        title: 'Tripwire',
        dedupKey,
      });
      expect(second.id).toBe(first.id);
      expect(second.occurrence_count).toBe(2);

      const list = await listExceptions('&kind=guardrail_tripwire');
      const matches = list.body.data.filter((e: { id: string }) => {
        return e.id === first.id;
      });
      expect(matches).toHaveLength(1);
      expect(matches[0].occurrence_count).toBe(2);
    });

    test('kind sets the default severity, and an explicit severity overrides it', async () => {
      const def = await fileException({
        projectId: projectInternalId,
        kind: 'run_failed',
        title: 'Run failed',
      });
      expect(def.severity).toBe('critical');

      const overridden = await fileException({
        projectId: projectInternalId,
        kind: 'run_failed',
        title: 'Run failed, but quiet',
        severity: 'info',
      });
      expect(overridden.severity).toBe('info');
    });
  });

  describe('producers', () => {
    test('a failed orchestration run files a run_failed exception', async () => {
      const toolRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'deletedBeforeRun',
          type: 'http',
          execute: { url: 'https://example.com/gone', method: 'POST' },
        });
      const createRes = await authenticatedTestClient(userToken)
        .post('/api/v1/orchestrations')
        .send({
          name: 'Exception Failing Run',
          project_id: projectId,
          nodes: [
            {
              id: 'boom',
              type: 'tool',
              tool_id: toolRes.body.id,
              input_mapping: {},
            },
          ],
          edges: [],
        });
      expect(createRes.status).toBe(201);
      // Deleted after the graph is written, so the node fails at run time.
      await authenticatedTestClient(adminToken).delete(
        `/api/v1/tools/${toolRes.body.id}`
      );

      const runRes = await authenticatedTestClient(userToken)
        .post('/api/v1/orchestration-runs')
        .send({ wait: true, orchestration_id: createRes.body.id, input: {} });
      expect(runRes.body.status).toBe('failed');

      const match = await waitForException((e) => {
        return (
          e.kind === 'run_failed' && e.orchestration_run_id === runRes.body.id
        );
      });
      expect(match).not.toBeNull();
      expect(match.severity).toBe('critical');
    });

    describe('child runs', () => {
      const createOrchestration = async (body: Record<string, unknown>) => {
        const res = await authenticatedTestClient(userToken)
          .post('/api/v1/orchestrations')
          .send({ project_id: projectId, edges: [], ...body });
        expect(res.status).toBe(201);
        return res.body.id as string;
      };

      // Its tool is deleted after the graph is written, so every run fails.
      const createFailingChild = async (name: string) => {
        const toolRes = await authenticatedTestClient(adminToken)
          .post('/api/v1/tools')
          .send({
            project_id: projectId,
            name: `${name}Tool`,
            type: 'http',
            execute: { url: 'https://example.com/gone', method: 'POST' },
          });
        const childId = await createOrchestration({
          name,
          nodes: [
            {
              id: 'boom',
              type: 'tool',
              tool_id: toolRes.body.id,
              input_mapping: {},
            },
          ],
        });
        await authenticatedTestClient(adminToken).delete(
          `/api/v1/tools/${toolRes.body.id}`
        );
        return childId;
      };

      const startRun = async (args: {
        orchestrationId: string;
        input: Record<string, unknown>;
      }) => {
        const res = await authenticatedTestClient(userToken)
          .post('/api/v1/orchestration-runs')
          .send({
            wait: true,
            orchestration_id: args.orchestrationId,
            input: args.input,
          });
        return res.body;
      };

      const childRunIds = async (parentRunId: string) => {
        const rows = await db.OrchestrationRun.findAll({
          where: { parentRunId },
        });
        expect(rows.length).toBeGreaterThan(0);
        return rows.map((row) => {
          return row.publicId as string;
        });
      };

      const exceptionsOnRuns = async (runIds: string[]) => {
        const res = await listExceptions('&kind=run_failed');
        return res.body.data.filter(
          (e: { orchestration_run_id: string | null }) => {
            return runIds.includes(e.orchestration_run_id ?? '');
          }
        );
      };

      test('a loop child that fails under on_item_error collect files no run_failed exception', async () => {
        const childId = await createFailingChild('Collected Child');
        const parentId = await createOrchestration({
          name: 'Exception Collecting Loop',
          nodes: [
            {
              id: 'fan',
              type: 'loop',
              orchestration_id: childId,
              collection: 'state.input.items',
              on_item_error: 'collect',
              state_mapping: {
                'state.failed_count': { var: 'output.failed_count' },
              },
            },
          ],
        });

        const run = await startRun({
          orchestrationId: parentId,
          input: { items: [1, 2] },
        });
        expect(run.status).toBe('completed');
        expect(run.state.failed_count).toBe(2);

        // A root failure emitted after the children settled bounds the wait.
        const sentinel = 'run_loop_sentinel';
        emitEvent({
          id: randomUUID(),
          type: 'orchestration_runs.failed',
          projectId: projectInternalId,
          projectPublicId: projectId,
          resourceType: 'orchestration_run',
          resourceId: sentinel,
          name: `srn:project/${projectId}/orchestration/${parentId}/orchestration_run/${sentinel}`,
          data: { id: sentinel, parent_orchestration_run_id: null },
          timestamp: new Date().toISOString(),
        });
        expect(
          await waitForException((e) => {
            return e.orchestration_run_id === sentinel;
          })
        ).not.toBeNull();

        expect(await exceptionsOnRuns(await childRunIds(run.id))).toEqual([]);
      });

      test('a child failure its parent propagates files one run_failed exception, on the parent', async () => {
        const childId = await createFailingChild('Propagated Child');
        const parentId = await createOrchestration({
          name: 'Exception Delegating Parent',
          nodes: [
            {
              id: 'delegate',
              type: 'sub_orchestration',
              orchestration_id: childId,
            },
          ],
        });

        const run = await startRun({ orchestrationId: parentId, input: {} });
        expect(run.status).toBe('failed');

        const parentException = await waitForException((e) => {
          return e.kind === 'run_failed' && e.orchestration_run_id === run.id;
        });
        expect(parentException).not.toBeNull();
        expect(parentException.detail).toMatchObject({
          code: 'RESOURCE_NOT_FOUND',
        });
        expect(await exceptionsOnRuns(await childRunIds(run.id))).toEqual([]);
      });
    });

    test('a guardrail tripwire on a tool node files a guardrail_tripwire exception', async () => {
      // class B with a guard that always fails, no escalate → tripwire.
      const guardrailRes = await authenticatedTestClient(userToken)
        .post('/api/v1/guardrails')
        .send({
          project_id: projectId,
          name: 'Always Trips',
          document: { class: 'B', guard: { '==': [1, 2] } },
        });
      expect(guardrailRes.status).toBe(201);

      const toolRes = await authenticatedTestClient(userToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'Tripwire Tool',
          type: 'http',
          execute: { url: 'https://example.com/tripwire', method: 'POST' },
          guardrail_ids: [guardrailRes.body.id],
        });
      expect(toolRes.status).toBe(201);

      const createRes = await authenticatedTestClient(userToken)
        .post('/api/v1/orchestrations')
        .send({
          name: 'Exception Tripwire Run',
          project_id: projectId,
          nodes: [
            {
              id: 'act',
              type: 'tool',
              tool_id: toolRes.body.id,
              input_mapping: {},
            },
          ],
          edges: [],
        });
      expect(createRes.status).toBe(201);

      const runRes = await authenticatedTestClient(userToken)
        .post('/api/v1/orchestration-runs')
        .send({ wait: true, orchestration_id: createRes.body.id, input: {} });
      expect(runRes.status).toBe(201);

      const match = await waitForException((e) => {
        return (
          e.kind === 'guardrail_tripwire' &&
          e.orchestration_run_id === runRes.body.id
        );
      });
      expect(match).not.toBeNull();
    });
  });

  // The producers are fire-and-forget off the event bus, so their branches
  // were covered only incidentally by other tests' handlers landing in time —
  // flaky enough to intermittently fail the coverage gate. Emitting directly
  // and polling the filed row makes every branch deterministic.
  describe('producer branch coverage (deterministic)', () => {
    const emit = (
      type: NaturaliEngineEventName,
      resourceType: NaturaliEngineResourceType,
      resourceId: string,
      data: Record<string, unknown>
    ) => {
      emitEvent({
        id: randomUUID(),
        type,
        projectId: projectInternalId,
        projectPublicId: projectId,
        resourceType,
        resourceId,
        name: eventResourceName({
          projectPublicId: projectId,
          resourceType,
          resourceId,
          parentId: 'orch_unused',
        }),
        data,
        timestamp: new Date().toISOString(),
      });
    };

    test('an expired approval decision files an approval_expired exception', async () => {
      const held = await openApproval({
        projectId: projectInternalId,
        source: { type: 'orchestration_run', id: 'run_exp_1', node: 'gate' },
        agentId: 'agent_exp_1',
        expiresInSeconds: -10,
      });
      await expireDueDecisions();
      const match = await waitForException((e) => {
        return (
          e.kind === 'approval_expired' &&
          e.orchestration_run_id === 'run_exp_1'
        );
      });
      expect(match).not.toBeNull();
      expect(match!.severity).toBe('warning');
      expect(match!.agent_id).toBe('agent_exp_1');
      expect(match!.detail).toMatchObject({
        decision_id: held.id,
        tool_id: 'tool_seedtool00000',
      });
    });

    test("generations.chain_limit files on the root generation's actor, one item per actor", async () => {
      for (const actorId of ['actor_chain_a', 'actor_chain_b']) {
        emit('generations.chain_limit', 'generation', 'gen_chain_root_1', {
          id: 'gen_chain_root_1',
          actor_id: actorId,
          refused_agent_id: 'agent_chain_1',
        });
        const match = await waitForException((e) => {
          return e.kind === 'chain_limit' && e.actor_id === actorId;
        });
        expect(match).toMatchObject({
          agent_id: 'agent_chain_1',
          occurrence_count: 1,
        });
      }
    });

    test('orchestration_runs.failed with no error detail files a run_failed exception', async () => {
      emit('orchestration_runs.failed', 'orchestration_run', 'run_noerr_1', {
        id: 'run_noerr_1',
      });
      const match = await waitForException((e) => {
        return (
          e.kind === 'run_failed' && e.orchestration_run_id === 'run_noerr_1'
        );
      });
      expect(match).not.toBeNull();
      expect(match!.detail).toBeNull();
    });

    test('guardrails.tripwire with a generation (no run) files on the agent', async () => {
      emit('guardrails.tripwire', 'guardrail', 'grd_gen_1', {
        id: 'grd_gen_1',
        guardrail_version: 1,
        tool_name: 'tool_gen_1',
        generation_id: 'gen_trip_1',
        agent_id: 'agent_trip_1',
      });
      const match = await waitForException((e) => {
        return (
          e.kind === 'guardrail_tripwire' &&
          typeof e.title === 'string' &&
          e.title.includes('tool_gen_1')
        );
      });
      expect(match).not.toBeNull();
      // No orchestration_run_id on the event → the non-run path.
      expect(match!.orchestration_run_id).toBeNull();
      expect(match!.guardrail_version).toBe('grd_gen_1@1');
      expect(match!.agent_id).toBe('agent_trip_1');
    });

    test('guardrails.tripwire with no run folds repeated trips of the same agent/tool call site into one item, ignoring the (always-fresh) generation id', async () => {
      emit('guardrails.tripwire', 'guardrail', 'grd_loop_1', {
        id: 'grd_loop_1',
        guardrail_version: 1,
        tool_name: 'tool_loop_1',
        generation_id: 'gen_loop_1',
        agent_id: 'agent_loop_1',
      });
      const first = await waitForException((e) => {
        return (
          e.kind === 'guardrail_tripwire' &&
          e.agent_id === 'agent_loop_1' &&
          typeof e.title === 'string' &&
          e.title.includes('tool_loop_1')
        );
      });
      expect(first).not.toBeNull();
      expect(first!.occurrence_count).toBe(1);

      // Same agent/tool call site, but a brand-new generation_id (as every real
      // agent generation gets) — must fold into the same open item.
      emit('guardrails.tripwire', 'guardrail', 'grd_loop_1', {
        id: 'grd_loop_1',
        guardrail_version: 1,
        tool_name: 'tool_loop_1',
        generation_id: 'gen_loop_2',
        agent_id: 'agent_loop_1',
      });
      const folded = await waitForException((e) => {
        return e.id === first!.id && e.occurrence_count === 2;
      });
      expect(folded).not.toBeNull();

      const res = await listExceptions('');
      const matches = (res.body.data as Record<string, unknown>[]).filter(
        (e) => {
          return (
            e.kind === 'guardrail_tripwire' &&
            e.agent_id === 'agent_loop_1' &&
            typeof e.title === 'string' &&
            e.title.includes('tool_loop_1')
          );
        }
      );
      expect(matches).toHaveLength(1);
    });

    test('an unmatched event type files no exception (handleEvent early return)', async () => {
      emit(
        asCustomEventName({ name: 'noop.unmatched' }),
        'orchestration_run',
        'noop_1',
        { whatever: true }
      );
      // handleEvent runs synchronously on emit; give any (non-existent) filer a
      // tick, then confirm nothing referencing this event was filed.
      await new Promise((resolve) => {
        return setTimeout(resolve, 50);
      });
      const res = await listExceptions('');
      const noop = (res.body.data as Record<string, unknown>[]).find((e) => {
        return typeof e.title === 'string' && e.title.includes('noop');
      });
      expect(noop).toBeUndefined();
    });

    test('a filer rejection is swallowed by handleEvent, not raised as an unhandled rejection', async () => {
      // A nonexistent internal project id makes the filer's insert fail the
      // projects FK deterministically — the only way to drive handleEvent's
      // .catch resilience branch deterministically, rather than leaving it to
      // whichever unrelated test happens to produce a filing failure.
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown) => {
        unhandled.push(reason);
      };
      process.on('unhandledRejection', onUnhandled);
      try {
        emitEvent({
          id: randomUUID(),
          type: 'orchestration_runs.failed',
          projectId: 999999999,
          projectPublicId: 'proj_does_not_exist',
          resourceType: 'orchestration_run',
          resourceId: 'run_fk_reject_1',
          name: 'srn:project/proj_does_not_exist/orchestration/orch_unused/orchestration_run/run_fk_reject_1',
          data: { id: 'run_fk_reject_1' },
          timestamp: new Date().toISOString(),
        });
        // The filer's DB insert rejects asynchronously; give it a bounded
        // moment to settle (same pattern as the unmatched-event test above).
        await new Promise((resolve) => {
          return setTimeout(resolve, 100);
        });
        expect(unhandled).toHaveLength(0);
        const res = await listExceptions('');
        const filed = (res.body.data as Record<string, unknown>[]).find((e) => {
          return (
            typeof e.title === 'string' && e.title.includes('run_fk_reject_1')
          );
        });
        expect(filed).toBeUndefined();
      } finally {
        process.off('unhandledRejection', onUnhandled);
      }
    });

    const fileConcurrently = async (args: {
      dedupKey: string;
      count: number;
    }) => {
      return Promise.all(
        Array.from({ length: args.count }, () => {
          return fileException({
            projectId: projectInternalId,
            kind: 'manual',
            title: 'Race',
            dedupKey: args.dedupKey,
          });
        })
      );
    };

    const sortedCounts = (items: { occurrence_count: number }[]) => {
      return items
        .map((item) => {
          return item.occurrence_count;
        })
        .sort((x, y) => {
          return x - y;
        });
    };

    test('concurrent files with the same fresh dedup key fold via the unique-violation path', async () => {
      const filed = await fileConcurrently({
        dedupKey: 'excrace:concurrent:1',
        count: 5,
      });
      // Each file answers the occurrence its own write recorded, whatever the
      // other writers did after it.
      expect(
        new Set(
          filed.map((item) => {
            return item.id;
          })
        ).size
      ).toBe(1);
      expect(sortedCounts(filed)).toEqual([1, 2, 3, 4, 5]);
    });

    test('concurrent recurrences of an open item lose no occurrence', async () => {
      const dedupKey = 'excrace:recurrence:1';
      const first = await fileException({
        projectId: projectInternalId,
        kind: 'manual',
        title: 'Race',
        dedupKey,
      });
      const recurrences = await fileConcurrently({ dedupKey, count: 5 });
      expect(sortedCounts(recurrences)).toEqual([2, 3, 4, 5, 6]);
      const stored = await authenticatedTestClient(userToken).get(
        `/api/v1/exceptions/${first.id}`
      );
      expect(stored.status).toBe(200);
      expect(stored.body.occurrence_count).toBe(6);
    });
  });
});
