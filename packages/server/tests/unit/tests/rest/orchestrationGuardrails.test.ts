import { DomainError } from 'src/errors';
import * as toolsModule from 'src/lib/tools';

import { approvalAnswer } from '../../fixtures/approvalDecisions';
import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { nodeExecutionsOf } from '../../fixtures/nodeExecutions';
import { authenticatedTestClient } from '../../testClient';

// A tool node is classified by the guardrail interceptor before `callTool`,
// as agent tool dispatch is. Driven through the run entry point.

describe('Orchestration tool-node guardrails', () => {
  let userToken: string;
  let projectId: string;

  const createGuardrail = async (args: {
    name: string;
    document: Record<string, unknown>;
  }): Promise<string> => {
    const res = await authenticatedTestClient(userToken)
      .post('/api/v1/guardrails')
      .send({
        project_id: projectId,
        name: args.name,
        document: args.document,
      });
    expect(res.status).toBe(201);
    return res.body.id;
  };

  const createTool = async (args: {
    name: string;
    guardrailIds?: string[];
  }): Promise<string> => {
    const res = await authenticatedTestClient(userToken)
      .post('/api/v1/tools')
      .send({
        project_id: projectId,
        name: args.name,
        type: 'http',
        execute: { url: 'https://example.com/act', method: 'POST' },
        ...(args.guardrailIds ? { guardrail_ids: args.guardrailIds } : {}),
      });
    expect(res.status).toBe(201);
    return res.body.id;
  };

  const startRun = async (orchestrationId: string) => {
    return authenticatedTestClient(userToken)
      .post('/api/v1/orchestration-runs')
      .send({ wait: true, orchestration_id: orchestrationId, input: {} });
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'orchguard',
      policyActions: [
        'agents:CreateAgentGeneration',
        'tools:CallTool',
        'guardrails:CreateGuardrail',
        'guardrails:GetGuardrail',
        'tools:CreateTool',
        'tools:GetTool',
        'orchestrations:CreateOrchestration',
        'orchestrations:GetOrchestration',
        'orchestrations:StartRun',
        'orchestrations:GetRun',
        'orchestrations:ListRuns',
        'deciders:ListDecisions',
        'deciders:GetDecision',
        'deciders:AnswerDecision',
      ],
    });
    userToken = setup.userToken;
    projectId = setup.projectId;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('a class-D guardrail blocks the tool call before it dispatches', async () => {
    const guardrailId = await createGuardrail({
      name: 'Block All',
      document: { class: 'D' },
    });
    const toolId = await createTool({
      name: 'Blocked Tool',
      guardrailIds: [guardrailId],
    });

    const createRes = await authenticatedTestClient(userToken)
      .post('/api/v1/orchestrations')
      .send({
        name: 'Blocked Tool Pipeline',
        project_id: projectId,
        nodes: [
          { id: 'act', type: 'tool', tool_id: toolId, input_mapping: {} },
          {
            id: 'fallback',
            type: 'transform',
            expression: 'handled',
            state_mapping: { 'state.branch': { var: 'output.result' } },
          },
        ],
        // The blocked outcome is routable: an edge conditioned on `blocked`
        // follows when the guardrail blocks the call.
        edges: [{ from: 'act', to: 'fallback', condition: 'blocked' }],
      });
    expect(createRes.status).toBe(201);

    const callToolSpy = jest
      .spyOn(toolsModule, 'callTool')
      .mockResolvedValue({ ok: true });

    const runRes = await startRun(createRes.body.id);

    expect(runRes.status).toBe(201);
    // The guardrail short-circuits dispatch: the tool is never called.
    expect(callToolSpy).not.toHaveBeenCalled();
    expect(runRes.body.status).toBe('completed');

    const executions = await nodeExecutionsOf({
      token: userToken,
      runId: runRes.body.id,
    });
    const byId = new Map<string, { status: string }>(
      executions.map((n) => {
        return [n.node_id, n];
      })
    );
    // The blocked branch routed to the fallback node, which ran.
    expect(byId.get('fallback')?.status).toBe('completed');
  });

  test('an unlabeled successor does not auto-follow a blocked tool node', async () => {
    const guardrailId = await createGuardrail({
      name: 'Block All 2',
      document: { class: 'D' },
    });
    const toolId = await createTool({
      name: 'Blocked Tool 2',
      guardrailIds: [guardrailId],
    });

    const createRes = await authenticatedTestClient(userToken)
      .post('/api/v1/orchestrations')
      .send({
        name: 'Blocked No Branch Pipeline',
        project_id: projectId,
        nodes: [
          { id: 'act', type: 'tool', tool_id: toolId, input_mapping: {} },
          { id: 'after', type: 'transform', expression: 'ran' },
        ],
        // No `condition` on the edge — the happy path must NOT run after a block.
        edges: [{ from: 'act', to: 'after' }],
      });
    expect(createRes.status).toBe(201);

    const callToolSpy = jest
      .spyOn(toolsModule, 'callTool')
      .mockResolvedValue({ ok: true });

    const runRes = await startRun(createRes.body.id);
    expect(runRes.status).toBe(201);
    expect(callToolSpy).not.toHaveBeenCalled();

    const executions = await nodeExecutionsOf({
      token: userToken,
      runId: runRes.body.id,
    });
    const after = executions.find((n) => {
      return n.node_id === 'after';
    });
    // The happy-path successor is skipped, never executed, after a block.
    expect(after?.status).toBe('skipped');
  });

  test('a tool node with no guardrails executes normally', async () => {
    const toolId = await createTool({ name: 'Open Tool' });

    const createRes = await authenticatedTestClient(userToken)
      .post('/api/v1/orchestrations')
      .send({
        name: 'Open Tool Pipeline',
        project_id: projectId,
        nodes: [
          {
            id: 'act',
            type: 'tool',
            tool_id: toolId,
            input_mapping: {},
            state_mapping: { 'state.done': { var: 'output.ok' } },
          },
        ],
        edges: [],
      });
    expect(createRes.status).toBe(201);

    const callToolSpy = jest
      .spyOn(toolsModule, 'callTool')
      .mockResolvedValue({ ok: 'yes' });

    const runRes = await startRun(createRes.body.id);
    expect(runRes.status).toBe(201);
    expect(runRes.body.status).toBe('completed');
    expect(callToolSpy).toHaveBeenCalledTimes(1);
  });

  test('a class-A guardrail lets the tool execute', async () => {
    const guardrailId = await createGuardrail({
      name: 'Allow All',
      document: { class: 'A' },
    });
    const toolId = await createTool({
      name: 'Allowed Tool',
      guardrailIds: [guardrailId],
    });

    const createRes = await authenticatedTestClient(userToken)
      .post('/api/v1/orchestrations')
      .send({
        name: 'Allowed Tool Pipeline',
        project_id: projectId,
        nodes: [
          { id: 'act', type: 'tool', tool_id: toolId, input_mapping: {} },
        ],
        edges: [],
      });
    expect(createRes.status).toBe(201);

    const callToolSpy = jest
      .spyOn(toolsModule, 'callTool')
      .mockResolvedValue({ ok: true });

    const runRes = await startRun(createRes.body.id);
    expect(runRes.status).toBe(201);
    expect(runRes.body.status).toBe('completed');
    expect(callToolSpy).toHaveBeenCalledTimes(1);
  });

  // ── Class C: route to approval, park the run, execute on approval ──────────
  describe('class-C approval routing', () => {
    const buildApprovalPipeline = async (): Promise<string> => {
      const guardrailId = await createGuardrail({
        name: 'Needs Approval',
        document: { class: 'C' },
      });
      const toolId = await createTool({
        name: 'Approvable Tool',
        guardrailIds: [guardrailId],
      });
      const createRes = await authenticatedTestClient(userToken)
        .post('/api/v1/orchestrations')
        .send({
          name: 'Approval Tool Pipeline',
          project_id: projectId,
          nodes: [
            {
              id: 'act',
              type: 'tool',
              tool_id: toolId,
              input_mapping: { amount: { var: 'input.amount' } },
              state_mapping: { 'state.acted': { var: 'output.ok' } },
            },
            {
              id: 'done',
              type: 'transform',
              expression: 'continued',
              state_mapping: { 'state.after': { var: 'output.result' } },
            },
          ],
          edges: [{ from: 'act', to: 'done' }],
        });
      expect(createRes.status).toBe(201);
      return createRes.body.id;
    };

    const startApprovalRun = async (orchestrationId: string) => {
      return authenticatedTestClient(userToken)
        .post('/api/v1/orchestration-runs')
        .send({
          wait: true,
          orchestration_id: orchestrationId,
          input: { amount: 500 },
        });
    };

    test('a class-C guardrail parks the run and files an approval item', async () => {
      const orchestrationId = await buildApprovalPipeline();
      const callToolSpy = jest
        .spyOn(toolsModule, 'callTool')
        .mockResolvedValue({ ok: 'yes' });

      const runRes = await startApprovalRun(orchestrationId);

      expect(runRes.status).toBe(201);
      expect(runRes.body.status).toBe('awaiting_input');
      expect(runRes.body.required_action.type).toBe('approval');
      expect(runRes.body.required_action.node_id).toBe('act');
      expect(runRes.body.required_action.decision_id).toMatch(/^dec_/);
      // The tool has not run — it is held pending approval.
      expect(callToolSpy).not.toHaveBeenCalled();

      // The frozen proposal carries the resolved tool arguments.
      const item = await authenticatedTestClient(userToken).get(
        `/api/v1/decisions/${runRes.body.required_action.decision_id}`
      );
      expect(item.body.proposed_action.arguments).toEqual({ amount: 500 });
    });

    test('approving executes the tool with the frozen args and continues', async () => {
      const orchestrationId = await buildApprovalPipeline();
      const callToolSpy = jest
        .spyOn(toolsModule, 'callTool')
        .mockResolvedValue({ ok: 'yes' });

      const runRes = await startApprovalRun(orchestrationId);
      const approvalId = runRes.body.required_action.decision_id;

      const approveRes = await authenticatedTestClient(userToken)
        .post(`/api/v1/decisions/${approvalId}/answer`)
        .send(approvalAnswer({ approved: true }));
      expect(approveRes.status).toBe(200);

      // On approval the tool executes exactly once, with the frozen args, and
      // the run continues down the (unlabeled) success edge.
      expect(callToolSpy).toHaveBeenCalledTimes(1);
      expect(callToolSpy.mock.calls[0]?.[0]).toMatchObject({
        input: { amount: 500 },
      });

      const getRes = await authenticatedTestClient(userToken).get(
        `/api/v1/orchestration-runs/${runRes.body.id}`
      );
      expect(getRes.body.status).toBe('completed');
      expect(getRes.body.state.after).toBe('continued');
    });

    test("a guardrail's expires_in sets the approval window (not the 24h default)", async () => {
      const EXPIRES_IN = 259200; // 72h — deliberately not the 24h default
      const guardrailId = await createGuardrail({
        name: 'Approval With Window',
        document: { class: 'C', expires_in: EXPIRES_IN },
      });
      const toolId = await createTool({
        name: 'Windowed Tool',
        guardrailIds: [guardrailId],
      });
      const createRes = await authenticatedTestClient(userToken)
        .post('/api/v1/orchestrations')
        .send({
          name: 'Windowed Approval Pipeline',
          project_id: projectId,
          nodes: [
            { id: 'act', type: 'tool', tool_id: toolId, input_mapping: {} },
          ],
          edges: [],
        });
      expect(createRes.status).toBe(201);

      jest.spyOn(toolsModule, 'callTool').mockResolvedValue({ ok: 'yes' });

      const runRes = await startApprovalRun(createRes.body.id);
      const approvalId = runRes.body.required_action.decision_id;

      const item = await authenticatedTestClient(userToken).get(
        `/api/v1/decisions/${approvalId}`
      );
      const windowSeconds =
        (new Date(item.body.expires_at).getTime() -
          new Date(item.body.created_at).getTime()) /
        1000;
      // The governing guardrail's expires_in wins over the 24h default.
      expect(Math.abs(windowSeconds - EXPIRES_IN)).toBeLessThan(120);
    });

    test.each([
      ['1h then 10m', [3600, 600]],
      ['10m then 1h', [600, 3600]],
    ])(
      'two guardrails routing to approval (%s) file an item expiring in the shortest window',
      async (_, windows) => {
        const guardrailIds = await Promise.all(
          windows.map((expiresIn, index) => {
            return createGuardrail({
              name: `Window ${index} ${expiresIn}`,
              document: { class: 'C', expires_in: expiresIn },
            });
          })
        );
        const toolId = await createTool({
          name: `Doubly Windowed Tool ${windows.join('-')}`,
          guardrailIds,
        });
        const createRes = await authenticatedTestClient(userToken)
          .post('/api/v1/orchestrations')
          .send({
            name: `Doubly Windowed Pipeline ${windows.join('-')}`,
            project_id: projectId,
            nodes: [
              { id: 'act', type: 'tool', tool_id: toolId, input_mapping: {} },
            ],
            edges: [],
          });
        expect(createRes.status).toBe(201);

        const runRes = await startApprovalRun(createRes.body.id);
        const item = await authenticatedTestClient(userToken).get(
          `/api/v1/decisions/${runRes.body.required_action.decision_id}`
        );

        const windowSeconds =
          (new Date(item.body.expires_at).getTime() -
            new Date(item.body.created_at).getTime()) /
          1000;
        expect(Math.abs(windowSeconds - 600)).toBeLessThan(120);
      }
    );

    // The re-dispatch runs inside the approvals resume callback, which swallows
    // handler errors, so the run's failure must be enacted by the re-dispatch.
    test('a failing tool re-dispatch on approval fails the run instead of hanging', async () => {
      const orchestrationId = await buildApprovalPipeline();
      // Force the approved re-dispatch to throw, exactly as a real HTTP 4xx/5xx
      // from the tool target does inside callTool.
      const callToolSpy = jest
        .spyOn(toolsModule, 'callTool')
        .mockRejectedValue(
          new DomainError('TOOL_HTTP_ERROR', 'Tool target returned HTTP 405')
        );

      const runRes = await startApprovalRun(orchestrationId);
      expect(runRes.body.status).toBe('awaiting_input');
      const approvalId = runRes.body.required_action.decision_id;

      const approveRes = await authenticatedTestClient(userToken)
        .post(`/api/v1/decisions/${approvalId}/answer`)
        .send(approvalAnswer({ approved: true }));
      // Approval itself succeeds; the failure is enacted on the resumed run.
      expect(approveRes.status).toBe(200);
      expect(callToolSpy).toHaveBeenCalledTimes(1);

      const getRes = await authenticatedTestClient(userToken).get(
        `/api/v1/orchestration-runs/${runRes.body.id}`
      );
      // The run is failed with the error recorded — not stuck awaiting_input.
      expect(getRes.body.status).toBe('failed');
      expect(getRes.body.error).toBeTruthy();
      expect(getRes.body.error.message).toMatch(/405/);
    });

    // The node-origin approval must record the governing guardrail's version,
    // matching the agent tool-call path and the exception path — never a null
    // `policyVersion` because the approval came from a tool node.
    test('the filed approval records the governing guardrail version', async () => {
      const guardrailId = await createGuardrail({
        name: 'Versioned Approval',
        document: { class: 'C' },
      });
      const toolId = await createTool({
        name: 'Versioned Tool',
        guardrailIds: [guardrailId],
      });
      const createRes = await authenticatedTestClient(userToken)
        .post('/api/v1/orchestrations')
        .send({
          name: 'Versioned Approval Pipeline',
          project_id: projectId,
          nodes: [
            { id: 'act', type: 'tool', tool_id: toolId, input_mapping: {} },
          ],
          edges: [],
        });
      expect(createRes.status).toBe(201);
      jest.spyOn(toolsModule, 'callTool').mockResolvedValue({ ok: 'yes' });

      const runRes = await startApprovalRun(createRes.body.id);
      expect(runRes.body.status).toBe('awaiting_input');
      const approvalId = runRes.body.required_action.decision_id;

      const item = await authenticatedTestClient(userToken).get(
        `/api/v1/decisions/${approvalId}`
      );
      expect(item.body.policy_version).toBe(`${guardrailId}@1`);
    });

    test('rejecting does not execute the tool', async () => {
      const orchestrationId = await buildApprovalPipeline();
      const callToolSpy = jest
        .spyOn(toolsModule, 'callTool')
        .mockResolvedValue({ ok: 'yes' });

      const runRes = await startApprovalRun(orchestrationId);
      const approvalId = runRes.body.required_action.decision_id;

      const rejectRes = await authenticatedTestClient(userToken)
        .post(`/api/v1/decisions/${approvalId}/answer`)
        .send(approvalAnswer({ approved: false, reason: 'Not allowed' }));
      expect(rejectRes.status).toBe(200);

      // A rejected call never executes, and the happy-path successor does not run.
      expect(callToolSpy).not.toHaveBeenCalled();
      const executions = await nodeExecutionsOf({
        token: userToken,
        runId: runRes.body.id,
      });
      const done = executions.find((n) => {
        return n.node_id === 'done';
      });
      expect(done?.status).not.toBe('completed');

      // No `rejected` edge handles the refusal, so the run fails on it.
      const getRes = await authenticatedTestClient(userToken).get(
        `/api/v1/orchestration-runs/${runRes.body.id}`
      );
      expect(getRes.body.status).toBe('failed');
      expect(getRes.body.error.code).toBe('ORCHESTRATION_APPROVAL_REJECTED');
      expect(getRes.body.error.meta).toMatchObject({
        decision_id: approvalId,
        node_id: 'act',
      });
    });

    test('a `rejected` edge routes the refusal and the run completes', async () => {
      const guardrailId = await createGuardrail({
        name: 'Needs Approval (handled)',
        document: { class: 'C' },
      });
      const toolId = await createTool({
        name: 'Approvable Tool (handled)',
        guardrailIds: [guardrailId],
      });
      const createRes = await authenticatedTestClient(userToken)
        .post('/api/v1/orchestrations')
        .send({
          name: 'Handled Rejection Pipeline',
          project_id: projectId,
          nodes: [
            { id: 'act', type: 'tool', tool_id: toolId, input_mapping: {} },
            {
              id: 'declined',
              type: 'transform',
              expression: 'declined',
              state_mapping: { 'state.branch': { var: 'output.result' } },
            },
          ],
          edges: [{ from: 'act', to: 'declined', condition: 'rejected' }],
        });
      expect(createRes.status).toBe(201);
      const callToolSpy = jest
        .spyOn(toolsModule, 'callTool')
        .mockResolvedValue({ ok: 'yes' });

      const runRes = await startApprovalRun(createRes.body.id);
      const rejectRes = await authenticatedTestClient(userToken)
        .post(
          `/api/v1/decisions/${runRes.body.required_action.decision_id}/answer`
        )
        .send(approvalAnswer({ approved: false, reason: 'Not allowed' }));
      expect(rejectRes.status).toBe(200);

      expect(callToolSpy).not.toHaveBeenCalled();
      const getRes = await authenticatedTestClient(userToken).get(
        `/api/v1/orchestration-runs/${runRes.body.id}`
      );
      expect(getRes.body.status).toBe('completed');
      expect(getRes.body.state.branch).toBe('declined');
    });
  });
});
