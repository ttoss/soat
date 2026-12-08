import { flushTaskAutomations } from 'src/lib/tasks';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { authenticatedTestClient } from '../../testClient';

// `resolver_kinds` on the three places an approval is declared, frozen on the
// item, and enforced on approve and reject.

const STATES = [
  { name: 'draft', initial: true },
  { name: 'published', terminal: true },
];

describe('Approval resolver kinds', () => {
  let userToken: string;
  let noResolveToken: string;
  let apiKey: string;
  let projectId: string;

  const workflowWith = async (transition: Record<string, unknown>) => {
    return authenticatedTestClient(userToken)
      .post('/api/v1/workflows')
      .send({
        project_id: projectId,
        name: `resolver-kinds-${Math.random().toString(36).slice(2, 8)}`,
        states: STATES,
        transitions: [
          { name: 'publish', from: ['draft'], to: 'published', ...transition },
        ],
      });
  };

  /** Parks a `publish` gated by `transition` and returns its task and item. */
  const parkedGate = async (transition: Record<string, unknown>) => {
    const workflowRes = await workflowWith({
      requires_approval: true,
      ...transition,
    });
    expect(workflowRes.status).toBe(201);
    const taskRes = await authenticatedTestClient(userToken)
      .post('/api/v1/tasks')
      .send({
        project_id: projectId,
        workflow_id: workflowRes.body.id,
        title: 'gated',
      });
    expect(taskRes.status).toBe(201);
    const fireRes = await authenticatedTestClient(userToken)
      .post(`/api/v1/tasks/${taskRes.body.id}/transitions`)
      .send({ transition: 'publish' });
    expect(fireRes.status).toBe(200);
    const listRes = await authenticatedTestClient(userToken).get(
      `/api/v1/approvals?project_id=${projectId}&status=pending&limit=100`
    );
    const item = listRes.body.data.find((a: { task_id: string | null }) => {
      return a.task_id === taskRes.body.id;
    });
    return {
      taskId: taskRes.body.id as string,
      approvalId: item.id as string,
    };
  };

  const getApproval = async (approvalId: string) => {
    const res = await authenticatedTestClient(userToken).get(
      `/api/v1/approvals/${approvalId}`
    );
    expect(res.status).toBe(200);
    return res.body;
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'resolverkinds',
      policyActions: [
        'workflows:CreateWorkflow',
        'tasks:CreateTask',
        'tasks:GetTask',
        'tasks:TransitionTask',
        'tools:CreateTool',
        'tools:CallTool',
        'guardrails:CreateGuardrail',
        'orchestrations:CreateOrchestration',
        'orchestrations:StartRun',
        'orchestrations:GetRun',
        'approvals:ListApprovals',
        'approvals:GetApproval',
        'approvals:ResolveApproval',
      ],
    });
    userToken = setup.userToken;
    projectId = setup.projectId;

    const keyRes = await authenticatedTestClient(userToken)
      .post('/api/v1/api-keys')
      .send({
        name: 'resolver-kinds-key',
        project_id: projectId,
        policy_ids: [setup.policyId],
      });
    expect(keyRes.status).toBe(201);
    apiKey = keyRes.body.key;

    const narrowPolicy = await authenticatedTestClient(setup.adminToken)
      .post('/api/v1/policies')
      .send({
        document: {
          statement: [{ effect: 'Allow', action: ['approvals:GetApproval'] }],
        },
      });
    expect(narrowPolicy.status).toBe(201);
    const narrowKey = await authenticatedTestClient(userToken)
      .post('/api/v1/api-keys')
      .send({
        name: 'resolver-kinds-no-resolve',
        project_id: projectId,
        policy_ids: [narrowPolicy.body.id],
      });
    expect(narrowKey.status).toBe(201);
    noResolveToken = narrowKey.body.key;
  });

  afterEach(async () => {
    await flushTaskAutomations();
  });

  describe('a workflow transition', () => {
    test('the item carries the declared kinds', async () => {
      const { approvalId } = await parkedGate({ resolver_kinds: ['user'] });

      const item = await getApproval(approvalId);
      expect(item.status).toBe('pending');
      expect(item.resolver_kinds).toEqual(['user']);
    });

    test('an API key approving a user-only item is 403 and the item stays pending', async () => {
      const { approvalId } = await parkedGate({ resolver_kinds: ['user'] });

      const res = await authenticatedTestClient(apiKey)
        .post(`/api/v1/approvals/${approvalId}/approve`)
        .send({});

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('APPROVAL_RESOLVER_NOT_ALLOWED');
      expect(res.body.error.meta).toEqual({
        approval_id: approvalId,
        resolver_kinds: ['user'],
      });
      expect((await getApproval(approvalId)).status).toBe('pending');
    });

    test('an API key rejecting a user-only item is 403 and the item stays pending', async () => {
      const { approvalId } = await parkedGate({ resolver_kinds: ['user'] });

      const res = await authenticatedTestClient(apiKey)
        .post(`/api/v1/approvals/${approvalId}/reject`)
        .send({ reason: 'no' });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('APPROVAL_RESOLVER_NOT_ALLOWED');
      expect((await getApproval(approvalId)).status).toBe('pending');
    });

    test('a user approving a user-only item fires the transition', async () => {
      const { taskId, approvalId } = await parkedGate({
        resolver_kinds: ['user'],
      });

      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/approvals/${approvalId}/approve`)
        .send({});
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('approved');
      expect(res.body.resolved_by_principal_type).toBe('user');

      const taskRes = await authenticatedTestClient(userToken).get(
        `/api/v1/tasks/${taskId}`
      );
      expect(taskRes.body.state).toBe('published');
    });

    test('an api_key-only item refuses a user', async () => {
      const { approvalId } = await parkedGate({ resolver_kinds: ['api_key'] });

      const res = await authenticatedTestClient(userToken)
        .post(`/api/v1/approvals/${approvalId}/approve`)
        .send({});

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('APPROVAL_RESOLVER_NOT_ALLOWED');
    });

    test('with no declaration an API key resolves the item', async () => {
      const { approvalId } = await parkedGate({});
      expect((await getApproval(approvalId)).resolver_kinds).toBeNull();

      const res = await authenticatedTestClient(apiKey)
        .post(`/api/v1/approvals/${approvalId}/approve`)
        .send({});

      expect(res.status).toBe(200);
      expect(res.body.resolved_by_principal_type).toBe('api_key');
    });

    test('a caller without approvals:ResolveApproval is 403 FORBIDDEN', async () => {
      const { approvalId } = await parkedGate({ resolver_kinds: ['user'] });

      const res = await authenticatedTestClient(noResolveToken)
        .post(`/api/v1/approvals/${approvalId}/approve`)
        .send({});

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    test('an unauthenticated approve is 401', async () => {
      const { approvalId } = await parkedGate({ resolver_kinds: ['user'] });

      const res = await authenticatedTestClient('')
        .post(`/api/v1/approvals/${approvalId}/approve`)
        .send({});

      expect(res.status).toBe(401);
    });

    test.each([
      ['without requires_approval', { resolver_kinds: ['user'] }],
      ['an empty list', { requires_approval: true, resolver_kinds: [] }],
      ['an unknown kind', { requires_approval: true, resolver_kinds: ['bot'] }],
    ])('refuses resolver_kinds %s with 400 naming the path', async (_, t) => {
      const res = await workflowWith(t);

      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body.error)).toMatch(
        /transitions(\[0\]|\.0)\.resolver_kinds/
      );
    });
  });

  describe('an orchestration approval node', () => {
    let toolId: string;

    const startApprovalRun = async (node: Record<string, unknown>) => {
      const createRes = await authenticatedTestClient(userToken)
        .post('/api/v1/orchestrations')
        .send({
          project_id: projectId,
          name: `resolver-node-${Math.random().toString(36).slice(2, 8)}`,
          nodes: [
            {
              id: 'gate',
              type: 'approval',
              tool_id: toolId,
              arguments: {},
              ...node,
            },
            { id: 'done', type: 'transform', expression: 'approved!' },
          ],
          edges: [{ from: 'gate', to: 'done', condition: 'approved' }],
        });
      return createRes;
    };

    beforeAll(async () => {
      const toolRes = await authenticatedTestClient(userToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'resolverNodeTool',
          type: 'http',
          execute: { url: 'https://example.com/act', method: 'POST' },
        });
      expect(toolRes.status).toBe(201);
      toolId = toolRes.body.id;
    });

    test('files a user-only item an API key cannot approve and a user can', async () => {
      const createRes = await startApprovalRun({ resolver_kinds: ['user'] });
      expect(createRes.status).toBe(201);
      const runRes = await authenticatedTestClient(userToken)
        .post('/api/v1/orchestration-runs')
        .send({ wait: true, orchestration_id: createRes.body.id, input: {} });
      expect(runRes.body.status).toBe('awaiting_input');
      const approvalId = runRes.body.required_action.approval_id;
      expect((await getApproval(approvalId)).resolver_kinds).toEqual(['user']);

      const keyRes = await authenticatedTestClient(apiKey)
        .post(`/api/v1/approvals/${approvalId}/approve`)
        .send({});
      expect(keyRes.status).toBe(403);
      expect(keyRes.body.error.code).toBe('APPROVAL_RESOLVER_NOT_ALLOWED');

      const userRes = await authenticatedTestClient(userToken)
        .post(`/api/v1/approvals/${approvalId}/approve`)
        .send({});
      expect(userRes.status).toBe(200);
      const run = await authenticatedTestClient(userToken).get(
        `/api/v1/orchestration-runs/${runRes.body.id}`
      );
      expect(run.body.status).toBe('completed');
    });

    test('refuses an empty resolver_kinds with 400 naming the path', async () => {
      const res = await startApprovalRun({ resolver_kinds: [] });

      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body.error)).toMatch(
        /nodes(\[0\]|\.0)\.resolver_kinds/
      );
    });
  });

  describe('class-C guardrails', () => {
    const createGuardrail = async (document: Record<string, unknown>) => {
      return authenticatedTestClient(userToken)
        .post('/api/v1/guardrails')
        .send({
          project_id: projectId,
          name: `resolver-guard-${Math.random().toString(36).slice(2, 8)}`,
          document,
        });
    };

    const runToolNode = async (guardrailIds: string[]) => {
      const toolRes = await authenticatedTestClient(userToken)
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: `guarded-${Math.random().toString(36).slice(2, 8)}`,
          type: 'http',
          execute: { url: 'https://example.com/act', method: 'POST' },
          guardrail_ids: guardrailIds,
        });
      expect(toolRes.status).toBe(201);
      const createRes = await authenticatedTestClient(userToken)
        .post('/api/v1/orchestrations')
        .send({
          project_id: projectId,
          name: `resolver-guarded-${Math.random().toString(36).slice(2, 8)}`,
          nodes: [
            {
              id: 'act',
              type: 'tool',
              tool_id: toolRes.body.id,
              input_mapping: {},
            },
            {
              id: 'fallback',
              type: 'transform',
              expression: 'blocked',
              state_mapping: { 'state.branch': { var: 'output.result' } },
            },
          ],
          edges: [{ from: 'act', to: 'fallback', condition: 'blocked' }],
        });
      expect(createRes.status).toBe(201);
      return authenticatedTestClient(userToken)
        .post('/api/v1/orchestration-runs')
        .send({ wait: true, orchestration_id: createRes.body.id, input: {} });
    };

    test('two guardrails admit only the kinds both admit', async () => {
      const userOnly = await createGuardrail({
        class: 'C',
        resolver_kinds: ['user'],
      });
      const both = await createGuardrail({
        class: 'C',
        resolver_kinds: ['user', 'api_key'],
      });

      const runRes = await runToolNode([userOnly.body.id, both.body.id]);

      expect(runRes.body.status).toBe('awaiting_input');
      const approvalId = runRes.body.required_action.approval_id;
      expect((await getApproval(approvalId)).resolver_kinds).toEqual(['user']);
      const keyRes = await authenticatedTestClient(apiKey)
        .post(`/api/v1/approvals/${approvalId}/approve`)
        .send({});
      expect(keyRes.status).toBe(403);
      expect(keyRes.body.error.code).toBe('APPROVAL_RESOLVER_NOT_ALLOWED');
    });

    test('guardrails with no kind in common block the call', async () => {
      const userOnly = await createGuardrail({
        class: 'C',
        resolver_kinds: ['user'],
      });
      const keyOnly = await createGuardrail({
        class: 'C',
        resolver_kinds: ['api_key'],
      });

      const runRes = await runToolNode([userOnly.body.id, keyOnly.body.id]);

      expect(runRes.body.status).toBe('completed');
      expect(runRes.body.required_action ?? null).toBeNull();
      expect(runRes.body.state.branch).toBe('blocked');
    });

    test('refuses an empty resolver_kinds with 400', async () => {
      const res = await createGuardrail({ class: 'C', resolver_kinds: [] });

      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body.error)).toContain('resolver_kinds');
    });
  });
});
