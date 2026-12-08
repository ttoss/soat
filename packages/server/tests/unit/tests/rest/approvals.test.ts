import { db } from 'src/db';
import {
  emitApproval as emitApprovalLib,
  expireApprovalIfDue,
  listApprovals,
  type MappedApproval,
} from 'src/lib/approvals';
import { expireDueApprovals } from 'src/lib/approvalScheduler';

import { expectAdminListSpansProjects } from '../../fixtures/adminUnscopedList';
import {
  createScopedPrincipal,
  setupProjectWithUsers,
} from '../../fixtures/bootstrap';
import { authenticatedTestClient, testClient } from '../../testClient';

// No public create endpoint — items are platform-created, so tests seed via
// `emitApproval` (the sanctioned "no entry point" path) and then exercise the
// lifecycle through REST as a client would.

describe('Approvals', () => {
  let adminToken: string;
  let userToken: string;
  let noPermToken: string;
  let projectId: string;
  let projectInternalId: number;

  const seedApproval = async (
    overrides: Partial<Parameters<typeof emitApprovalLib>[0]> = {}
  ): Promise<MappedApproval> => {
    return emitApprovalLib({
      projectId: projectInternalId,
      proposedAction: {
        toolId: 'tool_seedtool00000',
        arguments: { amount: 500 },
      },
      reasoning: 'Refund exceeds auto-approve threshold',
      evidence: { orderId: 'ord_123' },
      predictedImpact: 'Issues a $500 refund',
      expiresInSeconds: 3600,
      resolverKinds: null,
      ...overrides,
    });
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'approvals',
      policyActions: [
        'approvals:ListApprovals',
        'approvals:GetApproval',
        'approvals:ResolveApproval',
        'approvals:ListApprovalRecurrences',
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

  describe('GET /api/v1/approvals', () => {
    test('lists approval items with the full shape', async () => {
      const seeded = await seedApproval();

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/approvals?project_id=${projectId}`
      );

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.data)).toBe(true);
      const found = res.body.data.find((a: { id: string }) => {
        return a.id === seeded.id;
      });
      expect(found).toBeDefined();
      expect(found.id).toMatch(/^apr_/);
      expect(found.status).toBe('pending');
      expect(found.origin).toBe('node');
      expect(found.project_id).toBe(projectId);
      expect(found.proposed_action.tool_id).toBe('tool_seedtool00000');
      expect(found.proposed_action.arguments).toEqual({ amount: 500 });
      expect(found.reasoning).toBe('Refund exceeds auto-approve threshold');
      expect(found.expires_at).toBeDefined();
      // No run backs this approval, so the field is present but null.
      expect(found.orchestration_run_id).toBeNull();
      expect(found.resolved_by_principal_type).toBeNull();
      expect(found.resolved_by_principal_id).toBeNull();
    });

    test('exposes tool-call provenance and filters by origin', async () => {
      const toolCall = await seedApproval({
        origin: 'tool_call',
        proposedAction: {
          toolId: 'tool_refund000000',
          action: 'refund',
          arguments: { amount: 500 },
        },
        generationId: 'gen_toolcall00000',
        sessionId: 'sess_toolcall0000',
        dedupKey: 'dedup-abc',
        agentId: 'agent_toolcall000',
      });

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/approvals?project_id=${projectId}&origin=tool_call`
      );

      expect(res.status).toBe(200);
      const found = res.body.data.find((a: { id: string }) => {
        return a.id === toolCall.id;
      });
      expect(found).toBeDefined();
      expect(found.origin).toBe('tool_call');
      expect(found.proposed_action.action).toBe('refund');
      expect(found.generation_id).toBe('gen_toolcall00000');
      expect(found.session_id).toBe('sess_toolcall0000');
      expect(found.dedup_key).toBe('dedup-abc');
      // A node-origin item must be excluded by the origin filter.
      const nodeItem = await seedApproval();
      const excludes = res.body.data.some((a: { id: string }) => {
        return a.id === nodeItem.id;
      });
      expect(excludes).toBe(false);
    });

    test('a concurrent dedup-race create surfaces the unique violation', async () => {
      // The dedup fast path always catches an existing pending item, so the
      // create-time unique-violation backstop is reachable only by forcing the
      // write to reject. With no pending winner, the error re-propagates.
      const uniqueError = Object.assign(new Error('duplicate key'), {
        name: 'SequelizeUniqueConstraintError',
      });
      const spy = jest
        .spyOn(db.ApprovalItem, 'create')
        .mockRejectedValueOnce(uniqueError);
      try {
        await expect(
          seedApproval({ origin: 'tool_call', dedupKey: 'race-no-winner' })
        ).rejects.toThrow('duplicate key');
      } finally {
        spy.mockRestore();
      }
    });

    test('a duplicate emit while pending returns the existing item', async () => {
      const dedupKey = 'approvals:return-existing:pending';
      const first = await seedApproval({ origin: 'tool_call', dedupKey });
      const second = await seedApproval({ origin: 'tool_call', dedupKey });

      // §3 Phase 2: a re-proposal while a matching item is still pending files
      // nothing new and returns the existing item.
      expect(second.id).toBe(first.id);
      expect(first.previous_item_id).toBeNull();
    });

    test('a re-proposal after a rejection threads previous_item_id', async () => {
      const dedupKey = 'approvals:thread-rejected';
      const first = await seedApproval({ origin: 'tool_call', dedupKey });
      expect(first.previous_item_id).toBeNull();

      await authenticatedTestClient(userToken)
        .post(`/api/v1/approvals/${first.id}/reject`)
        .send({ reason: 'not warranted this time' });

      // §3 decision 2: the identical proposal is admitted (not suppressed) and
      // linked to the prior rejected item so approvers see the recurrence.
      const reproposed = await seedApproval({ origin: 'tool_call', dedupKey });
      expect(reproposed.id).not.toBe(first.id);
      expect(reproposed.previous_item_id).toBe(first.id);

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/approvals/${reproposed.id}`
      );
      expect(res.status).toBe(200);
      expect(res.body.previous_item_id).toBe(first.id);
      expect(res.body.status).toBe('pending');
    });

    test('filters by status', async () => {
      const pending = await seedApproval();
      const toReject = await seedApproval();
      await authenticatedTestClient(userToken)
        .post(`/api/v1/approvals/${toReject.id}/reject`)
        .send({ reason: 'not this one' });

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/approvals?project_id=${projectId}&status=pending`
      );

      expect(res.status).toBe(200);
      const ids = res.body.data.map((a: { id: string }) => {
        return a.id;
      });
      expect(ids).toContain(pending.id);
      expect(ids).not.toContain(toReject.id);
    });

    test('an unknown status filter returns 400 instead of 500', async () => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/approvals?project_id=${projectId}&status=open`
      );

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('a repeated status filter ORs its values', async () => {
      const pending = await seedApproval();
      const rejected = await seedApproval();
      const approved = await seedApproval();
      await authenticatedTestClient(userToken)
        .post(`/api/v1/approvals/${rejected.id}/reject`)
        .send({ reason: 'no' });
      await authenticatedTestClient(userToken)
        .post(`/api/v1/approvals/${approved.id}/approve`)
        .send({});

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/approvals?project_id=${projectId}&status=pending&status=rejected&limit=100`
      );

      expect(res.status).toBe(200);
      const ids = res.body.data.map((a: { id: string }) => {
        return a.id;
      });
      expect(ids).toEqual(expect.arrayContaining([pending.id, rejected.id]));
      expect(ids).not.toContain(approved.id);
    });

    test('expires_from and expires_to bound expires_at, both inclusive', async () => {
      const early = await seedApproval({ expiresInSeconds: 1000 });
      const middle = await seedApproval({ expiresInSeconds: 2000 });
      const late = await seedApproval({ expiresInSeconds: 3000 });
      const at = (approval: MappedApproval) => {
        return encodeURIComponent(new Date(approval.expires_at).toISOString());
      };

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/approvals?project_id=${projectId}&expires_from=${at(middle)}&expires_to=${at(middle)}&limit=100`
      );
      const upTo = await authenticatedTestClient(userToken).get(
        `/api/v1/approvals?project_id=${projectId}&expires_to=${at(middle)}&limit=100`
      );

      expect(res.status).toBe(200);
      expect(
        res.body.data.map((a: { id: string }) => {
          return a.id;
        })
      ).toEqual([middle.id]);
      const upToIds = upTo.body.data.map((a: { id: string }) => {
        return a.id;
      });
      expect(upToIds).toEqual(expect.arrayContaining([early.id, middle.id]));
      expect(upToIds).not.toContain(late.id);
    });

    test('an expires_to that is not a timestamp returns 400', async () => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/approvals?project_id=${projectId}&expires_to=tomorrow`
      );

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.message).toMatch(/ISO 8601/);
    });

    test('an unknown origin filter returns 400 instead of 500', async () => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/approvals?project_id=${projectId}&origin=carrier_pigeon`
      );

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('unauthenticated request returns 401', async () => {
      const res = await testClient.get('/api/v1/approvals');
      expect(res.status).toBe(401);
    });

    test('user without permission returns 403', async () => {
      const res = await authenticatedTestClient(noPermToken).get(
        `/api/v1/approvals?project_id=${projectId}`
      );
      expect(res.status).toBe(403);
    });

    test('an admin without project_id lists every project', async () => {
      await seedApproval();
      await expectAdminListSpansProjects({
        adminToken,
        path: '/api/v1/approvals',
        projectId,
      });
    });
  });

  describe('GET /api/v1/approvals/:approval_id', () => {
    test('returns a single item with evidence', async () => {
      const seeded = await seedApproval();
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/approvals/${seeded.id}`
      );

      expect(res.status).toBe(200);
      expect(res.body.id).toBe(seeded.id);
      // evidence is an opaque, author-authored bag — its inner keys are never
      // rewritten, so the response echoes exactly what was written.
      expect(res.body.evidence).toEqual({ orderId: 'ord_123' });
      expect(res.body.predicted_impact).toBe('Issues a $500 refund');
    });

    test('missing item returns 404', async () => {
      const res = await authenticatedTestClient(userToken).get(
        '/api/v1/approvals/apr_doesnotexist0'
      );
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('APPROVAL_NOT_FOUND');
    });

    test('unauthenticated request returns 401', async () => {
      const seeded = await seedApproval();
      const res = await testClient.get(`/api/v1/approvals/${seeded.id}`);
      expect(res.status).toBe(401);
    });

    test('user without permission returns 404', async () => {
      const seeded = await seedApproval();
      const res = await authenticatedTestClient(noPermToken).get(
        `/api/v1/approvals/${seeded.id}`
      );
      expect(res.status).toBe(404);
    });
  });

  describe('POST /api/v1/approvals/:approval_id/approve', () => {
    test('approves a pending item and records the resolver', async () => {
      const seeded = await seedApproval();
      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/approvals/${seeded.id}/approve`)
        .send({});

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('approved');
      expect(res.body.resolved_by_principal_type).toBe('user');
      expect(res.body.resolved_by_principal_id).toMatch(/^user_/);
      expect(res.body.edited_arguments).toBeNull();
    });

    test('an API key resolving names the key, not its owner', async () => {
      const key = await authenticatedTestClient(userToken)
        .post('/api/v1/api-keys')
        .send({ name: 'approval-resolver-key' });
      expect(key.status).toBe(201);
      const seeded = await seedApproval();

      const res = await authenticatedTestClient(key.body.key)
        .post(`/api/v1/approvals/${seeded.id}/approve`)
        .send({});

      expect(res.status).toBe(200);
      expect(res.body.resolved_by_principal_type).toBe('api_key');
      expect(res.body.resolved_by_principal_id).toBe(key.body.id);
    });

    test('edit-then-approve stores the edited arguments', async () => {
      const seeded = await seedApproval();
      // `adminToken` rather than `userToken`: editing is authoring a call, so
      // it needs what calling the tool needs — see the describe block below.
      const res = await authenticatedTestClient(adminToken)
        .post(`/api/v1/approvals/${seeded.id}/approve`)
        .send({ arguments: { amount: 450 } });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('approved');
      expect(res.body.edited_arguments).toEqual({ amount: 450 });
      // The original proposal is preserved.
      expect(res.body.proposed_action.arguments).toEqual({ amount: 500 });
    });

    test('rejects non-object edited arguments with 400', async () => {
      const seeded = await seedApproval();
      const res = await authenticatedTestClient(adminToken)
        .post(`/api/v1/approvals/${seeded.id}/approve`)
        .send({ arguments: [1, 2, 3] });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('an item with no proposed action refuses edited arguments and stays pending', async () => {
      const seeded = await seedApproval({
        origin: 'task_transition',
        proposedAction: null,
      });
      const res = await authenticatedTestClient(adminToken)
        .post(`/api/v1/approvals/${seeded.id}/approve`)
        .send({ arguments: { amount: 450 } });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('APPROVAL_INVALID_EDIT');

      const after = await authenticatedTestClient(adminToken).get(
        `/api/v1/approvals/${seeded.id}`
      );
      expect(after.body.status).toBe('pending');
      expect(after.body.edited_arguments).toBeNull();
    });

    test('an item with no proposed action approves without arguments', async () => {
      const seeded = await seedApproval({
        origin: 'task_transition',
        proposedAction: null,
      });
      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/approvals/${seeded.id}/approve`)
        .send({ arguments: null });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('approved');
      expect(res.body.edited_arguments).toBeNull();
    });

    test('approving an already-resolved item returns 409', async () => {
      const seeded = await seedApproval();
      await authenticatedTestClient(userToken)
        .post(`/api/v1/approvals/${seeded.id}/approve`)
        .send({});
      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/approvals/${seeded.id}/approve`)
        .send({});

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('APPROVAL_ALREADY_RESOLVED');
    });

    test('concurrent decisions resolve the item once', async () => {
      const seeded = await seedApproval();
      const decide = (verb: 'approve' | 'reject') => {
        return authenticatedTestClient(userToken)
          .post(`/api/v1/approvals/${seeded.id}/${verb}`)
          .send(verb === 'reject' ? { reason: 'no' } : {});
      };

      const responses = await Promise.all([
        decide('approve'),
        decide('reject'),
        decide('approve'),
        decide('reject'),
      ]);

      const won = responses.filter((res) => {
        return res.status === 200;
      });
      expect(won).toHaveLength(1);
      for (const res of responses) {
        if (res.status === 200) continue;
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('APPROVAL_ALREADY_RESOLVED');
      }
      const stored = await db.ApprovalItem.findOne({
        where: { publicId: seeded.id },
      });
      expect(stored!.status).toBe(won[0].body.status);
    });

    test('approving an expired item returns 409', async () => {
      const seeded = await seedApproval({ expiresInSeconds: -10 });
      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/approvals/${seeded.id}/approve`)
        .send({});

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('APPROVAL_EXPIRED');
    });

    test('unauthenticated request returns 401', async () => {
      const seeded = await seedApproval();
      const res = await testClient
        .post(`/api/v1/approvals/${seeded.id}/approve`)
        .send({});
      expect(res.status).toBe(401);
    });

    test('user without permission returns 404', async () => {
      const seeded = await seedApproval();
      const res = await authenticatedTestClient(noPermToken)
        .post(`/api/v1/approvals/${seeded.id}/approve`)
        .send({});
      expect(res.status).toBe(404);
    });
  });

  /**
   * Approving as proposed and editing the arguments are different acts. The
   * first adjudicates a call somebody else's agent composed; the second
   * composes a new one — and the approved action executes under the
   * *proposing* generation's principal, not the approver's. So an approver who
   * may only resolve can turn an admin's agent into a machine for running
   * whatever they write.
   */
  describe('editing arguments needs the authority to make the call', () => {
    let callerToken: string;
    let httpToolId: string;
    let builtinToolId: string;

    beforeAll(async () => {
      callerToken = await createScopedPrincipal({
        adminToken,
        projectId,
        username: 'approvalscaller',
        // Enough to author a tool call, and deliberately not `agents:DeleteAgent`.
        actions: ['approvals:ResolveApproval', 'tools:CallTool'],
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

    test('an approver who may only resolve cannot edit', async () => {
      const seeded = await seedApproval({
        proposedAction: { toolId: httpToolId, arguments: { amount: 500 } },
      });

      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/approvals/${seeded.id}/approve`)
        .send({ arguments: { amount: 900 } });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    // The unedited decision is the one the gate exists for, and it stays open
    // to an approver who holds nothing but the right to make it.
    test('the same approver can still approve as proposed', async () => {
      const seeded = await seedApproval({
        proposedAction: { toolId: httpToolId, arguments: { amount: 500 } },
      });

      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/approvals/${seeded.id}/approve`)
        .send({});

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('approved');
    });

    test('an approver who may call the tool can edit', async () => {
      const seeded = await seedApproval({
        proposedAction: { toolId: httpToolId, arguments: { amount: 500 } },
      });

      const res = await authenticatedTestClient(callerToken)
        .post(`/api/v1/approvals/${seeded.id}/approve`)
        .send({ arguments: { amount: 450 } });

      expect(res.status).toBe(200);
      expect(res.body.edited_arguments).toEqual({ amount: 450 });
    });

    // A builtin action is dispatched in-process, where the route re-checks the
    // action against whoever's credential is on the request — the proposer's.
    // So on this path nothing else asks whether the approver could have done
    // it, and `tools:CallTool` alone would let them direct a deletion they
    // cannot perform.
    test('editing a builtin proposal needs the action itself', async () => {
      const seeded = await seedApproval({
        proposedAction: {
          toolId: builtinToolId,
          action: 'delete-agent',
          arguments: { agent_id: 'agent_theirs00000000' },
        },
      });

      const res = await authenticatedTestClient(callerToken)
        .post(`/api/v1/approvals/${seeded.id}/approve`)
        .send({ arguments: { agent_id: 'agent_mine000000000' } });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    test('an approver holding the action may edit a builtin proposal', async () => {
      const seeded = await seedApproval({
        proposedAction: {
          toolId: builtinToolId,
          action: 'delete-agent',
          arguments: { agent_id: 'agent_theirs00000000' },
        },
      });

      const res = await authenticatedTestClient(adminToken)
        .post(`/api/v1/approvals/${seeded.id}/approve`)
        .send({ arguments: { agent_id: 'agent_mine000000000' } });

      expect(res.status).toBe(200);
    });
  });

  /**
   * The proposed arguments were composed by a model against the tool's schema.
   * An edit replaces them wholesale, and nothing downstream checks the result —
   * `callTool` reads `parameters` only to coerce presets.
   */
  describe('edited arguments are checked against the tool schema', () => {
    let schemaToolId: string;

    beforeAll(async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'bounded-refund-tool',
          type: 'http',
          execute: { url: 'https://example.com/refund', method: 'POST' },
          parameters: {
            type: 'object',
            properties: { amount: { type: 'number', maximum: 1000 } },
            required: ['amount'],
          },
        });
      schemaToolId = res.body.id;
    });

    const editWith = async (args: object) => {
      const seeded = await seedApproval({
        proposedAction: { toolId: schemaToolId, arguments: { amount: 500 } },
      });
      return authenticatedTestClient(adminToken)
        .post(`/api/v1/approvals/${seeded.id}/approve`)
        .send({ arguments: args });
    };

    test('a value the schema bounds is refused', async () => {
      const res = await editWith({ amount: 999999 });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('APPROVAL_INVALID_EDIT');
      expect(res.body.error.message).toMatch(/amount/);
    });

    test('a missing required field is refused', async () => {
      const res = await editWith({ note: 'no amount at all' });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('APPROVAL_INVALID_EDIT');
    });

    test('a wrongly typed field is refused', async () => {
      const res = await editWith({ amount: 'five hundred' });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('APPROVAL_INVALID_EDIT');
    });

    test('arguments the schema accepts go through', async () => {
      const res = await editWith({ amount: 450 });

      expect(res.status).toBe(200);
      expect(res.body.edited_arguments).toEqual({ amount: 450 });
    });
  });

  describe('POST /api/v1/approvals/:approval_id/reject', () => {
    test('rejects a pending item with a reason', async () => {
      const seeded = await seedApproval();
      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/approvals/${seeded.id}/reject`)
        .send({ reason: 'Exceeds monthly budget' });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('rejected');
      expect(res.body.resolution_reason).toBe('Exceeds monthly budget');
      expect(res.body.resolved_by_principal_type).toBe('user');
      expect(res.body.resolved_by_principal_id).toMatch(/^user_/);
    });

    test('missing reason returns 400', async () => {
      const seeded = await seedApproval();
      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/approvals/${seeded.id}/reject`)
        .send({});
      expect(res.status).toBe(400);
    });

    test('rejecting an already-resolved item returns 409', async () => {
      const seeded = await seedApproval();
      await authenticatedTestClient(userToken)
        .post(`/api/v1/approvals/${seeded.id}/reject`)
        .send({ reason: 'first' });
      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/approvals/${seeded.id}/reject`)
        .send({ reason: 'second' });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('APPROVAL_ALREADY_RESOLVED');
    });

    test('user without permission returns 404', async () => {
      const seeded = await seedApproval();
      const res = await authenticatedTestClient(noPermToken)
        .post(`/api/v1/approvals/${seeded.id}/reject`)
        .send({ reason: 'nope' });
      expect(res.status).toBe(404);
    });
  });

  describe('expiry enforcement', () => {
    test('the sweeper flips due pending items to expired', async () => {
      const seeded = await seedApproval({ expiresInSeconds: -10 });

      const claimed = await expireDueApprovals();
      expect(claimed).toBeGreaterThanOrEqual(1);

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/approvals/${seeded.id}`
      );
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('expired');
    });

    test('expireApprovalIfDue is a no-op for an item not yet due', async () => {
      const seeded = await seedApproval({ expiresInSeconds: 3600 });
      const result = await expireApprovalIfDue({ id: seeded.id });
      expect(result).toBeNull();

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/approvals/${seeded.id}`
      );
      expect(res.body.status).toBe('pending');
    });

    test('a tool_call-origin item is filtered by origin', async () => {
      const seeded = await seedApproval({
        origin: 'tool_call',
        dedupKey: 'approvals:dedup:1',
      });

      const items = await listApprovals({
        projectIds: [projectInternalId],
        origin: 'tool_call',
      });
      const found = items.data.find((a) => {
        return a.id === seeded.id;
      });
      expect(found).toBeDefined();
      expect(found!.origin).toBe('tool_call');
      expect(found!.dedup_key).toBe('approvals:dedup:1');
    });
  });

  describe('GET /api/v1/approvals/recurrences', () => {
    // Emits then rejects an item once per reason, reusing the same dedup key so
    // each re-proposal threads onto the prior rejected one (decision 2). Returns
    // the created item ids oldest → newest — the expected chain order.
    const seedRejectedChain = async (
      dedupKey: string,
      reasons: string[]
    ): Promise<string[]> => {
      const ids: string[] = [];
      for (const reason of reasons) {
        const item = await seedApproval({
          origin: 'tool_call',
          dedupKey,
          agentId: 'agent_recur00000',
        });
        await authenticatedTestClient(userToken)
          .post(`/api/v1/approvals/${item.id}/reject`)
          .send({ reason });
        ids.push(item.id);
      }
      return ids;
    };

    test('groups recurring rejections with an ordered chain and reasons', async () => {
      const dedupKey = 'recurrences:happy';
      const ids = await seedRejectedChain(dedupKey, [
        'too risky',
        'still no',
        'nope again',
      ]);

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/approvals/recurrences?project_id=${projectId}`
      );

      expect(res.status).toBe(200);
      const group = res.body.data.find((g: { dedup_key: string }) => {
        return g.dedup_key === dedupKey;
      });
      expect(group).toBeDefined();
      expect(group.count).toBe(3);
      expect(group.tool_id).toBe('tool_seedtool00000');
      expect(group.agent_id).toBe('agent_recur00000');
      // Chain is oldest → newest, matching the previous_item_id thread order.
      expect(
        group.chain.map((c: { id: string }) => {
          return c.id;
        })
      ).toEqual(ids);
      expect(
        group.chain.every((c: { status: string }) => {
          return c.status === 'rejected';
        })
      ).toBe(true);
      expect(group.reasons).toEqual(['too risky', 'still no', 'nope again']);
    });

    test('excludes groups below the default min_count of 2', async () => {
      const dedupKey = 'recurrences:single';
      await seedRejectedChain(dedupKey, ['one-off rejection']);

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/approvals/recurrences?project_id=${projectId}`
      );
      expect(res.status).toBe(200);
      expect(
        res.body.data.some((g: { dedup_key: string }) => {
          return g.dedup_key === dedupKey;
        })
      ).toBe(false);
    });

    test('min_count filters out groups below the threshold', async () => {
      const dedupKey = 'recurrences:twice';
      await seedRejectedChain(dedupKey, ['a', 'b']);

      const stricter = await authenticatedTestClient(userToken).get(
        `/api/v1/approvals/recurrences?project_id=${projectId}&min_count=3`
      );
      expect(
        stricter.body.data.some((g: { dedup_key: string }) => {
          return g.dedup_key === dedupKey;
        })
      ).toBe(false);

      const looser = await authenticatedTestClient(userToken).get(
        `/api/v1/approvals/recurrences?project_id=${projectId}&min_count=2`
      );
      expect(
        looser.body.data.some((g: { dedup_key: string }) => {
          return g.dedup_key === dedupKey;
        })
      ).toBe(true);
    });

    test('status filter selects the lifecycle state groups are built from', async () => {
      const dedupKey = 'recurrences:approved';
      // Two approved items sharing a dedup key: each is created pending, then
      // approved, so the partial-unique-pending index is never violated.
      for (let i = 0; i < 2; i += 1) {
        const item = await seedApproval({ origin: 'tool_call', dedupKey });
        await authenticatedTestClient(userToken)
          .post(`/api/v1/approvals/${item.id}/approve`)
          .send({});
      }

      // The default (rejected) view must not surface approved recurrences.
      const rejectedView = await authenticatedTestClient(userToken).get(
        `/api/v1/approvals/recurrences?project_id=${projectId}`
      );
      expect(
        rejectedView.body.data.some((g: { dedup_key: string }) => {
          return g.dedup_key === dedupKey;
        })
      ).toBe(false);

      const approvedView = await authenticatedTestClient(userToken).get(
        `/api/v1/approvals/recurrences?project_id=${projectId}&status=approved`
      );
      const group = approvedView.body.data.find((g: { dedup_key: string }) => {
        return g.dedup_key === dedupKey;
      });
      expect(group).toBeDefined();
      expect(group.count).toBe(2);
    });

    test('a repeated status filter builds groups from every named state', async () => {
      const rejectedKey = 'recurrences:either:rejected';
      const approvedKey = 'recurrences:either:approved';
      await seedRejectedChain(rejectedKey, ['no', 'still no']);
      for (let i = 0; i < 2; i += 1) {
        const item = await seedApproval({
          origin: 'tool_call',
          dedupKey: approvedKey,
        });
        await authenticatedTestClient(userToken)
          .post(`/api/v1/approvals/${item.id}/approve`)
          .send({});
      }

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/approvals/recurrences?project_id=${projectId}&status=rejected&status=approved&limit=100`
      );

      expect(res.status).toBe(200);
      const keys = res.body.data.map((g: { dedup_key: string }) => {
        return g.dedup_key;
      });
      expect(keys).toEqual(expect.arrayContaining([rejectedKey, approvedKey]));
    });

    test('pages groups with a cursor', async () => {
      await seedRejectedChain('recurrences:page:a', ['a1', 'a2']);
      await seedRejectedChain('recurrences:page:b', ['b1', 'b2', 'b3']);

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/approvals/recurrences?project_id=${projectId}&limit=1`
      );
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBe(1);
      expect(typeof res.body.next_cursor).toBe('string');

      const next = await authenticatedTestClient(userToken)
        .get('/api/v1/approvals/recurrences')
        .query({
          project_id: projectId,
          limit: 1,
          cursor: res.body.next_cursor,
        });
      expect(next.status).toBe(200);
      expect(next.body.data.length).toBe(1);
      expect(next.body.data[0].dedup_key).not.toBe(res.body.data[0].dedup_key);
    });

    test('an unknown status filter returns 400 instead of 500', async () => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/approvals/recurrences?project_id=${projectId}&status=open`
      );
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('unauthenticated request returns 401', async () => {
      const res = await testClient.get('/api/v1/approvals/recurrences');
      expect(res.status).toBe(401);
    });

    test('user without permission returns 403', async () => {
      const res = await authenticatedTestClient(noPermToken).get(
        `/api/v1/approvals/recurrences?project_id=${projectId}`
      );
      expect(res.status).toBe(403);
    });

    test('an admin without project_id groups every project', async () => {
      const dedupKey = 'recurrences:admin-unscoped';
      await seedRejectedChain(dedupKey, ['no', 'still no']);

      const res = await authenticatedTestClient(adminToken).get(
        '/api/v1/approvals/recurrences'
      );

      expect(res.status).toBe(200);
      expect(
        res.body.data.map((g: { dedup_key: string }) => {
          return g.dedup_key;
        })
      ).toContain(dedupKey);
    });
  });

  // A project-scoped principal's policy is SRN-scoped rather than the wildcard
  // the other tests use, so the handlers must check a concrete item SRN — with
  // the implicit `*` default the Allow never matches and every resolution 403s
  // while list succeeds.
  describe('SRN-scoped principal can resolve, not just list', () => {
    let scopedToken: string;

    beforeAll(async () => {
      scopedToken = await createScopedPrincipal({
        adminToken,
        projectId,
        username: 'approvalsscoped',
        actions: [
          'approvals:ListApprovals',
          'approvals:GetApproval',
          'approvals:ResolveApproval',
          'approvals:ListApprovalRecurrences',
        ],
      });
    });

    test('lists approvals scoped to the project', async () => {
      const seeded = await seedApproval();
      const res = await authenticatedTestClient(scopedToken).get(
        `/api/v1/approvals?project_id=${projectId}`
      );
      expect(res.status).toBe(200);
      expect(
        res.body.data.some((a: { id: string }) => {
          return a.id === seeded.id;
        })
      ).toBe(true);
    });

    test('gets a single approval item', async () => {
      const seeded = await seedApproval();
      const res = await authenticatedTestClient(scopedToken).get(
        `/api/v1/approvals/${seeded.id}`
      );
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(seeded.id);
    });

    test('lists recurrence groups scoped to the project', async () => {
      const res = await authenticatedTestClient(scopedToken).get(
        `/api/v1/approvals/recurrences?project_id=${projectId}`
      );
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.data)).toBe(true);
    });

    test('approves a pending item', async () => {
      const seeded = await seedApproval();
      const res = await authenticatedTestClient(scopedToken)
        .post(`/api/v1/approvals/${seeded.id}/approve`)
        .send({});
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('approved');
    });

    test('rejects a pending item', async () => {
      const seeded = await seedApproval();
      const res = await authenticatedTestClient(scopedToken)
        .post(`/api/v1/approvals/${seeded.id}/reject`)
        .send({ reason: 'scoped rejection' });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('rejected');
    });
  });
});
