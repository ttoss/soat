import { flushTaskAutomations } from 'src/lib/tasks';

import { approvalAnswer } from '../../fixtures/approvalDecisions';
import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { authenticatedTestClient } from '../../testClient';

// Who may answer an approval is `deciders:AnswerDecision` alone: no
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
    return {
      taskId: taskRes.body.id as string,
      approvalId: fireRes.body.pending_decision_id as string,
    };
  };

  const getApproval = async (approvalId: string) => {
    const res = await authenticatedTestClient(userToken).get(
      `/api/v1/decisions/${approvalId}`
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
        'deciders:ListDecisions',
        'deciders:GetDecision',
        'deciders:AnswerDecision',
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
              action: ['deciders:AnswerDecision', 'tasks:TransitionTask'],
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
          statement: [{ effect: 'Allow', action: ['deciders:GetDecision'] }],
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
    test('the parked task names its pending decision', async () => {
      const { taskId, approvalId } = await parkedGate();

      const item = await getApproval(approvalId);

      expect(item.status).toBe('pending');
      expect(item.source).toEqual({
        type: 'task',
        id: taskId,
        transition: 'publish',
      });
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
      '%s holding deciders:AnswerDecision approves',
      async (_, principalType, credential) => {
        const { taskId, approvalId } = await parkedGate();

        const res = await authenticatedTestClient(credential())
          .post(`/api/v1/decisions/${approvalId}/answer`)
          .send(approvalAnswer({ approved: true }));

        expect(res.status).toBe(200);
        expect(res.body.status).toBe('completed');
        expect(res.body.answered_by.type).toBe(principalType);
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
    ])('%s holding deciders:AnswerDecision rejects', async (_, credential) => {
      const { approvalId } = await parkedGate();

      const res = await authenticatedTestClient(credential())
        .post(`/api/v1/decisions/${approvalId}/answer`)
        .send(approvalAnswer({ approved: false, reason: 'no' }));

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('completed');
    });

    test.each([
      ['approve', approvalAnswer({ approved: true })],
      ['reject', approvalAnswer({ approved: false, reason: 'no' })],
    ])(
      'a caller without deciders:AnswerDecision cannot %s: 403 FORBIDDEN',
      async (_verb, body) => {
        const { approvalId } = await parkedGate();

        const res = await authenticatedTestClient(noResolveToken)
          .post(`/api/v1/decisions/${approvalId}/answer`)
          .send(body);

        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN');
        expect((await getApproval(approvalId)).status).toBe('pending');
      }
    );

    test('an unauthenticated approve is 401', async () => {
      const { approvalId } = await parkedGate();

      const res = await authenticatedTestClient('')
        .post(`/api/v1/decisions/${approvalId}/answer`)
        .send(approvalAnswer({ approved: true }));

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
