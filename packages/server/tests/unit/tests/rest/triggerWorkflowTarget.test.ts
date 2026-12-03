import { flushTaskAutomations } from 'src/lib/tasks';

import {
  createScopedPrincipal,
  setupProjectWithUsers,
} from '../../fixtures/bootstrap';
import { pollUntil } from '../../fixtures/poll';
import { authenticatedTestClient, testClient } from '../../testClient';

/**
 * A trigger whose target is a workflow fires a transition on every task in
 * `from_state` whose fields equal what `match` evaluates to over the firing
 * input, each move checked and guarded as one made through the API.
 */

const STATES = [
  { name: 'todo', initial: true },
  { name: 'in_progress' },
  { name: 'delivered', terminal: true },
];

const TRANSITIONS = [
  { name: 'start', from: ['todo'], to: 'in_progress' },
  {
    name: 'deliver',
    from: ['in_progress'],
    to: 'delivered',
    guard: { '!=': [{ var: 'task.payload.blocked' }, true] },
  },
];

type Firing = {
  id: string;
  status: string;
  input: Record<string, unknown> | null;
  result: {
    target_type: string;
    status: string;
    output: {
      transition: string;
      moved: { task_id: string; state: string }[];
      refused: { task_id: string; code: string; message: string }[];
    };
  } | null;
  error: { code: string } | null;
  acted_as: { principal_type: string; principal_id: string } | null;
};

describe('Trigger workflow target', () => {
  let adminToken: string;
  let userToken: string;
  let noPermToken: string;
  let projectId: string;
  let policyId: string;
  let workflowId: string;
  let seq = 0;

  const asUser = () => {
    return authenticatedTestClient(userToken);
  };

  const unique = (label: string) => {
    seq += 1;
    return `${label}-${seq}`;
  };

  const deliverInput = (overrides: Record<string, unknown> = {}) => {
    return {
      transition: 'deliver',
      from_state: 'in_progress',
      match: { 'metadata.implements': { var: 'data.pull_request.url' } },
      payload: { changed_paths: { var: 'data.pull_request.changed_paths' } },
      ...overrides,
    };
  };

  const createTrigger = (args: {
    input?: unknown;
    targetId?: string;
    token?: string;
    type?: string;
    events?: string[];
    policyIds?: string[];
  }) => {
    return authenticatedTestClient(args.token ?? userToken)
      .post('/api/v1/triggers')
      .send({
        project_id: projectId,
        name: unique('wf-trigger'),
        type: args.type ?? 'manual',
        ...(args.events ? { events: args.events } : {}),
        target_type: 'workflow',
        target_id: args.targetId ?? workflowId,
        input: args.input === undefined ? deliverInput() : args.input,
        policy_ids: args.policyIds ?? [policyId],
      });
  };

  const createdTrigger = async (
    args: Parameters<typeof createTrigger>[0] = {}
  ) => {
    const res = await createTrigger(args);
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  /** A task with `metadata`, moved to `state`. */
  const createTask = async (args: {
    metadata: Record<string, unknown>;
    state: 'todo' | 'in_progress';
    payload?: Record<string, unknown>;
  }) => {
    const res = await asUser()
      .post('/api/v1/tasks')
      .send({
        project_id: projectId,
        workflow_id: workflowId,
        title: unique('task'),
        metadata: args.metadata,
        ...(args.payload ? { payload: args.payload } : {}),
      });
    expect(res.status).toBe(201);
    if (args.state === 'in_progress') {
      const moved = await asUser()
        .post(`/api/v1/tasks/${res.body.id}/transitions`)
        .send({ transition: 'start' });
      expect(moved.status).toBe(200);
    }
    return { id: res.body.id as string, srn: res.body.srn as string };
  };

  const getTask = async (id: string) => {
    const res = await asUser().get(`/api/v1/tasks/${id}`);
    expect(res.status).toBe(200);
    return res.body;
  };

  const lastMove = async (id: string) => {
    const res = await asUser().get(`/api/v1/tasks/${id}/history`);
    expect(res.status).toBe(200);
    const rows = res.body.data as {
      transition: string;
      principal_type: string;
      principal_id: string;
    }[];
    return rows.find((row) => {
      return row.transition === 'deliver';
    });
  };

  const fire = async (args: { triggerId: string; url: string }) => {
    const res = await asUser()
      .post(`/api/v1/triggers/${args.triggerId}/fire`)
      .send({
        input: {
          data: { pull_request: { url: args.url, changed_paths: ['a.ts'] } },
        },
      });
    expect(res.status).toBe(200);
    return res.body as Firing;
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'trgwf',
      policyActions: [
        'triggers:CreateTrigger',
        'triggers:GetTrigger',
        'triggers:UpdateTrigger',
        'triggers:FireTrigger',
        'triggers:ListTriggerFirings',
        'workflows:CreateWorkflow',
        'tasks:CreateTask',
        'tasks:GetTask',
        'tasks:TransitionTask',
        'orchestrations:CreateOrchestration',
        'orchestrations:StartRun',
        'orchestrations:GetRun',
        'formations:CreateFormation',
        'formations:GetFormation',
      ],
      createNoPermUser: true,
    });
    adminToken = setup.adminToken;
    userToken = setup.userToken;
    noPermToken = setup.noPermToken as string;
    projectId = setup.projectId;
    policyId = setup.policyId as string;

    const workflow = await asUser()
      .post('/api/v1/workflows')
      .send({
        project_id: projectId,
        name: 'trgwf-delivery',
        states: STATES,
        transitions: TRANSITIONS,
        payload_schema: {
          properties: {
            blocked: { type: 'boolean' },
            changed_paths: { type: 'array' },
          },
        },
      });
    expect(workflow.status).toBe(201);
    workflowId = workflow.body.id;
  });

  afterEach(async () => {
    await flushTaskAutomations();
  });

  describe('POST /api/v1/triggers', () => {
    test('creates a trigger targeting a workflow', async () => {
      const res = await createTrigger({});
      expect(res.status).toBe(201);
      expect(res.body.id).toMatch(/^trg_/);
      expect(res.body.target_type).toBe('workflow');
      expect(res.body.target_id).toBe(workflowId);
      expect(res.body.input).toEqual(deliverInput());
    });

    test('returns 401 without a credential', async () => {
      const res = await testClient.post('/api/v1/triggers').send({
        project_id: projectId,
        name: unique('wf-anon'),
        type: 'manual',
        target_type: 'workflow',
        target_id: workflowId,
        input: deliverInput(),
      });
      expect(res.status).toBe(401);
    });

    test('returns 403 for a caller without triggers:CreateTrigger', async () => {
      const res = await createTrigger({ token: noPermToken });
      expect(res.status).toBe(403);
    });

    test('returns 403 for a writer who cannot transition the workflow tasks', async () => {
      const token = await createScopedPrincipal({
        adminToken,
        projectId,
        username: 'trgwfnotransition',
        actions: ['triggers:CreateTrigger', 'triggers:GetTrigger'],
      });
      const held = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [{ effect: 'Allow', action: ['triggers:GetTrigger'] }],
          },
        });
      expect(held.status).toBe(201);
      const res = await createTrigger({ token, policyIds: [held.body.id] });
      expect(res.status).toBe(403);
      expect(res.body.error.message).toContain('tasks:TransitionTask');
    });

    test('refuses a workflow outside the project', async () => {
      const res = await createTrigger({ targetId: 'wf_doesnotexist000' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('TRIGGER_TARGET_NOT_FOUND');
    });

    test.each([
      ['an empty input', {}],
      ['no transition', deliverInput({ transition: undefined })],
      ['no from_state', deliverInput({ from_state: undefined })],
      ['an unknown transition', deliverInput({ transition: 'ship' })],
      [
        'a transition that does not leave from_state',
        deliverInput({ from_state: 'todo' }),
      ],
      ['an empty match', deliverInput({ match: {} })],
      ['a match on an unknown field', deliverInput({ match: { title: 'x' } })],
      [
        'a malformed match expression',
        deliverInput({
          match: { 'metadata.implements': { cat: [{ nope: 1 }] } },
        }),
      ],
      [
        'a malformed payload expression',
        deliverInput({
          payload: {
            paths: { var: 'x', nope: 1 },
            bad: { cat: [{ nope: 1 }] },
          },
        }),
      ],
    ])('refuses %s', async (_label, input) => {
      const res = await createTrigger({ input });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('TRIGGER_INPUT_INVALID');
    });
  });

  describe('PATCH /api/v1/triggers/:trigger_id', () => {
    test('refuses an input naming a transition the workflow lacks', async () => {
      const triggerId = await createdTrigger();
      const res = await asUser()
        .patch(`/api/v1/triggers/${triggerId}`)
        .send({ input: deliverInput({ transition: 'ship' }) });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('TRIGGER_INPUT_INVALID');
    });

    test('accepts a valid input', async () => {
      const triggerId = await createdTrigger();
      const input = deliverInput({
        from_state: 'in_progress',
        payload: undefined,
      });
      const res = await asUser()
        .patch(`/api/v1/triggers/${triggerId}`)
        .send({ input });
      expect(res.status).toBe(200);
      expect(res.body.input.payload).toBeUndefined();
    });
  });

  describe('POST /api/v1/triggers/:trigger_id/fire', () => {
    test('moves every matching task in from_state and only those', async () => {
      const url = unique('https://example.com/pr');
      const matching = await createTask({
        metadata: { implements: url },
        state: 'in_progress',
      });
      const second = await createTask({
        metadata: { implements: url },
        state: 'in_progress',
      });
      const otherUrl = await createTask({
        metadata: { implements: `${url}-other` },
        state: 'in_progress',
      });
      const notStarted = await createTask({
        metadata: { implements: url },
        state: 'todo',
      });
      const triggerId = await createdTrigger();

      const firing = await fire({ triggerId, url });

      expect(firing.status).toBe('completed');
      expect(firing.result?.target_type).toBe('workflow');
      expect(firing.result?.output.transition).toBe('deliver');
      expect(firing.result?.output.moved).toHaveLength(2);
      expect(firing.result?.output.moved).toEqual(
        expect.arrayContaining([
          { task_id: matching.id, state: 'delivered' },
          { task_id: second.id, state: 'delivered' },
        ])
      );
      expect(firing.result?.output.refused).toEqual([]);
      expect((await getTask(otherUrl.id)).state).toBe('in_progress');
      expect((await getTask(notStarted.id)).state).toBe('todo');
    });

    test('sends the evaluated payload with the transition', async () => {
      const url = unique('https://example.com/pr');
      const task = await createTask({
        metadata: { implements: url },
        state: 'in_progress',
      });
      const triggerId = await createdTrigger();

      await fire({ triggerId, url });

      expect((await getTask(task.id)).payload).toEqual({
        changed_paths: ['a.ts'],
      });
    });

    test('a manual fire moves the task as its caller', async () => {
      const url = unique('https://example.com/pr');
      const task = await createTask({
        metadata: { implements: url },
        state: 'in_progress',
      });
      const triggerId = await createdTrigger();

      await fire({ triggerId, url });

      expect((await lastMove(task.id))?.principal_type).toBe('user');
    });

    test('zero matches records a completed firing that moved nothing', async () => {
      const triggerId = await createdTrigger();

      const firing = await fire({
        triggerId,
        url: unique('https://example.com/none'),
      });

      expect(firing.status).toBe('completed');
      expect(firing.result?.output.moved).toEqual([]);
      expect(firing.result?.output.refused).toEqual([]);
    });

    test('a match value the input lacks moves nothing', async () => {
      const triggerId = await createdTrigger();
      const res = await asUser()
        .post(`/api/v1/triggers/${triggerId}/fire`)
        .send({ input: { data: {} } });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('completed');
      expect(res.body.result.output.moved).toEqual([]);
    });

    test('records a task its guard refuses beside the tasks moved', async () => {
      const url = unique('https://example.com/pr');
      const moved = await createTask({
        metadata: { implements: url },
        state: 'in_progress',
      });
      const blocked = await createTask({
        metadata: { implements: url },
        state: 'in_progress',
        payload: { blocked: true },
      });
      const triggerId = await createdTrigger({
        input: deliverInput({ payload: undefined }),
      });

      const firing = await fire({ triggerId, url });

      expect(firing.status).toBe('completed');
      expect(firing.result?.output.moved).toEqual([
        { task_id: moved.id, state: 'delivered' },
      ]);
      expect(firing.result?.output.refused).toEqual([
        {
          task_id: blocked.id,
          code: 'TASK_GUARD_REJECTED',
          message: expect.any(String),
        },
      ]);
      expect((await getTask(blocked.id)).state).toBe('in_progress');
    });

    test('records a task the trigger policies do not reach as refused', async () => {
      const url = unique('https://example.com/pr');
      const allowed = await createTask({
        metadata: { implements: url },
        state: 'in_progress',
      });
      const denied = await createTask({
        metadata: { implements: url },
        state: 'in_progress',
      });
      const narrow = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [
              {
                effect: 'Allow',
                action: ['tasks:TransitionTask'],
                resource: [allowed.srn],
              },
            ],
          },
        });
      expect(narrow.status).toBe(201);
      const triggerId = await createdTrigger({ policyIds: [narrow.body.id] });

      const firing = await fire({ triggerId, url });

      expect(firing.result?.output.moved).toEqual([
        { task_id: allowed.id, state: 'delivered' },
      ]);
      expect(firing.result?.output.refused).toEqual([
        { task_id: denied.id, code: 'FORBIDDEN', message: expect.any(String) },
      ]);
      expect((await getTask(denied.id)).state).toBe('in_progress');
    });

    test('fails a firing whose match evaluates to an object', async () => {
      const triggerId = await createdTrigger({
        input: deliverInput({
          match: { 'metadata.implements': { var: 'data.pull_request' } },
        }),
      });

      const firing = await fire({ triggerId, url: 'x' });

      expect(firing.status).toBe('failed');
      expect(firing.error?.code).toBe('TRIGGER_INPUT_INVALID');
    });
  });

  describe('event firing', () => {
    test('moves the matching task as the trigger', async () => {
      const url = unique('https://example.com/pr');
      const eventName = `trgwf.merged${seq}`;
      const task = await createTask({
        metadata: { implements: url },
        state: 'in_progress',
      });
      const triggerId = await createdTrigger({
        type: 'event',
        events: [eventName],
      });
      const orchestration = await asUser()
        .post('/api/v1/orchestrations')
        .send({
          project_id: projectId,
          name: unique('trgwf-emitter'),
          nodes: [
            {
              id: 'merged',
              type: 'emit_event',
              event_type: eventName,
              input_mapping: { pull_request: { url, changed_paths: [] } },
            },
          ],
          edges: [],
        });
      expect(orchestration.status).toBe(201);

      const run = await asUser().post('/api/v1/orchestration-runs').send({
        wait: true,
        orchestration_id: orchestration.body.id,
        input: {},
      });
      expect(run.status).toBe(201);

      const [firing] = await pollUntil({
        read: async () => {
          const res = await asUser().get(
            `/api/v1/trigger-firings?trigger_id=${triggerId}`
          );
          return (res.body.data as Firing[]).filter((item) => {
            return item.status === 'completed' || item.status === 'failed';
          });
        },
        done: (settled) => {
          return settled.length > 0;
        },
      });

      expect(firing.status).toBe('completed');
      expect(firing.result?.output.moved).toEqual([
        { task_id: task.id, state: 'delivered' },
      ]);
      expect(firing.acted_as?.principal_type).toBe('trigger');
      const move = await lastMove(task.id);
      expect(move?.principal_type).toBe('trigger');
      expect(move?.principal_id).toBe(triggerId);
    });
  });

  describe('formations', () => {
    test('a template declares a trigger targeting a workflow', async () => {
      const res = await asUser()
        .post('/api/v1/formations')
        .send({
          project_id: projectId,
          name: unique('trgwf-formation'),
          template: {
            resources: {
              Trigger: {
                type: 'trigger',
                properties: {
                  name: unique('trgwf-formation-trigger'),
                  type: 'manual',
                  target_type: 'workflow',
                  target_id: workflowId,
                  input: deliverInput(),
                  policy_ids: [policyId],
                },
              },
            },
          },
        });
      expect(res.status).toBe(201);
      expect(res.body.status).toBe('active');
    });
  });
});
