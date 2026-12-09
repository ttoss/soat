import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { db } from 'src/db';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { authenticatedTestClient } from '../../testClient';

// A local HTTP server stands in for the tool's target: the network hop is the
// only thing not run for real.
describe('orchestration tool node: on_interrupted', () => {
  let adminToken: string;
  let userToken: string;
  let projectId: string;
  let toolId: string;
  let toolServer: http.Server;
  let keys: Array<string | undefined>;

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'orch-interrupt',
      policyActions: [
        'tools:CallTool',
        'orchestrations:CreateOrchestration',
        'orchestrations:StartRun',
        'orchestrations:GetRun',
        'orchestrations:SubmitHumanInput',
      ],
    });
    adminToken = setup.adminToken;
    userToken = setup.userToken;
    projectId = setup.projectId;

    toolServer = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        const header = req.headers['idempotency-key'];
        keys.push(typeof header === 'string' ? header : undefined);
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: true }));
      });
    });
    await new Promise<void>((resolve) => {
      toolServer.listen(0, '127.0.0.1', resolve);
    });
    const { port } = toolServer.address() as AddressInfo;

    const tool = await authenticatedTestClient(adminToken)
      .post('/api/v1/tools')
      .send({
        project_id: projectId,
        name: 'charge',
        type: 'http',
        execute: { url: `http://127.0.0.1:${port}/charge`, method: 'POST' },
      });
    expect(tool.status).toBe(201);
    toolId = tool.body.id;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      toolServer.close(() => {
        resolve();
      });
    });
  });

  beforeEach(() => {
    keys = [];
  });

  const writeOrchestration = (args: {
    charge?: Record<string, unknown>;
    unknownEdge: boolean;
  }) => {
    return authenticatedTestClient(userToken)
      .post('/api/v1/orchestrations')
      .send({
        project_id: projectId,
        name: `charge-${Math.random().toString(36).slice(2)}`,
        nodes: [
          { id: 'gate', type: 'human', prompt: 'Charge?', options: ['yes'] },
          { id: 'charge', type: 'tool', tool_id: toolId, ...args.charge },
          { id: 'after', type: 'transform', expression: {} },
          ...(args.unknownEdge
            ? [{ id: 'reconcile', type: 'transform', expression: {} }]
            : []),
        ],
        edges: [
          { from: 'gate', to: 'charge' },
          { from: 'charge', to: 'after' },
          ...(args.unknownEdge
            ? [{ from: 'charge', to: 'reconcile', condition: 'unknown' }]
            : []),
        ],
      });
  };

  /**
   * Parks a run before `charge`, then leaves `charge`'s key `running`: the
   * record a worker stopping mid-call leaves for the one redelivering it.
   */
  const interruptCharge = async (orchestrationId: string): Promise<string> => {
    const run = await authenticatedTestClient(userToken)
      .post('/api/v1/orchestration-runs')
      .send({ orchestration_id: orchestrationId, input: {}, wait: true });
    expect(run.status).toBe(201);
    expect(run.body.status).toBe('awaiting_input');
    const row = await db.OrchestrationRun.findOne({
      where: { publicId: run.body.id },
    });
    await db.OrchestrationNodeExecution.create({
      orchestrationRunId: row!.id as number,
      nodeId: 'charge',
      nodeType: 'tool',
      attempt: 1,
      status: 'running',
      input: {},
      output: null,
      error: null,
      startedAt: new Date(),
      completedAt: null,
      idempotencyKey: `${run.body.id}:charge:1`,
    });
    await authenticatedTestClient(userToken)
      .post(`/api/v1/orchestration-runs/${run.body.id}/human-input`)
      .send({ node_id: 'gate', output: { decision: 'yes' } });
    return run.body.id as string;
  };

  const readRun = async (runId: string) => {
    const res = await authenticatedTestClient(userToken).get(
      `/api/v1/orchestration-runs/${runId}`
    );
    expect(res.status).toBe(200);
    return res.body;
  };

  test('omitted (redeliver), the interrupted call is made again under its key', async () => {
    const orch = await writeOrchestration({ unknownEdge: false });
    expect(orch.status).toBe(201);
    const runId = await interruptCharge(orch.body.id);

    const run = await readRun(runId);
    expect(run.status).toBe('completed');
    expect(keys).toEqual([`${runId}:charge:1`]);
  });

  test('unknown, the call is not made again and the unknown edge routes', async () => {
    const orch = await writeOrchestration({
      charge: { on_interrupted: 'unknown' },
      unknownEdge: true,
    });
    expect(orch.status).toBe(201);
    expect(
      orch.body.nodes.find((n: { id: string }) => {
        return n.id === 'charge';
      }).on_interrupted
    ).toBe('unknown');
    const runId = await interruptCharge(orch.body.id);

    const run = await readRun(runId);
    expect(run.status).toBe('completed');
    expect(keys).toEqual([]);
    expect(run.state.nodes.charge).toMatchObject({
      status: 'unknown',
      error: { code: 'ORCHESTRATION_NODE_OUTCOME_UNKNOWN' },
    });
    expect(run.state.nodes.reconcile).toBeDefined();
    expect(run.state.nodes.after).toBeUndefined();
  });

  test('unknown with no unknown edge, the run fails with the code', async () => {
    const orch = await writeOrchestration({
      charge: { on_interrupted: 'unknown' },
      unknownEdge: false,
    });
    expect(orch.status).toBe(201);
    const runId = await interruptCharge(orch.body.id);

    const run = await readRun(runId);
    expect(run.status).toBe('failed');
    expect(run.error.code).toBe('ORCHESTRATION_NODE_OUTCOME_UNKNOWN');
    expect(keys).toEqual([]);
  });

  test('retry with on_interrupted unknown is 400 at the retry path', async () => {
    const orch = await writeOrchestration({
      charge: { on_interrupted: 'unknown', retry: { max_attempts: 2 } },
      unknownEdge: false,
    });
    expect(orch.status).toBe(400);
    expect(orch.body.error.code).toBe('ORCHESTRATION_VALIDATION_FAILED');
    expect(orch.body.error.meta.problems).toContainEqual(
      expect.objectContaining({
        code: 'FIELD_NOT_ALLOWED',
        path: 'nodes[1].retry',
      })
    );
  });

  test('on_interrupted on a node other than tool is 400', async () => {
    const res = await authenticatedTestClient(userToken)
      .post('/api/v1/orchestrations')
      .send({
        project_id: projectId,
        name: `transform-${Math.random().toString(36).slice(2)}`,
        nodes: [
          {
            id: 't',
            type: 'transform',
            expression: {},
            on_interrupted: 'unknown',
          },
        ],
        edges: [],
      });
    expect(res.status).toBe(400);
    expect(res.body.error.meta.problems).toContainEqual(
      expect.objectContaining({
        code: 'FIELD_NOT_ALLOWED',
        path: 'nodes[0].on_interrupted',
      })
    );
  });
});
