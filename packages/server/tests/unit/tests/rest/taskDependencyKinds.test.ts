import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { authenticatedTestClient } from '../../testClient';

let userToken: string;
let projectId: string;
let workflowId: string;

/**
 * `start` waits only on a `prerequisite`; `close` on any open dependency;
 * `cut` (a release's start) until every `effect` dependent is `validating`.
 */
const createWorkflow = async () => {
  const res = await authenticatedTestClient(userToken)
    .post('/api/v1/workflows')
    .send({
      project_id: projectId,
      name: 'dependency kinds board',
      states: [
        { name: 'ready', initial: true },
        { name: 'in_progress' },
        { name: 'validating' },
        { name: 'done', terminal: true },
      ],
      transitions: [
        {
          name: 'start',
          from: ['ready'],
          to: 'in_progress',
          guard: {
            '!': {
              in: ['prerequisite', { var: 'task.readiness.blocked_by_kinds' }],
            },
          },
        },
        {
          name: 'cut',
          from: ['ready'],
          to: 'in_progress',
          guard: {
            none: [
              { var: 'task.readiness.dependent_states.effect' },
              { '!': { in: [{ var: '' }, ['validating']] } },
            ],
          },
        },
        { name: 'deliver', from: ['in_progress'], to: 'validating' },
        {
          name: 'close',
          from: ['ready', 'in_progress', 'validating'],
          to: 'done',
          guard: { '!': { var: 'task.readiness.blocked' } },
        },
      ],
    });
  expect(res.status).toBe(201);
  return res.body.id as string;
};

const createTask = async (title: string) => {
  const res = await authenticatedTestClient(userToken)
    .post('/api/v1/tasks')
    .send({ project_id: projectId, workflow_id: workflowId, title });
  expect(res.status).toBe(201);
  return res.body.id as string;
};

const addDependency = (args: {
  taskId: string;
  dependsOnTaskId: string;
  kind?: string;
}) => {
  return authenticatedTestClient(userToken)
    .post(`/api/v1/tasks/${args.taskId}/dependencies`)
    .send({ depends_on_task_id: args.dependsOnTaskId, kind: args.kind });
};

const readiness = async (taskId: string) => {
  const res = await authenticatedTestClient(userToken).get(
    `/api/v1/tasks/${taskId}`
  );
  expect(res.status).toBe(200);
  return res.body.readiness;
};

const fire = (taskId: string, transition: string) => {
  return authenticatedTestClient(userToken)
    .post(`/api/v1/tasks/${taskId}/transitions`)
    .send({ transition });
};

beforeAll(async () => {
  const setup = await setupProjectWithUsers({
    prefix: 'taskdepkinds',
    policyActions: [
      'workflows:CreateWorkflow',
      'tasks:CreateTask',
      'tasks:GetTask',
      'tasks:ListTasks',
      'tasks:TransitionTask',
      'tasks:UpdateTaskDependencies',
    ],
  });
  userToken = setup.userToken;
  projectId = setup.projectId;
  workflowId = await createWorkflow();
});

describe('POST /api/v1/tasks/:task_id/dependencies kind', () => {
  test('a kind given is read back on the add, the list and the graph', async () => {
    const release = await createTask('release');
    const task = await createTask('ships in it');

    const res = await addDependency({
      taskId: task,
      dependsOnTaskId: release,
      kind: 'effect',
    });
    expect(res.status).toBe(201);
    expect(res.body.kind).toBe('effect');

    const list = await authenticatedTestClient(userToken).get(
      `/api/v1/tasks/${task}/dependencies`
    );
    expect(list.status).toBe(200);
    expect(list.body.data[0].kind).toBe('effect');

    const graph = await authenticatedTestClient(userToken).get(
      `/api/v1/tasks/graph?project_id=${projectId}`
    );
    expect(graph.status).toBe(200);
    const edge = graph.body.data.edges.find((e: { task_id: string }) => {
      return e.task_id === task;
    });
    expect(edge.kind).toBe('effect');
  });

  test('a kind omitted is the default kind', async () => {
    const blocker = await createTask('blocker');
    const task = await createTask('waits');

    const res = await addDependency({ taskId: task, dependsOnTaskId: blocker });

    expect(res.status).toBe(201);
    expect(res.body.kind).toBe('default');
  });

  test('adding the pair again with another kind answers the existing one unchanged', async () => {
    const blocker = await createTask('blocker');
    const task = await createTask('waits');
    expect(
      (
        await addDependency({
          taskId: task,
          dependsOnTaskId: blocker,
          kind: 'effect',
        })
      ).status
    ).toBe(201);

    const again = await addDependency({
      taskId: task,
      dependsOnTaskId: blocker,
      kind: 'prerequisite',
    });

    expect(again.status).toBe(200);
    expect(again.body.kind).toBe('effect');
  });

  test('a kind outside the pattern is 400', async () => {
    const blocker = await createTask('blocker');
    const task = await createTask('waits');

    const res = await addDependency({
      taskId: task,
      dependsOnTaskId: blocker,
      kind: 'Not-A-Kind',
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });
});

describe('readiness by kind', () => {
  test('lists the blocking kinds and the dependents states per kind', async () => {
    const release = await createTask('release');
    const decision = await createTask('decision');
    const task = await createTask('waits on both');
    for (const [dependsOnTaskId, kind] of [
      [release, 'effect'],
      [decision, 'prerequisite'],
    ]) {
      expect(
        (await addDependency({ taskId: task, dependsOnTaskId, kind })).status
      ).toBe(201);
    }

    const waiting = await readiness(task);
    expect(waiting.blocked).toBe(true);
    expect(waiting.blocked_by_kinds).toEqual(['effect', 'prerequisite']);
    expect(
      waiting.blocked_by.map((b: { dependency_kind: string }) => {
        return b.dependency_kind;
      })
    ).toEqual(['effect', 'prerequisite']);
    expect((await readiness(release)).dependent_states).toEqual({
      effect: ['ready'],
    });
  });
});

describe('guards read readiness by kind', () => {
  test('an open effect dependency lets the task start but not close', async () => {
    const release = await createTask('release');
    const task = await createTask('ships in it');
    expect(
      (
        await addDependency({
          taskId: task,
          dependsOnTaskId: release,
          kind: 'effect',
        })
      ).status
    ).toBe(201);

    expect((await fire(task, 'start')).status).toBe(200);
    expect((await fire(task, 'deliver')).status).toBe(200);
    const refused = await fire(task, 'close');
    expect(refused.status).toBe(400);
    expect(refused.body.error.code).toBe('TASK_GUARD_REJECTED');

    expect((await fire(release, 'close')).status).toBe(200);
    expect((await fire(task, 'close')).status).toBe(200);
  });

  test('an open prerequisite refuses start', async () => {
    const decision = await createTask('decision');
    const task = await createTask('needs the decision');
    expect(
      (
        await addDependency({
          taskId: task,
          dependsOnTaskId: decision,
          kind: 'prerequisite',
        })
      ).status
    ).toBe(201);

    const refused = await fire(task, 'start');
    expect(refused.status).toBe(400);
    expect(refused.body.error.code).toBe('TASK_GUARD_REJECTED');

    expect((await fire(decision, 'close')).status).toBe(200);
    expect((await fire(task, 'start')).status).toBe(200);
  });

  test('a release is cut only once every effect dependent is validating', async () => {
    const release = await createTask('release');
    const shipped = await createTask('shipped');
    const other = await createTask('also shipped');
    for (const taskId of [shipped, other]) {
      expect(
        (
          await addDependency({
            taskId,
            dependsOnTaskId: release,
            kind: 'effect',
          })
        ).status
      ).toBe(201);
    }
    expect((await fire(shipped, 'start')).status).toBe(200);
    expect((await fire(shipped, 'deliver')).status).toBe(200);

    const refused = await fire(release, 'cut');
    expect(refused.status).toBe(400);
    expect(refused.body.error.code).toBe('TASK_GUARD_REJECTED');

    expect((await fire(other, 'start')).status).toBe(200);
    expect((await fire(other, 'deliver')).status).toBe(200);
    expect((await fire(release, 'cut')).status).toBe(200);
  });

  test('a dependent of another kind does not hold the cut', async () => {
    const release = await createTask('release');
    const follower = await createTask('follows');
    expect(
      (
        await addDependency({
          taskId: follower,
          dependsOnTaskId: release,
          kind: 'prerequisite',
        })
      ).status
    ).toBe(201);

    expect((await fire(release, 'cut')).status).toBe(200);
  });
});
