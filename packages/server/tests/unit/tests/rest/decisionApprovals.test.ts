import { db } from 'src/db';
import type { HeldApproval } from 'src/lib/decisionApprovals';

import { expectAdminListSpansProjects } from '../../fixtures/adminUnscopedList';
import {
  approvalAnswer,
  approveDecision,
  expireDueDecisions,
  openApproval,
  rejectDecision,
} from '../../fixtures/approvalDecisions';
import {
  createScopedPrincipal,
  setupProjectWithUsers,
} from '../../fixtures/bootstrap';
import { pollUntil } from '../../fixtures/poll';
import {
  authenticatedTestClient,
  loginAs,
  testClient,
  workAuthorityOfToken,
  workClient,
} from '../../testClient';

// An approval decision is opened by the engine only, so these tests seed one
// through `openApproval` and drive its lifecycle through REST as a client does.

describe('Approval decisions', () => {
  let adminToken: string;
  let userToken: string;
  let noPermToken: string;
  let projectId: string;
  let projectInternalId: number;

  const seed = (
    overrides: Partial<Parameters<typeof openApproval>[0]> = {}
  ): Promise<HeldApproval> => {
    return openApproval({
      projectId: projectInternalId,
      reasoning: 'Refund exceeds auto-approve threshold',
      evidence: { orderId: 'ord_123' },
      predictedImpact: 'Issues a $500 refund',
      ...overrides,
    });
  };

  const answer = (args: { token: string; id: string; body: object }) => {
    return authenticatedTestClient(args.token)
      .post(`/api/v1/decisions/${args.id}/answer`)
      .send(args.body);
  };

  const ids = (body: { data: Array<{ id: string }> }) => {
    return body.data.map((item) => {
      return item.id;
    });
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'approvaldecisions',
      policyActions: [
        'deciders:ListDecisions',
        'deciders:GetDecision',
        'deciders:AnswerDecision',
        'deciders:ListDecisionRecurrences',
      ],
    });
    adminToken = setup.adminToken;
    userToken = setup.userToken;
    noPermToken = setup.noPermToken as string;
    projectId = setup.projectId;
    const project = await db.Project.findOne({
      where: { publicId: projectId },
    });
    projectInternalId = project!.id as number;
  });

  describe('GET /api/v1/decisions/{decision_id}', () => {
    test('an approval reads back with its question, proposal and source', async () => {
      const seeded = await seed({
        source: { type: 'orchestration_run', id: 'orun_x', node: 'review' },
        policyVersion: 'grd_x@2',
      });

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/decisions/${seeded.id}`
      );

      expect(res.status).toBe(200);
      expect(res.body.id).toMatch(/^dec_/);
      expect(res.body).toMatchObject({
        status: 'pending',
        answerer: { type: 'person' },
        questions: [{ type: 'approval', name: 'approval' }],
        proposed_action: {
          tool_id: 'tool_seedtool00000',
          arguments: { amount: 500 },
        },
        reasoning: 'Refund exceeds auto-approve threshold',
        evidence: { orderId: 'ord_123' },
        predicted_impact: 'Issues a $500 refund',
        dedup_key: null,
        previous_decision_id: null,
        policy_version: 'grd_x@2',
        source: { type: 'orchestration_run', id: 'orun_x', node: 'review' },
        answers: null,
      });
      expect(res.body.expires_at).toBeDefined();
    });

    test('a decision opened through the API carries no source', async () => {
      const created = await authenticatedTestClient(adminToken)
        .post('/api/v1/decisions')
        .send({
          project_id: projectId,
          answerer: { type: 'person' },
          questions: [
            { type: 'predicate', name: 'ok', instructions: 'Is it ok?' },
          ],
          input: 'x',
        });

      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({
        source: null,
        proposed_action: null,
        reasoning: null,
        evidence: null,
        predicted_impact: null,
        dedup_key: null,
        previous_decision_id: null,
        policy_version: null,
      });
    });
  });

  describe('POST /api/v1/decisions with an approval question', () => {
    test('is refused: only the engine opens an approval', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/decisions')
        .send({
          project_id: projectId,
          answerer: { type: 'person' },
          questions: [
            { type: 'approval', name: 'approval', instructions: 'Approve?' },
          ],
          input: 'x',
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('a decider declaring one is refused', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/deciders')
        .send({
          project_id: projectId,
          name: 'approver',
          answerer: { type: 'person' },
          questions: [
            { type: 'approval', name: 'approval', instructions: 'Approve?' },
          ],
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('opening', () => {
    test('a proposal while its decision is pending gets that decision', async () => {
      const dedupKey = 'decision-approvals:pending';
      const first = await seed({ dedupKey });
      const second = await seed({ dedupKey });

      expect(second.id).toBe(first.id);
    });

    test('a proposal after a rejection links the rejected decision', async () => {
      const dedupKey = 'decision-approvals:rejected';
      const first = await seed({ dedupKey });
      await rejectDecision({ token: userToken, id: first.id, reason: 'no' });

      const again = await seed({ dedupKey });
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/decisions/${again.id}`
      );

      expect(again.id).not.toBe(first.id);
      expect(res.body.previous_decision_id).toBe(first.id);
      expect(res.body.status).toBe('pending');
    });

    test('a write that loses the pending dedup race with no winner rethrows', async () => {
      const uniqueError = Object.assign(new Error('duplicate key'), {
        name: 'SequelizeUniqueConstraintError',
      });
      const spy = jest
        .spyOn(db.Decision, 'create')
        .mockRejectedValueOnce(uniqueError);
      try {
        await expect(seed({ dedupKey: 'race-no-winner' })).rejects.toThrow(
          'duplicate key'
        );
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('POST /api/v1/decisions/{decision_id}/answer', () => {
    test('approving completes the decision and names who answered', async () => {
      const seeded = await seed();

      const res = await approveDecision({ token: userToken, id: seeded.id });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('completed');
      expect(res.body.answered_by).toMatchObject({ type: 'user' });
      expect(res.body.answered_by.id).toMatch(/^user_/);
      expect(res.body.answers).toEqual([
        {
          type: 'approval',
          name: 'approval',
          approved: true,
          reason: null,
          arguments: null,
        },
      ]);
      expect(res.body.answers_by_name.approval.approved).toBe(true);
    });

    test('rejecting completes the decision with its reason', async () => {
      const seeded = await seed();

      const res = await rejectDecision({
        token: userToken,
        id: seeded.id,
        reason: 'Exceeds monthly budget',
      });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('completed');
      expect(res.body.answers_by_name.approval).toMatchObject({
        approved: false,
        reason: 'Exceeds monthly budget',
      });
    });

    test('a rejection without a reason is refused and nothing is written', async () => {
      const seeded = await seed();

      const res = await rejectDecision({ token: userToken, id: seeded.id });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      const after = await authenticatedTestClient(userToken).get(
        `/api/v1/decisions/${seeded.id}`
      );
      expect(after.body.status).toBe('pending');
    });

    test('a rejection carrying arguments is refused', async () => {
      const seeded = await seed();

      const res = await answer({
        token: adminToken,
        id: seeded.id,
        body: approvalAnswer({
          approved: false,
          reason: 'no',
          arguments: { amount: 1 },
        }),
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('an API key answering names the key, not its owner', async () => {
      const key = await authenticatedTestClient(userToken)
        .post('/api/v1/api-keys')
        .send({ name: 'approval-answer-key' });
      expect(key.status).toBe(201);
      const seeded = await seed();

      const res = await approveDecision({ token: key.body.key, id: seeded.id });

      expect(res.status).toBe(200);
      expect(res.body.answered_by).toMatchObject({
        type: 'api_key',
        id: key.body.id,
      });
    });

    test('approving with arguments keeps the proposal and records the edit', async () => {
      const seeded = await seed();

      const res = await approveDecision({
        token: adminToken,
        id: seeded.id,
        arguments: { amount: 450 },
      });

      expect(res.status).toBe(200);
      expect(res.body.answers_by_name.approval.arguments).toEqual({
        amount: 450,
      });
      expect(res.body.proposed_action.arguments).toEqual({ amount: 500 });
    });

    test('non-object arguments are refused', async () => {
      const seeded = await seed();

      const res = await approveDecision({
        token: adminToken,
        id: seeded.id,
        arguments: [1, 2, 3],
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('a decision proposing no action refuses arguments and stays pending', async () => {
      const seeded = await seed({
        source: { type: 'task', id: 'task_missing', transition: 'go' },
        proposedAction: null,
      });

      const res = await approveDecision({
        token: adminToken,
        id: seeded.id,
        arguments: { amount: 450 },
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('DECISION_INVALID_EDIT');
      const after = await authenticatedTestClient(adminToken).get(
        `/api/v1/decisions/${seeded.id}`
      );
      expect(after.body.status).toBe('pending');
    });

    test('answering a completed decision is 409', async () => {
      const seeded = await seed();
      await approveDecision({ token: userToken, id: seeded.id });

      const res = await approveDecision({ token: userToken, id: seeded.id });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('DECISION_NOT_PENDING');
    });

    test('concurrent answers settle the decision once', async () => {
      const seeded = await seed();
      const responses = await Promise.all([
        approveDecision({ token: userToken, id: seeded.id }),
        rejectDecision({ token: userToken, id: seeded.id, reason: 'no' }),
        approveDecision({ token: userToken, id: seeded.id }),
      ]);

      const won = responses.filter((res) => {
        return res.status === 200;
      });
      expect(won).toHaveLength(1);
      for (const res of responses) {
        if (res.status === 200) continue;
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('DECISION_NOT_PENDING');
      }
    });

    test('answering past expires_at is 409 and the decision expires', async () => {
      const seeded = await seed({ expiresInSeconds: -10 });

      const res = await approveDecision({ token: userToken, id: seeded.id });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('DECISION_EXPIRED');
    });

    test('unauthenticated request returns 401', async () => {
      const seeded = await seed();
      const res = await testClient
        .post(`/api/v1/decisions/${seeded.id}/answer`)
        .send(approvalAnswer({ approved: true }));
      expect(res.status).toBe(401);
    });

    test('user without permission returns 404', async () => {
      const seeded = await seed();
      const res = await approveDecision({ token: noPermToken, id: seeded.id });
      expect(res.status).toBe(404);
    });
  });

  // A builtin `answer-decision` call is in-process work: it answers any
  // decision but an approval, which an agent must never settle for itself.
  describe('answering from in-process work', () => {
    test('an approval is refused with DECISION_ANSWERED_BY_PERSON', async () => {
      const seeded = await seed();
      const work = workClient(
        await workAuthorityOfToken({ token: adminToken, project: projectId })
      );

      const res = await work
        .post(`/api/v1/decisions/${seeded.id}/answer`)
        .send(approvalAnswer({ approved: true }));

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('DECISION_ANSWERED_BY_PERSON');
      const after = await authenticatedTestClient(adminToken).get(
        `/api/v1/decisions/${seeded.id}`
      );
      expect(after.body.status).toBe('pending');
    });

    test('any other decision is answered', async () => {
      const created = await authenticatedTestClient(adminToken)
        .post('/api/v1/decisions')
        .send({
          project_id: projectId,
          answerer: { type: 'person' },
          questions: [
            { type: 'predicate', name: 'ok', instructions: 'Is it ok?' },
          ],
          input: 'x',
        });
      const work = workClient(
        await workAuthorityOfToken({ token: adminToken, project: projectId })
      );

      const res = await work
        .post(`/api/v1/decisions/${created.body.id}/answer`)
        .send({ answers: [{ name: 'ok', probability: 1 }] });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('completed');
    });
  });

  describe('answering is granted by producer (deciders:SourceType)', () => {
    let taskOnlyToken: string;

    beforeAll(async () => {
      const user = await authenticatedTestClient(adminToken)
        .post('/api/v1/users')
        .send({ username: 'runapprover', password: 'runapproverpass' });
      const policy = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [
              {
                effect: 'Allow',
                action: ['deciders:GetDecision'],
                resource: [`srn:project/${projectId}`],
              },
              {
                effect: 'Allow',
                action: ['deciders:AnswerDecision'],
                resource: [`srn:project/${projectId}`],
                condition: {
                  StringEquals: { 'deciders:SourceType': 'orchestration_run' },
                },
              },
            ],
          },
        });
      expect(policy.status).toBe(201);
      await authenticatedTestClient(adminToken)
        .put(`/api/v1/users/${user.body.id}/policies`)
        .send({ policy_ids: [policy.body.id] });
      taskOnlyToken = await loginAs('runapprover', 'runapproverpass');
    });

    test('a grant on one producer answers its decisions', async () => {
      const seeded = await seed({
        source: { type: 'orchestration_run', id: 'orun_missing', node: 'n' },
      });

      const res = await approveDecision({
        token: taskOnlyToken,
        id: seeded.id,
      });

      expect(res.status).toBe(200);
    });

    test("and no other producer's", async () => {
      const seeded = await seed();

      const res = await approveDecision({
        token: taskOnlyToken,
        id: seeded.id,
      });

      expect(res.status).toBe(403);
    });
  });

  /**
   * Approving as proposed adjudicates a call somebody else's agent composed;
   * editing composes a new one, which runs under the proposer's authority.
   */
  describe('editing arguments needs the authority to make the call', () => {
    let callerToken: string;
    let httpToolId: string;
    let builtinToolId: string;

    beforeAll(async () => {
      callerToken = await createScopedPrincipal({
        adminToken,
        projectId,
        username: 'approvaldecisionscaller',
        actions: [
          'deciders:AnswerDecision',
          'deciders:GetDecision',
          'tools:CallTool',
        ],
      });
      const httpTool = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'refund-tool',
          type: 'http',
          execute: { url: 'https://example.com/refund', method: 'POST' },
          parameters: {
            type: 'object',
            properties: { amount: { type: 'number', maximum: 1000 } },
            required: ['amount'],
          },
        });
      httpToolId = httpTool.body.id;
      const builtinTool = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'platform',
          type: 'builtin',
          actions: ['delete-agent'],
        });
      builtinToolId = builtinTool.body.id;
    });

    test('an answerer who may only answer cannot edit', async () => {
      const seeded = await seed({
        proposedAction: { toolId: httpToolId, arguments: { amount: 500 } },
      });

      const res = await approveDecision({
        token: userToken,
        id: seeded.id,
        arguments: { amount: 900 },
      });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    test('the same answerer can still approve as proposed', async () => {
      const seeded = await seed({
        proposedAction: { toolId: httpToolId, arguments: { amount: 500 } },
      });

      const res = await approveDecision({ token: userToken, id: seeded.id });

      expect(res.status).toBe(200);
    });

    test('an answerer who may call the tool can edit', async () => {
      const seeded = await seed({
        proposedAction: { toolId: httpToolId, arguments: { amount: 500 } },
      });

      const res = await approveDecision({
        token: callerToken,
        id: seeded.id,
        arguments: { amount: 450 },
      });

      expect(res.status).toBe(200);
    });

    test('editing a builtin proposal needs the action itself', async () => {
      const seeded = await seed({
        proposedAction: {
          toolId: builtinToolId,
          action: 'delete-agent',
          arguments: { agent_id: 'agent_theirs00000000' },
        },
      });

      const res = await approveDecision({
        token: callerToken,
        id: seeded.id,
        arguments: { agent_id: 'agent_mine000000000' },
      });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    test('arguments the tool schema refuses are DECISION_INVALID_EDIT', async () => {
      const seeded = await seed({
        proposedAction: { toolId: httpToolId, arguments: { amount: 500 } },
      });

      const res = await approveDecision({
        token: adminToken,
        id: seeded.id,
        arguments: { amount: 999999 },
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('DECISION_INVALID_EDIT');
      expect(res.body.error.message).toMatch(/amount/);
    });

    test('a missing required field is refused', async () => {
      const seeded = await seed({
        proposedAction: { toolId: httpToolId, arguments: { amount: 500 } },
      });

      const res = await approveDecision({
        token: adminToken,
        id: seeded.id,
        arguments: { note: 'no amount' },
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('DECISION_INVALID_EDIT');
    });
  });

  describe('expiry', () => {
    test('the sweep expires a due approval and fires decisions.expired', async () => {
      const seeded = await seed({ expiresInSeconds: -10 });

      const claimed = await expireDueDecisions();

      expect(claimed).toBeGreaterThanOrEqual(1);
      const res = await pollUntil({
        read: () => {
          return authenticatedTestClient(userToken).get(
            `/api/v1/decisions/${seeded.id}`
          );
        },
        done: (read) => {
          return read.body.status === 'expired';
        },
      });
      expect(res.body.status).toBe('expired');
    });

    test('a decision not yet due stays pending', async () => {
      const seeded = await seed({ expiresInSeconds: 3600 });

      await expireDueDecisions();

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/decisions/${seeded.id}`
      );
      expect(res.body.status).toBe('pending');
    });
  });

  describe('GET /api/v1/decisions filters', () => {
    test('source_type keeps the decisions of that producer', async () => {
      const call = await seed();
      const run = await seed({
        source: { type: 'orchestration_run', id: 'orun_f', node: 'n' },
      });

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/decisions?project_id=${projectId}&source_type=generation&limit=100`
      );

      expect(res.status).toBe(200);
      expect(ids(res.body)).toContain(call.id);
      expect(ids(res.body)).not.toContain(run.id);
    });

    test('an unknown source_type is 400', async () => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/decisions?project_id=${projectId}&source_type=carrier_pigeon`
      );
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('expires_from and expires_to bound expires_at', async () => {
      const early = await seed({ expiresInSeconds: 1000 });
      const middle = await seed({ expiresInSeconds: 2000 });
      const late = await seed({ expiresInSeconds: 3000 });
      const at = (held: HeldApproval) => {
        return encodeURIComponent(held.expiresAt!.toISOString());
      };

      const exact = await authenticatedTestClient(userToken).get(
        `/api/v1/decisions?project_id=${projectId}&expires_from=${at(middle)}&expires_to=${at(middle)}&limit=100`
      );
      const upTo = await authenticatedTestClient(userToken).get(
        `/api/v1/decisions?project_id=${projectId}&expires_to=${at(middle)}&limit=100`
      );

      expect(exact.status).toBe(200);
      expect(ids(exact.body)).toEqual([middle.id]);
      expect(ids(upTo.body)).toEqual(
        expect.arrayContaining([early.id, middle.id])
      );
      expect(ids(upTo.body)).not.toContain(late.id);
    });

    test('an expires_to that is not a timestamp is 400', async () => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/decisions?project_id=${projectId}&expires_to=tomorrow`
      );
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('GET /api/v1/decisions/recurrences', () => {
    const seedRejectedChain = async (
      dedupKey: string,
      reasons: string[]
    ): Promise<string[]> => {
      const chain: string[] = [];
      for (const reason of reasons) {
        const held = await seed({ dedupKey, agentId: 'agent_recur00000' });
        await rejectDecision({ token: userToken, id: held.id, reason });
        chain.push(held.id);
      }
      return chain;
    };

    const keysOf = (body: { data: Array<{ dedup_key: string }> }) => {
      return body.data.map((group) => {
        return group.dedup_key;
      });
    };

    test('groups recurring rejections with an ordered chain and reasons', async () => {
      const dedupKey = 'decision-recurrences:happy';
      const chain = await seedRejectedChain(dedupKey, [
        'too risky',
        'still no',
        'nope again',
      ]);

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/decisions/recurrences?project_id=${projectId}`
      );

      expect(res.status).toBe(200);
      const group = res.body.data.find((g: { dedup_key: string }) => {
        return g.dedup_key === dedupKey;
      });
      expect(group).toMatchObject({
        count: 3,
        tool_id: 'tool_seedtool00000',
        agent_id: 'agent_recur00000',
        reasons: ['too risky', 'still no', 'nope again'],
      });
      expect(
        group.chain.map((item: { id: string; approved: boolean }) => {
          return [item.id, item.approved];
        })
      ).toEqual(
        chain.map((id) => {
          return [id, false];
        })
      );
    });

    test('min_count leaves out a smaller group', async () => {
      const dedupKey = 'decision-recurrences:twice';
      await seedRejectedChain(dedupKey, ['a', 'b']);

      const stricter = await authenticatedTestClient(userToken).get(
        `/api/v1/decisions/recurrences?project_id=${projectId}&min_count=3`
      );

      expect(keysOf(stricter.body)).not.toContain(dedupKey);
    });

    test('approvals count only once a status is named', async () => {
      const dedupKey = 'decision-recurrences:approved';
      for (let i = 0; i < 2; i += 1) {
        const held = await seed({ dedupKey });
        await approveDecision({ token: userToken, id: held.id });
      }

      const rejections = await authenticatedTestClient(userToken).get(
        `/api/v1/decisions/recurrences?project_id=${projectId}`
      );
      const completed = await authenticatedTestClient(userToken).get(
        `/api/v1/decisions/recurrences?project_id=${projectId}&status=completed&limit=100`
      );

      expect(keysOf(rejections.body)).not.toContain(dedupKey);
      expect(keysOf(completed.body)).toContain(dedupKey);
    });

    test('`recurrences` is not read as a decision id', async () => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/decisions/recurrences?project_id=${projectId}&limit=1`
      );
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.data)).toBe(true);
    });

    test('an unknown status filter is 400', async () => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/decisions/recurrences?project_id=${projectId}&status=open`
      );
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('unauthenticated request returns 401', async () => {
      const res = await testClient.get('/api/v1/decisions/recurrences');
      expect(res.status).toBe(401);
    });

    test('user without permission returns 403', async () => {
      const res = await authenticatedTestClient(noPermToken).get(
        `/api/v1/decisions/recurrences?project_id=${projectId}`
      );
      expect(res.status).toBe(403);
    });

    test('an admin without project_id groups every project', async () => {
      await seed();
      await expectAdminListSpansProjects({
        adminToken,
        path: '/api/v1/decisions',
        projectId,
      });
      const dedupKey = 'decision-recurrences:admin';
      await seedRejectedChain(dedupKey, ['no', 'still no']);

      const res = await authenticatedTestClient(adminToken).get(
        '/api/v1/decisions/recurrences'
      );

      expect(res.status).toBe(200);
      expect(keysOf(res.body)).toContain(dedupKey);
    });
  });

  describe('the approvals module is gone', () => {
    test.each([
      ['get', '/api/v1/approvals'],
      ['get', '/api/v1/approvals/recurrences'],
      ['get', '/api/v1/approvals/apr_x'],
      ['post', '/api/v1/approvals/apr_x/approve'],
      ['post', '/api/v1/approvals/apr_x/reject'],
    ] as const)('%s %s answers 404', async (method, path) => {
      const res = await authenticatedTestClient(adminToken)[method](path);
      expect(res.status).toBe(404);
    });
  });
});
