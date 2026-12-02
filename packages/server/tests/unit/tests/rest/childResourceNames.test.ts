import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { authenticatedTestClient, loginAs, testClient } from '../../testClient';

/**
 * A run, task, firing, case or item is named under its parent
 * (`srn:project/<pid>/workflow/<wid>/task/<tid>`): a grant on one parent's
 * children reaches that parent's only, and a list across parents is judged on
 * the `*`-parent collection and narrowed row by row.
 */

type Statement = {
  effect: 'Allow' | 'Deny';
  action: string[];
  resource: string[];
};

let adminToken: string;
let projectId: string;
let users = 0;

const userWith = async (statement: Statement[]): Promise<string> => {
  users += 1;
  const username = `childnames${users}`;
  const created = await authenticatedTestClient(adminToken)
    .post('/api/v1/users')
    .send({ username, password: `${username}pass` });
  const policy = await authenticatedTestClient(adminToken)
    .post('/api/v1/policies')
    .send({ document: { statement } });
  expect(policy.status).toBe(201);
  await authenticatedTestClient(adminToken)
    .put(`/api/v1/users/${created.body.id}/policies`)
    .send({ policy_ids: [policy.body.id] });
  return loginAs(username, `${username}pass`);
};

const createWorkflow = async (name: string): Promise<string> => {
  const res = await authenticatedTestClient(adminToken)
    .post('/api/v1/workflows')
    .send({
      project_id: projectId,
      name,
      states: [
        { name: 'open', initial: true },
        { name: 'done', terminal: true },
      ],
      transitions: [{ name: 'finish', from: ['open'], to: 'done' }],
    });
  expect(res.status).toBe(201);
  return res.body.id as string;
};

const createTask = async (workflowId: string): Promise<string> => {
  const res = await authenticatedTestClient(adminToken)
    .post('/api/v1/tasks')
    .send({ project_id: projectId, workflow_id: workflowId, title: 'a task' });
  expect(res.status).toBe(201);
  return res.body.id as string;
};

const createOrchestration = async (name: string): Promise<string> => {
  const res = await authenticatedTestClient(adminToken)
    .post('/api/v1/orchestrations')
    .send({
      project_id: projectId,
      name,
      nodes: [
        {
          id: 'start',
          type: 'transform',
          expression: { var: '' },
          state_mapping: { 'state.result': { var: 'output.output' } },
        },
      ],
      edges: [],
      state_schema: {},
      input_schema: {},
    });
  expect(res.status).toBe(201);
  return res.body.id as string;
};

const startRun = async (orchestrationId: string): Promise<string> => {
  const res = await authenticatedTestClient(adminToken)
    .post('/api/v1/orchestration-runs')
    .send({ orchestration_id: orchestrationId, input: {}, wait: true });
  expect(res.status).toBe(201);
  return res.body.id as string;
};

const ids = (body: { data: { id: string }[] }): string[] => {
  return body.data
    .map((row) => {
      return row.id;
    })
    .sort();
};

beforeAll(async () => {
  const setup = await setupProjectWithUsers({
    prefix: 'childnames',
    policyActions: [],
  });
  adminToken = setup.adminToken;
  projectId = setup.projectId;
});

describe('tasks named under their workflow', () => {
  let w1: string;
  let w2: string;
  let t1: string;
  let t2: string;

  beforeAll(async () => {
    w1 = await createWorkflow('child-names-w1');
    w2 = await createWorkflow('child-names-w2');
    t1 = await createTask(w1);
    t2 = await createTask(w2);
  });

  test('a grant on one workflow’s tasks reaches that workflow’s tasks', async () => {
    const token = await userWith([
      {
        effect: 'Allow',
        action: ['tasks:GetTask'],
        resource: [`srn:project/${projectId}/workflow/${w1}/task/*`],
      },
    ]);
    const own = await authenticatedTestClient(token).get(`/api/v1/tasks/${t1}`);
    expect(own.status).toBe(200);
    expect(own.body.id).toBe(t1);

    const other = await authenticatedTestClient(token).get(
      `/api/v1/tasks/${t2}`
    );
    expect(other.status).toBe(403);
  });

  test('a grant on every workflow’s tasks lists every task', async () => {
    const token = await userWith([
      {
        effect: 'Allow',
        action: ['tasks:ListTasks'],
        resource: [`srn:project/${projectId}/workflow/*/task`],
      },
    ]);
    const res = await authenticatedTestClient(token).get(
      `/api/v1/tasks?project_id=${projectId}`
    );
    expect(res.status).toBe(200);
    expect(ids(res.body)).toEqual([t1, t2].sort());
  });

  test('a list across workflows drops the rows a Deny on one workflow refuses', async () => {
    const token = await userWith([
      {
        effect: 'Allow',
        action: ['tasks:ListTasks'],
        resource: [`srn:project/${projectId}/workflow/*/task`],
      },
      {
        effect: 'Deny',
        action: ['tasks:ListTasks'],
        resource: [`srn:project/${projectId}/workflow/${w2}`],
      },
    ]);
    const res = await authenticatedTestClient(token).get(
      `/api/v1/tasks?project_id=${projectId}`
    );
    expect(res.status).toBe(200);
    expect(ids(res.body)).toEqual([t1]);
  });

  test('a list across workflows is refused without the every-workflow collection', async () => {
    const token = await userWith([
      {
        effect: 'Allow',
        action: ['tasks:ListTasks'],
        resource: [`srn:project/${projectId}/workflow/${w1}/task`],
      },
    ]);
    const across = await authenticatedTestClient(token).get(
      `/api/v1/tasks?project_id=${projectId}`
    );
    expect(across.status).toBe(403);

    const one = await authenticatedTestClient(token).get(
      `/api/v1/tasks?project_id=${projectId}&workflow_id=${w1}`
    );
    expect(one.status).toBe(200);
    expect(ids(one.body)).toEqual([t1]);
  });

  test('an unauthenticated list is 401', async () => {
    const res = await testClient.get(`/api/v1/tasks?project_id=${projectId}`);
    expect(res.status).toBe(401);
  });
});

describe('orchestration runs named under their orchestration', () => {
  let o1: string;
  let o2: string;
  let r1: string;
  let r1b: string;
  let r2: string;

  beforeAll(async () => {
    o1 = await createOrchestration('child-names-o1');
    o2 = await createOrchestration('child-names-o2');
    r1 = await startRun(o1);
    r1b = await startRun(o1);
    r2 = await startRun(o2);
  });

  test('a grant on one run allows that run only', async () => {
    const token = await userWith([
      {
        effect: 'Allow',
        action: ['orchestrations:GetRun'],
        resource: [
          `srn:project/${projectId}/orchestration/${o1}/orchestration_run/${r1}`,
        ],
      },
    ]);
    const own = await authenticatedTestClient(token).get(
      `/api/v1/orchestration-runs/${r1}`
    );
    expect(own.status).toBe(200);
    expect(own.body.id).toBe(r1);

    for (const other of [r1b, r2]) {
      const res = await authenticatedTestClient(token).get(
        `/api/v1/orchestration-runs/${other}`
      );
      expect(res.status).toBe(404);
    }
  });

  test('a list across orchestrations shows the rows evaluation allows', async () => {
    const token = await userWith([
      {
        effect: 'Allow',
        action: ['orchestrations:ListRuns'],
        resource: [
          `srn:project/${projectId}/orchestration/*/orchestration_run`,
        ],
      },
      {
        effect: 'Deny',
        action: ['orchestrations:ListRuns'],
        resource: [`srn:project/${projectId}/orchestration/${o2}`],
      },
    ]);
    const res = await authenticatedTestClient(token).get(
      `/api/v1/orchestration-runs?project_id=${projectId}`
    );
    expect(res.status).toBe(200);
    expect(ids(res.body)).toEqual([r1, r1b].sort());
  });
});
