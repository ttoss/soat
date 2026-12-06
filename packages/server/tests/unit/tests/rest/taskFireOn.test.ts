import { eventBus, type NaturaliEngineEvent } from 'src/lib/eventBus';
import { flushTaskAutomations } from 'src/lib/tasks';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { authenticatedTestClient, loginAs } from '../../testClient';

/**
 * A transition marked `fire_on` fires itself, as `automation`, when its task
 * is unblocked (its last open dependency goes) or unheld (its last open
 * dependent goes).
 */

const BOARD = {
  states: [
    { name: 'waiting', initial: true },
    { name: 'ready' },
    { name: 'done', terminal: true },
    { name: 'dropped', terminal: true },
  ],
  transitions: [
    {
      name: 'reach',
      from: ['waiting'],
      to: 'ready',
      fire_on: 'unblocked',
      guard: { '!': { var: 'task.payload.stay' } },
    },
    { name: 'close', from: ['waiting', 'ready'], to: 'done' },
    { name: 'drop', from: ['waiting'], to: 'dropped', fire_on: 'unheld' },
  ],
};

const CHAIN = {
  states: [
    { name: 'todo', initial: true },
    { name: 'done', terminal: true },
  ],
  transitions: [
    { name: 'finish', from: ['todo'], to: 'done', fire_on: 'unblocked' },
  ],
};

type HistoryRow = {
  transition: string | null;
  principal_type: string;
  principal_id: string | null;
  unblocking_task: { task_id: string; state: string } | null;
  unholding_task: { task_id: string; state: string } | null;
};

describe('Workflow transitions fired on a dependency moment', () => {
  let adminToken: string;
  let userToken: string;
  let projectId: string;
  let boardId: string;
  let chainId: string;
  let closeOnlyToken: string;

  const asUser = () => {
    return authenticatedTestClient(userToken);
  };

  const createWorkflow = async (
    name: string,
    body: { states: unknown[]; transitions: unknown[] }
  ) => {
    return asUser()
      .post('/api/v1/workflows')
      .send({ project_id: projectId, name, ...body });
  };

  const createTask = async (
    workflowId: string,
    payload?: Record<string, unknown>
  ): Promise<string> => {
    const res = await asUser()
      .post('/api/v1/tasks')
      .send({
        project_id: projectId,
        workflow_id: workflowId,
        title: 't',
        ...(payload ? { payload } : {}),
      });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const dependOn = async (taskId: string, dependsOnTaskId: string) => {
    const res = await asUser()
      .post(`/api/v1/tasks/${taskId}/dependencies`)
      .send({ depends_on_task_id: dependsOnTaskId });
    expect(res.status).toBe(201);
  };

  const fire = (taskId: string, transition: string, token = userToken) => {
    return authenticatedTestClient(token)
      .post(`/api/v1/tasks/${taskId}/transitions`)
      .send({ transition });
  };

  const readTask = async (taskId: string) => {
    const res = await asUser().get(`/api/v1/tasks/${taskId}`);
    expect(res.status).toBe(200);
    return res.body as {
      state: string;
      automation_chain_depth: number;
    };
  };

  const lastMove = async (taskId: string): Promise<HistoryRow> => {
    const res = await asUser().get(`/api/v1/tasks/${taskId}/history`);
    expect(res.status).toBe(200);
    const rows = res.body.data as HistoryRow[];
    return rows[rows.length - 1];
  };

  /** The events of `types` about `taskId` that `action` emits. */
  const eventsDuring = async (args: {
    taskId: string;
    types: string[];
    action: () => Promise<unknown>;
  }): Promise<NaturaliEngineEvent[]> => {
    const seen: NaturaliEngineEvent[] = [];
    const handler = (event: NaturaliEngineEvent) => {
      if (event.resourceId === args.taskId && args.types.includes(event.type)) {
        seen.push(event);
      }
    };
    eventBus.on('naturali-engine:event', handler);
    try {
      await args.action();
    } finally {
      eventBus.off('naturali-engine:event', handler);
    }
    return seen;
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'taskfireon',
      policyActions: [
        'workflows:CreateWorkflow',
        'tasks:CreateTask',
        'tasks:GetTask',
        'tasks:ListTasks',
        'tasks:TransitionTask',
        'tasks:DeleteTask',
        'tasks:UpdateTaskDependencies',
      ],
    });
    adminToken = setup.adminToken;
    userToken = setup.userToken;
    projectId = setup.projectId;

    const board = await createWorkflow('fire-on board', BOARD);
    expect(board.status).toBe(201);
    boardId = board.body.id;
    const chain = await createWorkflow('fire-on chain', CHAIN);
    expect(chain.status).toBe(201);
    chainId = chain.body.id;

    const policy = await authenticatedTestClient(adminToken)
      .post('/api/v1/policies')
      .send({
        document: {
          statement: [
            { effect: 'Allow', action: ['tasks:GetTask'] },
            {
              effect: 'Allow',
              action: ['tasks:TransitionTask'],
              condition: { StringEquals: { 'tasks:Transition': 'close' } },
            },
          ],
        },
      });
    expect(policy.status).toBe(201);
    const user = await authenticatedTestClient(adminToken)
      .post('/api/v1/users')
      .send({ username: 'fireon-closer', password: 'fireon-closer-pass' });
    expect(user.status).toBe(201);
    await authenticatedTestClient(adminToken)
      .put(`/api/v1/users/${user.body.id}/policies`)
      .send({ policy_ids: [policy.body.id] });
    closeOnlyToken = await loginAs('fireon-closer', 'fireon-closer-pass');
  });

  afterEach(async () => {
    await flushTaskAutomations();
  });

  describe('POST /api/v1/workflows', () => {
    test('refuses fire_on with requires_approval', async () => {
      const res = await createWorkflow('fire-on approval', {
        states: CHAIN.states,
        transitions: [
          {
            name: 'finish',
            from: ['todo'],
            to: 'done',
            fire_on: 'unblocked',
            requires_approval: true,
          },
        ],
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('WORKFLOW_VALIDATION_FAILED');
      expect(res.body.error.meta.problems).toEqual([
        expect.objectContaining({
          code: 'FIELD_NOT_ALLOWED',
          path: 'transitions[0].fire_on',
        }),
      ]);
    });

    test('refuses two transitions with one fire_on sharing a from state', async () => {
      const res = await createWorkflow('fire-on ambiguous', {
        states: CHAIN.states,
        transitions: [
          { name: 'a', from: ['todo'], to: 'done', fire_on: 'unheld' },
          { name: 'b', from: ['todo'], to: 'done', fire_on: 'unheld' },
        ],
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('WORKFLOW_VALIDATION_FAILED');
      expect(res.body.error.meta.problems).toEqual([
        expect.objectContaining({
          code: 'AMBIGUOUS_FIRE_ON',
          path: 'transitions[1].fire_on',
        }),
      ]);
    });

    test('accepts one transition per fire_on value from a state', async () => {
      const res = await createWorkflow('fire-on both', {
        states: CHAIN.states,
        transitions: [
          { name: 'a', from: ['todo'], to: 'done', fire_on: 'unblocked' },
          { name: 'b', from: ['todo'], to: 'done', fire_on: 'unheld' },
        ],
      });
      expect(res.status).toBe(201);
      expect(res.body.transitions[0].fire_on).toBe('unblocked');
    });

    test('refuses an unknown fire_on value', async () => {
      const res = await createWorkflow('fire-on unknown', {
        states: CHAIN.states,
        transitions: [
          { name: 'a', from: ['todo'], to: 'done', fire_on: 'closed' },
        ],
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(JSON.stringify(res.body.error)).toContain('fire_on');
    });
  });

  describe('fire_on: unblocked', () => {
    test('a caller allowed only to close the dependency frees and moves its dependent', async () => {
      const blocker = await createTask(boardId);
      const waiting = await createTask(boardId);
      await dependOn(waiting, blocker);

      const closed = await fire(blocker, 'close', closeOnlyToken);
      expect(closed.status).toBe(200);
      expect(closed.body.state).toBe('done');

      expect((await readTask(waiting)).state).toBe('ready');
      expect(await lastMove(waiting)).toMatchObject({
        transition: 'reach',
        principal_type: 'automation',
        principal_id: null,
        unblocking_task: { task_id: blocker, state: 'done' },
        unholding_task: null,
      });
    });

    test('cascades through nested dependencies, each hop deeper in the chain', async () => {
      const a = await createTask(chainId);
      const b = await createTask(chainId);
      const c = await createTask(chainId);
      await dependOn(b, a);
      await dependOn(c, b);

      expect((await fire(a, 'finish')).status).toBe(200);

      expect(await readTask(b)).toMatchObject({
        state: 'done',
        automation_chain_depth: 1,
      });
      expect(await readTask(c)).toMatchObject({
        state: 'done',
        automation_chain_depth: 2,
      });
      expect((await lastMove(c)).unblocking_task).toEqual({
        task_id: b,
        state: 'done',
      });
    });

    test('a refused guard leaves the task and emits no move', async () => {
      const blocker = await createTask(boardId);
      const waiting = await createTask(boardId, { stay: true });
      await dependOn(waiting, blocker);

      const events = await eventsDuring({
        taskId: waiting,
        types: [
          'tasks.unblocked',
          'tasks.transitioned',
          'tasks.automation_rejected',
        ],
        action: async () => {
          expect((await fire(blocker, 'close')).status).toBe(200);
        },
      });

      expect(
        events.map((e) => {
          return e.type;
        })
      ).toEqual(['tasks.unblocked']);
      expect((await readTask(waiting)).state).toBe('waiting');
    });

    test('the chain limit refuses the hop past it with tasks.automation_rejected', async () => {
      const a = await createTask(chainId);
      const b = await createTask(chainId);
      const c = await createTask(chainId);
      await dependOn(b, a);
      await dependOn(c, b);

      const previous = process.env.TASK_AUTOMATION_CHAIN_LIMIT;
      process.env.TASK_AUTOMATION_CHAIN_LIMIT = '1';
      try {
        const events = await eventsDuring({
          taskId: c,
          types: ['tasks.automation_rejected'],
          action: async () => {
            expect((await fire(a, 'finish')).status).toBe(200);
          },
        });
        expect(events).toHaveLength(1);
        expect(events[0].data).toMatchObject({
          transition: 'finish',
          error_code: 'TASK_AUTOMATION_CHAIN_LIMIT',
          unblocked_by: { task_id: b, state: 'done' },
        });
      } finally {
        if (previous === undefined) {
          delete process.env.TASK_AUTOMATION_CHAIN_LIMIT;
        } else {
          process.env.TASK_AUTOMATION_CHAIN_LIMIT = previous;
        }
      }

      expect((await readTask(b)).state).toBe('done');
      expect((await readTask(c)).state).toBe('todo');
    });
  });

  describe('fire_on: unheld', () => {
    test('closing the last dependent fires it', async () => {
      const held = await createTask(boardId);
      const dependent = await createTask(boardId);
      await dependOn(dependent, held);

      const events = await eventsDuring({
        taskId: held,
        types: ['tasks.unheld'],
        action: async () => {
          expect((await fire(dependent, 'close')).status).toBe(200);
        },
      });

      expect(events).toHaveLength(1);
      expect(events[0].data).toMatchObject({
        unheld_by: { task_id: dependent, state: 'done' },
      });
      expect((await readTask(held)).state).toBe('dropped');
      expect(await lastMove(held)).toMatchObject({
        transition: 'drop',
        principal_type: 'automation',
        unholding_task: { task_id: dependent, state: 'done' },
        unblocking_task: null,
      });
    });

    test('closing one of two dependents does not fire it', async () => {
      const held = await createTask(boardId);
      const first = await createTask(boardId);
      const second = await createTask(boardId);
      await dependOn(first, held);
      await dependOn(second, held);

      expect((await fire(first, 'close')).status).toBe(200);
      expect((await readTask(held)).state).toBe('waiting');

      expect((await fire(second, 'close')).status).toBe(200);
      expect((await readTask(held)).state).toBe('dropped');
    });

    test('closing a dependent fires every task it was the last to hold', async () => {
      const first = await createTask(boardId);
      const second = await createTask(boardId);
      const dependent = await createTask(boardId);
      await dependOn(dependent, first);
      await dependOn(dependent, second);

      expect((await fire(dependent, 'close')).status).toBe(200);

      for (const held of [first, second]) {
        expect((await readTask(held)).state).toBe('dropped');
        expect((await lastMove(held)).unholding_task).toEqual({
          task_id: dependent,
          state: 'done',
        });
      }
    });

    test('removing the last dependency edge fires it', async () => {
      const held = await createTask(boardId);
      const dependent = await createTask(boardId);
      await dependOn(dependent, held);

      const res = await asUser().delete(
        `/api/v1/tasks/${dependent}/dependencies/${held}`
      );
      expect(res.status).toBe(204);

      expect((await readTask(held)).state).toBe('dropped');
      expect((await lastMove(held)).unholding_task).toEqual({
        task_id: dependent,
        state: 'waiting',
      });
    });

    test('deleting the last dependent fires it', async () => {
      const held = await createTask(boardId);
      const dependent = await createTask(boardId);
      await dependOn(dependent, held);

      const res = await asUser().delete(`/api/v1/tasks/${dependent}`);
      expect(res.status).toBe(204);

      expect((await readTask(held)).state).toBe('dropped');
    });

    test('a task never depended on never fires', async () => {
      const alone = await createTask(boardId);
      const other = await createTask(boardId);

      expect((await fire(other, 'close')).status).toBe(200);
      expect((await readTask(alone)).state).toBe('waiting');
    });
  });

  describe('GET /api/v1/tasks/:task_id/transitions', () => {
    test('returns each transition fire_on', async () => {
      const taskId = await createTask(boardId);
      const res = await asUser().get(`/api/v1/tasks/${taskId}/transitions`);
      expect(res.status).toBe(200);
      const fireOn = Object.fromEntries(
        (res.body.data as { name: string; fire_on: string | null }[]).map(
          (row) => {
            return [row.name, row.fire_on];
          }
        )
      );
      expect(fireOn).toEqual({
        reach: 'unblocked',
        close: null,
        drop: 'unheld',
      });
    });
  });
});
