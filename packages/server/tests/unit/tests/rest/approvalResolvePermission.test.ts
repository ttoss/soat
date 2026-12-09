import { flushTaskAutomations } from 'src/lib/tasks';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { authenticatedTestClient } from '../../testClient';

// Who may resolve an approval is `approvals:ResolveApproval` alone: no
// declaration narrows it by the caller's principal kind.

const STATES = [
  { name: 'draft', initial: true },
  { name: 'published', terminal: true },
];

const unique = (prefix: string) => {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
};

describe('Approval resolution by permission', () => {
  let userToken: string;
  let noResolveToken: string;
  let apiKey: string;
  let iamToken: string;
  let projectId: string;
  let toolId: string;

  const workflowWith = async (transition: Record<string, unknown>) => {
    return authenticatedTestClient(userToken)
      .post('/api/v1/workflows')
      .send({
        project_id: projectId,
        name: unique('resolve'),
        states: STATES,
        transitions: [
          { name: 'publish', from: ['draft'], to: 'published', ...transition },
        ],
      });
  };

  /** Parks a gated `publish` and returns its task and item. */
  const parkedGate = async () => {
    const workflowRes = await workflowWith({ requires_approval: true });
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
      prefix: 'resolveperm',
      policyActions: [
        'workflows:CreateWorkflow',
        'tasks:CreateTask',
        'tasks:GetTask',
        'tasks:TransitionTask',
        'tools:CreateTool',
        'tools:CallTool',
        'guardrails:CreateGuardrail',
        'orchestrations:CreateOrchestration',
        'formations:CreateFormation',
        'approvals:ListApprovals',
        'approvals:GetApproval',
        'approvals:ResolveApproval',
        'iam:CreateToken',
      ],
    });
    userToken = setup.userToken;
    projectId = setup.projectId;

    const keyRes = await authenticatedTestClient(userToken)
      .post('/api/v1/api-keys')
      .send({
        name: 'resolve-key',
        project_id: projectId,
        policy_ids: [setup.policyId],
      });
    expect(keyRes.status).toBe(201);
    apiKey = keyRes.body.key;

    const tokenRes = await authenticatedTestClient(apiKey)
      .post('/api/v1/iam/tokens')
      .send({
        policy: {
          statement: [
            {
              effect: 'Allow',
              action: ['approvals:ResolveApproval', 'tasks:TransitionTask'],
            },
          ],
        },
      });
    expect(tokenRes.status).toBe(201);
    iamToken = tokenRes.body.token;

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
        name: 'resolve-no-action',
        project_id: projectId,
        policy_ids: [narrowPolicy.body.id],
      });
    expect(narrowKey.status).toBe(201);
    noResolveToken = narrowKey.body.key;

    const toolRes = await authenticatedTestClient(userToken)
      .post('/api/v1/tools')
      .send({
        project_id: projectId,
        name: 'resolvePermTool',
        type: 'http',
        execute: { url: 'https://example.com/act', method: 'POST' },
      });
    expect(toolRes.status).toBe(201);
    toolId = toolRes.body.id;
  });

  afterEach(async () => {
    await flushTaskAutomations();
  });

  describe('resolving an item', () => {
    test('the item carries no resolver_kinds', async () => {
      const { approvalId } = await parkedGate();

      const item = await getApproval(approvalId);

      expect(item.status).toBe('pending');
      expect(item).not.toHaveProperty('resolver_kinds');
    });

    test.each([
      [
        'a user',
        'user',
        () => {
          return userToken;
        },
      ],
      [
        'an API key',
        'api_key',
        () => {
          return apiKey;
        },
      ],
      [
        'an IAM token',
        'api_key',
        () => {
          return iamToken;
        },
      ],
    ])(
      '%s holding approvals:ResolveApproval approves',
      async (_, principalType, credential) => {
        const { taskId, approvalId } = await parkedGate();

        const res = await authenticatedTestClient(credential())
          .post(`/api/v1/approvals/${approvalId}/approve`)
          .send({});

        expect(res.status).toBe(200);
        expect(res.body.status).toBe('approved');
        expect(res.body.resolved_by_principal_type).toBe(principalType);
        const taskRes = await authenticatedTestClient(userToken).get(
          `/api/v1/tasks/${taskId}`
        );
        expect(taskRes.body.state).toBe('published');
      }
    );

    test.each([
      [
        'a user',
        () => {
          return userToken;
        },
      ],
      [
        'an API key',
        () => {
          return apiKey;
        },
      ],
      [
        'an IAM token',
        () => {
          return iamToken;
        },
      ],
    ])(
      '%s holding approvals:ResolveApproval rejects',
      async (_, credential) => {
        const { approvalId } = await parkedGate();

        const res = await authenticatedTestClient(credential())
          .post(`/api/v1/approvals/${approvalId}/reject`)
          .send({ reason: 'no' });

        expect(res.status).toBe(200);
        expect(res.body.status).toBe('rejected');
      }
    );

    test.each([
      ['approve', {}],
      ['reject', { reason: 'no' }],
    ])(
      'a caller without approvals:ResolveApproval cannot %s: 403 FORBIDDEN',
      async (verb, body) => {
        const { approvalId } = await parkedGate();

        const res = await authenticatedTestClient(noResolveToken)
          .post(`/api/v1/approvals/${approvalId}/${verb}`)
          .send(body);

        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN');
        expect((await getApproval(approvalId)).status).toBe('pending');
      }
    );

    test('an unauthenticated approve is 401', async () => {
      const { approvalId } = await parkedGate();

      const res = await authenticatedTestClient('')
        .post(`/api/v1/approvals/${approvalId}/approve`)
        .send({});

      expect(res.status).toBe(401);
    });
  });

  describe('a declaration carrying resolver_kinds is refused', () => {
    test('on a workflow transition', async () => {
      const res = await workflowWith({
        requires_approval: true,
        resolver_kinds: ['user'],
      });

      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body.error)).toContain('resolver_kinds');
    });

    test('on an orchestration approval node', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/orchestrations')
        .send({
          project_id: projectId,
          name: unique('resolve-node'),
          nodes: [
            {
              id: 'gate',
              type: 'approval',
              tool_id: toolId,
              arguments: {},
              resolver_kinds: ['user'],
            },
            { id: 'done', type: 'transform', expression: 'approved!' },
          ],
          edges: [{ from: 'gate', to: 'done', condition: 'approved' }],
        });

      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body.error)).toContain('resolver_kinds');
    });

    test('on a guardrail document', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/guardrails')
        .send({
          project_id: projectId,
          name: unique('resolve-guard'),
          document: { class: 'C', resolver_kinds: ['user'] },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.meta.unknown_fields).toEqual([
        'document.resolver_kinds',
      ]);
    });

    test('on a formation guardrail', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/formations')
        .send({
          project_id: projectId,
          name: unique('resolve-formation'),
          template: {
            resources: {
              Guard: {
                type: 'guardrail',
                properties: {
                  name: unique('formation-guard'),
                  class: 'C',
                  resolver_kinds: ['user'],
                },
              },
            },
          },
        });

      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body.error)).toContain('resolver_kinds');
    });
  });
});
