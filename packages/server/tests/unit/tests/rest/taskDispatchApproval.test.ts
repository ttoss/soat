import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { db } from 'src/db';
import { flushTaskAutomations } from 'src/lib/tasks';
import { reconcileOrphanedDispatches } from 'src/lib/tasksScheduler';

import { approvalAnswer } from '../../fixtures/approvalDecisions';
import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { pollGet, pollUntil } from '../../fixtures/poll';
import { authenticatedTestClient } from '../../testClient';

// A task whose `on_enter` orchestration parks on a class-C guardrail waits in
// its state for the approval, then routes on the run's final state.

describe('Task orchestration dispatch held for approval', () => {
  let userToken: string;
  let projectId: string;
  let toolServer: http.Server;
  let toolCalls = 0;
  let workflowId: string;
  let previousGrace: string | undefined;

  const api = () => {
    return authenticatedTestClient(userToken);
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'taskapproval',
      policyActions: [
        'tools:CallTool',
        'tools:CreateTool',
        'guardrails:CreateGuardrail',
        'orchestrations:CreateOrchestration',
        'orchestrations:GetRun',
        'orchestrations:StartRun',
        'orchestrations:CancelRun',
        'workflows:CreateWorkflow',
        'tasks:CreateTask',
        'tasks:GetTask',
        'tasks:TransitionTask',
        'deciders:GetDecision',
        'deciders:AnswerDecision',
      ],
    });
    userToken = setup.userToken;
    projectId = setup.projectId;

    // The held tool is an outbound HTTP call; a local server stands in for it.
    toolServer = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        toolCalls += 1;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: true }));
      });
    });
    await new Promise<void>((resolve) => {
      toolServer.listen(0, '127.0.0.1', resolve);
    });
    const { port } = toolServer.address() as AddressInfo;

    const guardrailId = (
      await api()
        .post('/api/v1/guardrails')
        .send({
          project_id: projectId,
          name: 'Needs approval',
          document: { class: 'C' },
        })
    ).body.id;
    const toolId = (
      await api()
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'Held tool',
          type: 'http',
          execute: { url: `http://127.0.0.1:${port}/act`, method: 'POST' },
          guardrail_ids: [guardrailId],
        })
    ).body.id;
    const orchestration = await api()
      .post('/api/v1/orchestrations')
      .send({
        project_id: projectId,
        name: 'Held pipeline',
        nodes: [
          {
            id: 'act',
            type: 'tool',
            tool_id: toolId,
            input_mapping: {},
            state_mapping: { 'state.acted': { var: 'output.ok' } },
          },
        ],
        edges: [],
      });
    expect(orchestration.status).toBe(201);

    const workflow = await api()
      .post('/api/v1/workflows')
      .send({
        project_id: projectId,
        name: 'Held dispatch',
        states: [
          { name: 'idle', initial: true, kind: 'human' },
          {
            name: 'working',
            on_enter: {
              dispatch: {
                kind: 'orchestration',
                orchestration_id: orchestration.body.id,
              },
              on_complete: [
                {
                  when: { '==': [{ var: 'result.acted' }, true] },
                  transition: 'to_done',
                },
                { when: true, transition: 'to_unacted' },
              ],
              on_failure: 'to_failed',
            },
          },
          { name: 'done', terminal: true },
          { name: 'unacted', terminal: true },
          { name: 'failed', terminal: true },
        ],
        transitions: [
          { name: 'to_working', from: ['idle'], to: 'working' },
          { name: 'to_done', from: ['working'], to: 'done' },
          { name: 'to_unacted', from: ['working'], to: 'unacted' },
          { name: 'to_failed', from: ['working'], to: 'failed' },
        ],
      });
    expect(workflow.status).toBe(201);
    workflowId = workflow.body.id;

    // The approval's outcome is routed by the reconciler; a zero grace window
    // makes a task eligible as soon as its run settles.
    previousGrace = process.env.TASKS_DISPATCH_RECONCILE_GRACE_MS;
    process.env.TASKS_DISPATCH_RECONCILE_GRACE_MS = '0';
  });

  afterAll(async () => {
    if (previousGrace === undefined) {
      delete process.env.TASKS_DISPATCH_RECONCILE_GRACE_MS;
    } else {
      process.env.TASKS_DISPATCH_RECONCILE_GRACE_MS = previousGrace;
    }
    await new Promise<void>((resolve) => {
      toolServer.close(() => {
        resolve();
      });
    });
  });

  // The reconciler routes a claimed task in the background, after its sweep
  // returns.
  const routedTask = (args: { taskId: string; state: string }) => {
    return pollGet({
      token: userToken,
      path: `/api/v1/tasks/${args.taskId}`,
      select: (body) => {
        return body;
      },
      predicate: (task) => {
        return task.state === args.state;
      },
    });
  };

  const readTask = async (taskId: string) => {
    const res = await api().get(`/api/v1/tasks/${taskId}`);
    expect(res.status).toBe(200);
    return res.body;
  };

  /** Moves a fresh task into `working` and waits for its run to park. */
  const parkedTask = async (): Promise<{
    taskId: string;
    runId: string;
    approvalId: string;
  }> => {
    const created = await api().post('/api/v1/tasks').send({
      project_id: projectId,
      workflow_id: workflowId,
      title: 'held for approval',
      payload: {},
    });
    expect(created.status).toBe(201);
    const taskId = created.body.id;

    const moved = await api()
      .post(`/api/v1/tasks/${taskId}/transitions`)
      .send({ transition: 'to_working' });
    expect(moved.status).toBe(200);

    const dispatching = await pollGet({
      token: userToken,
      path: `/api/v1/tasks/${taskId}`,
      select: (body) => {
        return body;
      },
      predicate: (task) => {
        const dispatch = task.active_dispatch as { id?: unknown } | null;
        return typeof dispatch?.id === 'string';
      },
    });
    const runId = (dispatching.active_dispatch as { id: string }).id;

    const run = await pollGet({
      token: userToken,
      path: `/api/v1/orchestration-runs/${runId}`,
      select: (body) => {
        return body;
      },
      predicate: (body) => {
        return body.status === 'awaiting_input';
      },
    });
    await flushTaskAutomations();

    return {
      taskId,
      runId,
      approvalId: (run.required_action as { decision_id: string }).decision_id,
    };
  };

  test('the task stays in its state while the run awaits the approval', async () => {
    const callsBefore = toolCalls;
    const { taskId } = await parkedTask();

    expect(await reconcileOrphanedDispatches()).toBe(0);

    const task = await readTask(taskId);
    expect(task.state).toBe('working');
    expect(task.automation_status).toBe('running');
    expect(task.active_dispatch).toMatchObject({
      kind: 'orchestration_run',
      status: 'running',
    });
    expect(toolCalls).toBe(callsBefore);
  });

  test("approving the held call routes on_complete with the completed run's state", async () => {
    const { taskId, runId, approvalId } = await parkedTask();

    const approved = await api()
      .post(`/api/v1/decisions/${approvalId}/answer`)
      .send(approvalAnswer({ approved: true }));
    expect(approved.status).toBe(200);
    await pollUntil({
      read: () => {
        return db.OrchestrationRun.findOne({ where: { publicId: runId } });
      },
      done: (row) => {
        return row?.status === 'completed';
      },
    });

    expect(await reconcileOrphanedDispatches()).toBe(1);

    const task = await routedTask({ taskId, state: 'done' });
    expect(task.last_result).toMatchObject({ acted: true });

    const history = (await api().get(`/api/v1/tasks/${taskId}/history`)).body
      .data as { transition: string | null; orchestration_run_id: string }[];
    const routed = history.find((row) => {
      return row.transition === 'to_done';
    });
    expect(routed?.orchestration_run_id).toBe(runId);
  });

  test('rejecting the held call routes on_failure', async () => {
    const callsBefore = toolCalls;
    const { taskId, runId, approvalId } = await parkedTask();

    const rejected = await api()
      .post(`/api/v1/decisions/${approvalId}/answer`)
      .send(approvalAnswer({ approved: false, reason: 'Not allowed' }));
    expect(rejected.status).toBe(200);
    // No `rejected` edge handles the refusal, so the run fails on it.
    const settled = await pollUntil({
      read: () => {
        return db.OrchestrationRun.findOne({ where: { publicId: runId } });
      },
      done: (row) => {
        return row?.status !== 'awaiting_input';
      },
    });
    expect(settled?.status).toBe('failed');

    expect(await reconcileOrphanedDispatches()).toBe(1);

    const task = await routedTask({ taskId, state: 'failed' });
    expect(task.state).toBe('failed');
    expect(toolCalls).toBe(callsBefore);

    const history = (await api().get(`/api/v1/tasks/${taskId}/history`)).body
      .data as { transition: string | null; orchestration_run_id: string }[];
    const routed = history.find((row) => {
      return row.transition === 'to_failed';
    });
    expect(routed?.orchestration_run_id).toBe(runId);
  });

  test('a held run that ends failed routes on_failure', async () => {
    const { taskId, runId } = await parkedTask();

    const cancelled = await api()
      .post(`/api/v1/orchestration-runs/${runId}/cancel`)
      .send({});
    expect(cancelled.status).toBe(200);

    expect(await reconcileOrphanedDispatches()).toBe(1);

    const task = await routedTask({ taskId, state: 'failed' });
    expect(task.automation_status).toBeNull();
  });
});
