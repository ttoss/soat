import { flushTaskAutomations } from 'src/lib/tasks';

import { approvalAnswer } from '../../fixtures/approvalDecisions';
import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { authenticatedTestClient, loginAs } from '../../testClient';

/**
 * `tasks:Transition` and `tasks:State` restrict which transitions a credential
 * fires and which state it creates a task in, at every site that fires or
 * creates.
 */

const STATES = [
  { name: 'todo', initial: true },
  { name: 'doing' },
  { name: 'done', terminal: true },
];

const TRANSITIONS = [
  { name: 'start', from: ['todo'], to: 'doing' },
  { name: 'close', from: ['todo', 'doing'], to: 'done' },
  { name: 'ship', from: ['doing'], to: 'done', requires_approval: true },
];

type Statement = Record<string, unknown>;

describe('Task action condition keys', () => {
  let adminToken: string;
  let projectId: string;
  let workflowId: string;
  let restrictedToken: string;
  let restrictedPolicyId: string;
  let denyToken: string;
  let seq = 0;

  const asAdmin = () => {
    return authenticatedTestClient(adminToken);
  };

  const createPolicy = (statement: Statement[]) => {
    return asAdmin().post('/api/v1/policies').send({ document: { statement } });
  };

  const createdPolicy = async (statement: Statement[]): Promise<string> => {
    const res = await createPolicy(statement);
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const userWith = async (policyIds: string[]): Promise<string> => {
    seq += 1;
    const username = `tck-user-${seq}`;
    const password = `${username}-pass`;
    const user = await asAdmin()
      .post('/api/v1/users')
      .send({ username, password });
    expect(user.status).toBe(201);
    const attach = await asAdmin()
      .put(`/api/v1/users/${user.body.id}/policies`)
      .send({ policy_ids: policyIds });
    expect(attach.status).toBeLessThan(300);
    return loginAs(username, password);
  };

  const createTask = async (): Promise<string> => {
    seq += 1;
    const res = await asAdmin()
      .post('/api/v1/tasks')
      .send({
        project_id: projectId,
        workflow_id: workflowId,
        title: `task-${seq}`,
      });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const fire = (args: {
    token: string;
    taskId: string;
    transition?: string;
  }) => {
    return authenticatedTestClient(args.token)
      .post(`/api/v1/tasks/${args.taskId}/transitions`)
      .send(
        args.transition === undefined ? {} : { transition: args.transition }
      );
  };

  const onlyTransition = (transition: string): Statement => {
    return {
      effect: 'Allow',
      action: ['tasks:TransitionTask'],
      condition: { StringEquals: { 'tasks:Transition': transition } },
    };
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'taskcondkeys',
      policyActions: ['tasks:GetTask'],
    });
    adminToken = setup.adminToken;
    projectId = setup.projectId;

    const workflow = await asAdmin().post('/api/v1/workflows').send({
      project_id: projectId,
      name: 'condition-keys',
      states: STATES,
      transitions: TRANSITIONS,
    });
    expect(workflow.status).toBe(201);
    workflowId = workflow.body.id;

    const basic = await createdPolicy([
      {
        effect: 'Allow',
        action: [
          'tasks:GetTask',
          'tasks:ListTasks',
          'triggers:CreateTrigger',
          'triggers:GetTrigger',
          'deciders:GetDecision',
          'deciders:ListDecisions',
          'deciders:AnswerDecision',
        ],
      },
    ]);
    restrictedPolicyId = await createdPolicy([
      onlyTransition('start'),
      {
        effect: 'Allow',
        action: ['tasks:CreateTask'],
        condition: { StringEquals: { 'tasks:State': 'todo' } },
      },
    ]);
    restrictedToken = await userWith([basic, restrictedPolicyId]);

    const denying = await createdPolicy([
      {
        effect: 'Allow',
        action: ['tasks:TransitionTask', 'tasks:GetTask'],
      },
      {
        effect: 'Deny',
        action: ['tasks:TransitionTask'],
        condition: { StringEquals: { 'tasks:Transition': 'close' } },
      },
    ]);
    denyToken = await userWith([denying]);
  });

  afterEach(async () => {
    await flushTaskAutomations();
  });

  describe('POST /api/v1/policies', () => {
    test('201 when every action the statement names declares the key', async () => {
      const res = await createPolicy([onlyTransition('start')]);
      expect(res.status).toBe(201);
    });

    test.each([
      ['a module wildcard', ['tasks:*'], 'tasks:Transition'],
      ['the super wildcard', ['*'], 'tasks:Transition'],
      ['an action not declaring it', ['tasks:GetTask'], 'tasks:Transition'],
      [
        'one action of two not declaring it',
        ['tasks:TransitionTask', 'tasks:UpdateTask'],
        'tasks:Transition',
      ],
      ['another action key', ['tasks:TransitionTask'], 'tasks:State'],
      ['a key nothing declares', ['tasks:TransitionTask'], 'tasks:Nope'],
    ])('400 for %s', async (_label, action, key) => {
      const res = await createPolicy([
        {
          effect: 'Deny',
          action,
          condition: { StringEquals: { [key]: 'close' } },
        },
      ]);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('POST /api/v1/tasks/:task_id/transitions', () => {
    test('200 for a transition the grant names', async () => {
      const taskId = await createTask();
      const res = await fire({
        token: restrictedToken,
        taskId,
        transition: 'start',
      });
      expect(res.status).toBe(200);
      expect(res.body.state).toBe('doing');
    });

    test('403 for a transition the grant does not name', async () => {
      const taskId = await createTask();
      const res = await fire({
        token: restrictedToken,
        taskId,
        transition: 'close',
      });
      expect(res.status).toBe(403);
    });

    test('400 before 403 when the body names no transition', async () => {
      const taskId = await createTask();
      const res = await fire({ token: restrictedToken, taskId });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('a Deny on one transition leaves the others allowed', async () => {
      const taskId = await createTask();
      expect(
        (await fire({ token: denyToken, taskId, transition: 'close' })).status
      ).toBe(403);
      expect(
        (await fire({ token: denyToken, taskId, transition: 'start' })).status
      ).toBe(200);
    });
  });

  describe('POST /api/v1/decisions/{decision_id}/answer, approving', () => {
    test('403 for a parked transition the approver may not fire', async () => {
      const taskId = await createTask();
      expect(
        (await fire({ token: adminToken, taskId, transition: 'start' })).status
      ).toBe(200);
      expect(
        (await fire({ token: adminToken, taskId, transition: 'ship' })).status
      ).toBe(200);
      const pending = await asAdmin().get(
        `/api/v1/decisions?project_id=${projectId}&status=pending&source_type=task`
      );
      const approval = (
        pending.body.data as { id: string; source: { id: string } }[]
      ).find((item) => {
        return item.source.id === taskId;
      });
      expect(approval).toBeDefined();

      const res = await authenticatedTestClient(restrictedToken)
        .post(`/api/v1/decisions/${approval!.id}/answer`)
        .send(approvalAnswer({ approved: true }));
      expect(res.status).toBe(403);
      const task = await asAdmin().get(`/api/v1/tasks/${taskId}`);
      expect(task.body.pending_transition).toBe('ship');
    });
  });

  describe('GET /api/v1/tasks/:task_id/transitions', () => {
    test('a transition the caller may not fire answers FORBIDDEN', async () => {
      const taskId = await createTask();
      const res = await authenticatedTestClient(restrictedToken).get(
        `/api/v1/tasks/${taskId}/transitions`
      );
      expect(res.status).toBe(200);
      const byName = Object.fromEntries(
        (
          res.body.data as {
            name: string;
            allowed: boolean;
            error_code: string | null;
          }[]
        ).map((option) => {
          return [option.name, option];
        })
      );
      expect(byName.start).toMatchObject({ allowed: true, error_code: null });
      expect(byName.close).toMatchObject({
        allowed: false,
        error_code: 'FORBIDDEN',
      });
    });
  });

  describe('POST /api/v1/tasks/:task_id/transitions/preview', () => {
    test('a transition the caller may not fire answers FORBIDDEN', async () => {
      const taskId = await createTask();
      const preview = (transition: string) => {
        return authenticatedTestClient(restrictedToken)
          .post(`/api/v1/tasks/${taskId}/transitions/preview`)
          .send({ transition });
      };
      const allowed = await preview('start');
      expect(allowed.status).toBe(200);
      expect(allowed.body).toMatchObject({ allowed: true, error_code: null });
      const denied = await preview('close');
      expect(denied.status).toBe(200);
      expect(denied.body).toMatchObject({
        allowed: false,
        error_code: 'FORBIDDEN',
      });
    });
  });

  describe('POST /api/v1/tasks', () => {
    const create = (state?: string) => {
      seq += 1;
      return authenticatedTestClient(restrictedToken)
        .post('/api/v1/tasks')
        .send({
          project_id: projectId,
          workflow_id: workflowId,
          title: `created-${seq}`,
          ...(state === undefined ? {} : { state }),
        });
    };

    test('201 in the initial state the grant names', async () => {
      const res = await create();
      expect(res.status).toBe(201);
      expect(res.body.state).toBe('todo');
    });

    test('403 in a state the grant does not name', async () => {
      const res = await create('done');
      expect(res.status).toBe(403);
    });
  });

  describe('POST /api/v1/iam/check', () => {
    const check = (context: Record<string, unknown> | undefined) => {
      return authenticatedTestClient(restrictedToken)
        .post('/api/v1/iam/check')
        .send({
          action: 'tasks:TransitionTask',
          resource: `srn:project/${projectId}/workflow/${workflowId}/task/task_1`,
          ...(context ? { context } : {}),
        });
    };

    test('answers on the transition context.keys names', async () => {
      const start = await check({ keys: { 'tasks:Transition': 'start' } });
      expect(start.status).toBe(200);
      expect(start.body.allowed).toBe(true);
      const close = await check({ keys: { 'tasks:Transition': 'close' } });
      expect(close.body.allowed).toBe(false);
    });

    test('an omitted key grants nothing conditioned on it', async () => {
      const res = await check(undefined);
      expect(res.status).toBe(200);
      expect(res.body.allowed).toBe(false);
    });

    test('400 for a key the action does not declare', async () => {
      const res = await check({ keys: { 'tasks:State': 'todo' } });
      expect(res.status).toBe(400);
    });
  });

  describe('POST /api/v1/triggers', () => {
    const createTrigger = (transition: string) => {
      seq += 1;
      return authenticatedTestClient(restrictedToken)
        .post('/api/v1/triggers')
        .send({
          project_id: projectId,
          name: `tck-trigger-${seq}`,
          type: 'manual',
          target_type: 'workflow',
          target_id: workflowId,
          input: {
            transition,
            from_state: 'todo',
            match: { 'metadata.implements': { var: 'data.url' } },
          },
          policy_ids: [restrictedPolicyId],
        });
    };

    test('403 for a firing of a transition the writer may not fire', async () => {
      const res = await createTrigger('close');
      expect(res.status).toBe(403);
    });

    test('201 for a firing of a transition the writer may fire', async () => {
      const res = await createTrigger('start');
      expect(res.status).toBe(201);
    });
  });
});
