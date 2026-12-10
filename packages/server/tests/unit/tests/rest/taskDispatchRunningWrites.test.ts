import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { db } from 'src/db';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { pollGet } from '../../fixtures/poll';
import { authenticatedTestClient } from '../../testClient';

// A trigger on `tasks` records every `active_dispatch` a write leaves, so a
// value that a concurrent read could observe is asserted whatever the timing.
const RECORD_WRITES_SQL = `
  CREATE TABLE IF NOT EXISTS task_dispatch_writes (
    task_public_id text NOT NULL,
    automation_status text,
    active_dispatch jsonb
  );
  CREATE OR REPLACE FUNCTION record_task_dispatch_write() RETURNS trigger AS $$
  BEGIN
    INSERT INTO task_dispatch_writes
      VALUES (NEW.public_id, NEW.automation_status, NEW.active_dispatch::jsonb);
    RETURN NEW;
  END;
  $$ LANGUAGE plpgsql;
  DROP TRIGGER IF EXISTS record_task_dispatch_write ON tasks;
  CREATE TRIGGER record_task_dispatch_write
    AFTER INSERT OR UPDATE ON tasks
    FOR EACH ROW EXECUTE FUNCTION record_task_dispatch_write();
`;

type DispatchWrite = {
  automation_status: string | null;
  active_dispatch: Record<string, unknown> | null;
};

describe('task dispatch running state', () => {
  let adminToken: string;
  let userToken: string;
  let projectId: string;
  let toolServer: http.Server;
  let toolServerUrl: string;

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'dispatch-running',
      policyActions: [
        'tools:CallTool',
        'tools:CreateTool',
        'workflows:CreateWorkflow',
        'tasks:CreateTask',
        'tasks:GetTask',
        'tasks:TransitionTask',
      ],
    });
    adminToken = setup.adminToken;
    userToken = setup.userToken;
    projectId = setup.projectId;

    toolServer = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: true }));
      });
    });
    await new Promise<void>((resolve) => {
      toolServer.listen(0, '127.0.0.1', resolve);
    });
    const { port } = toolServer.address() as AddressInfo;
    toolServerUrl = `http://127.0.0.1:${port}`;

    await db.sequelize.query(RECORD_WRITES_SQL);
  });

  afterAll(async () => {
    await db.sequelize.query(
      'DROP TRIGGER IF EXISTS record_task_dispatch_write ON tasks;'
    );
    await new Promise<void>((resolve) => {
      toolServer.close(() => {
        resolve();
      });
    });
  });

  const runToolTask = async (): Promise<string> => {
    const tool = await authenticatedTestClient(adminToken)
      .post('/api/v1/tools')
      .send({
        project_id: projectId,
        name: `charge-${Math.random().toString(36).slice(2)}`,
        type: 'http',
        execute: { url: `${toolServerUrl}/charge`, method: 'POST' },
      });
    expect(tool.status).toBe(201);
    const wf = await authenticatedTestClient(userToken)
      .post('/api/v1/workflows')
      .send({
        project_id: projectId,
        name: `charge-${Math.random().toString(36).slice(2)}`,
        states: [
          {
            name: 'calling',
            initial: true,
            on_enter: {
              dispatch: { kind: 'tool', tool_id: tool.body.id },
              on_complete: [{ when: true, transition: 'to_done' }],
            },
          },
          { name: 'done', terminal: true },
        ],
        transitions: [{ name: 'to_done', from: ['calling'], to: 'done' }],
      });
    expect(wf.status).toBe(201);
    const task = await authenticatedTestClient(userToken)
      .post('/api/v1/tasks')
      .send({
        project_id: projectId,
        workflow_id: wf.body.id,
        title: 'pay',
        payload: {},
      });
    expect(task.status).toBe(201);
    const taskId = task.body.id as string;
    await pollGet({
      token: userToken,
      path: `/api/v1/tasks/${taskId}`,
      select: (body) => {
        return body;
      },
      predicate: (t) => {
        return t.state === 'done';
      },
    });
    return taskId;
  };

  describe('POST /api/v1/tasks', () => {
    test('every write of a running tool call carries started_at', async () => {
      const taskId = await runToolTask();
      const [writes] = (await db.sequelize.query(
        'SELECT automation_status, active_dispatch FROM task_dispatch_writes WHERE task_public_id = :taskId',
        { replacements: { taskId } }
      )) as [DispatchWrite[], unknown];

      const running = writes.filter((w) => {
        return (
          w.automation_status === 'running' ||
          w.active_dispatch?.status === 'running'
        );
      });
      expect(running.length).toBeGreaterThan(0);
      for (const write of running) {
        expect(write.automation_status).toBe('running');
        expect(write.active_dispatch).toMatchObject({
          kind: 'tool_call',
          status: 'running',
          started_at: expect.any(String),
        });
      }
    });
  });
});
