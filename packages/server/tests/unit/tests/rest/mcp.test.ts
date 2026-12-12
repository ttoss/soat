import crypto from 'node:crypto';

import { db } from 'src/db';
import { emitActivityEntry } from 'src/lib/activity';
import { actorTokenAudience } from 'src/lib/actorIssuer';
import { fileException } from 'src/lib/exceptions';
import { createGenerationRecord } from 'src/lib/generations';
import * as pdfModule from 'src/lib/pdf';
import { flushPlaybookExecutions } from 'src/lib/playbookCascade';
import { saveTrace } from 'src/lib/traces';

import { createAllowAllPolicy, testGrant } from '../../fixtures/bootstrap';
import { ONE_PAGE_PDF_BUFFER } from '../../fixtures/pdf';
import { createPlaybookCaseOverMcp } from '../../fixtures/playbookCase';
import { pollUntil } from '../../fixtures/poll';
import { secretSentinel } from '../../fixtures/secretSentinel';
import { settleTestGeneration } from '../../fixtures/settledGeneration';
import { mockCreateGeneration } from '../../setupTestsAfterEnv';
import { authenticatedTestClient, loginAs, testClient } from '../../testClient';

const TOOL_CONTEXT_TOKEN = secretSentinel({ label: 'mcp-tool-context' });

/** Tools a client calls by name; every operation goes through `call`. */
const STANDALONE_TOOLS = new Set([
  'search',
  'describe',
  'call',
  'get-docs',
  'get-doc-page',
]);

/**
 * **The absence of a listener is this file's primary assertion.** Every tool
 * exercised below reaches the platform through the app's own middleware chain
 * in this process; nothing is bound to a port, so a tool that went back over
 * the loopback would fail with `ECONNREFUSED` rather than pass quietly.
 *
 * No `app.listen(process.env.PORT)` is needed to match a base URL frozen at
 * import time, because nothing here goes out through `fetch` — the same
 * property `naturaliEngineInProcessDispatch.test.ts` pins for the agent-side `builtin`
 * tool.
 */
describe('MCP tools - happy path', () => {
  let adminToken: string;
  let grant: string[];
  let projectId: string;
  let setupActorId: string;
  let chatAiProviderId: string;

  beforeAll(async () => {
    // A queued eval run kicks the in-process eval worker, which would execute
    // its dataset item as a real generation in the background. Disabled so the
    // `start-eval-run` / `cancel-eval-run` tools are asserted on their own
    // responses rather than racing background work.
    process.env.EVAL_WORKER_DISABLED = 'true';

    await testClient
      .post('/api/v1/users/bootstrap')
      .send({ username: 'mcphappy', password: 'mcphappypass' });
    adminToken = await loginAs('mcphappy', 'mcphappypass');
    grant = await testGrant({ token: adminToken });

    const projRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/projects')
      .send({ name: 'MCP Happy Path' });
    projectId = projRes.body.id;

    const actorRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/actors')
      .send({ project_id: projectId, name: 'Setup Actor' });
    setupActorId = actorRes.body.id;

    const aiRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/ai-providers')
      .send({
        project_id: projectId,
        name: 'Chat Provider',
        provider: 'ollama',
        default_model: 'llama3',
      });
    chatAiProviderId = aiRes.body.id;
  });

  /** Runs an operation the way a client does: through the deferred `call`. */
  const mcpCall = (toolName: string, args: Record<string, unknown> = {}) => {
    const params = STANDALONE_TOOLS.has(toolName)
      ? { name: toolName, arguments: args }
      : { name: 'call', arguments: { name: toolName, arguments: args } };
    return authenticatedTestClient(adminToken)
      .post('/mcp')
      .set('Content-Type', 'application/json')
      .set('Accept', 'application/json, text/event-stream')
      .send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params });
  };

  const parseResult = (res: {
    body: {
      result?: {
        content?: Array<{
          text?: unknown;
        }>;
      };
    };
  }) => {
    const text = res.body.result?.content?.[0]?.text;
    if (text == null) {
      return null;
    }

    if (typeof text === 'string') {
      return JSON.parse(text);
    }

    return text;
  };

  const listTools = () => {
    return authenticatedTestClient(adminToken)
      .post('/mcp')
      .set('Content-Type', 'application/json')
      .set('Accept', 'application/json, text/event-stream')
      .send({ jsonrpc: '2.0', id: 4, method: 'tools/list', params: {} });
  };

  test('create-presigned-url and upload-file-with-token are both exposed', async () => {
    const res = await mcpCall('describe', {
      names: ['create-presigned-url', 'upload-file-with-token'],
    });
    expect(res.status).toBe(200);
    expect(res.body.result.structuredContent.unknown).toBeUndefined();
  });

  test('tools/list offers search, describe, call and the docs tools', async () => {
    const res = await listTools();
    expect(res.status).toBe(200);
    const names: string[] = (res.body.result?.tools ?? []).map(
      (t: { name: string }) => {
        return t.name;
      }
    );
    expect(names.sort()).toEqual([
      'call',
      'describe',
      'get-doc-page',
      'get-docs',
      'search',
    ]);
  });

  describe('deferred tools', () => {
    test('search finds an operation by what it does', async () => {
      const res = await mcpCall('search', { query: 'create agent' });
      expect(res.status).toBe(200);
      const names = res.body.result.structuredContent.tools.map(
        (t: { name: string }) => {
          return t.name;
        }
      );
      expect(names[0]).toBe('create-agent');
    });

    test('describe returns the full input schema, bounds included', async () => {
      const res = await mcpCall('describe', { names: ['list-tools'] });
      const [described] = res.body.result.structuredContent.tools;
      expect(described.inputSchema.properties.limit).toMatchObject({
        type: 'integer',
        minimum: 1,
        maximum: 100,
      });
    });

    test('call refuses an argument its schema refuses, before the API', async () => {
      const res = await mcpCall('list-tools', { limit: 101 });
      expect(res.body.result.isError).toBe(true);
      expect(res.body.result.structuredContent.error).toBe(
        'Invalid arguments for "list-tools".'
      );
    });

    test('call refuses a missing path argument, naming it', async () => {
      const res = await mcpCall('get-agent', {});
      expect(res.body.result.isError).toBe(true);
      expect(res.body.result.structuredContent.issues.join(' ')).toContain(
        'agent_id'
      );
    });

    test('call answers an unknown name with suggestions', async () => {
      const res = await mcpCall('call', { name: 'create-agnt' });
      expect(res.body.result.isError).toBe(true);
      expect(res.body.result.structuredContent.suggestions[0]).toBe(
        'create-agent'
      );
    });
  });

  // ── Usage ────────────────────────────────────────────────────────────────

  test('get-usage-aggregate returns an aggregate rollup for a project', async () => {
    const res = await mcpCall('get-usage-aggregate', {
      project_id: projectId,
      group_by: 'meter_type',
    });
    expect(res.status).toBe(200);
    const result = parseResult(res);
    // MCP responses are snake_case, matching the REST contract. No generation
    // has been metered on this project, so the rollup is empty with zeroed
    // totals — but well-formed.
    expect(result.project_id).toBe(projectId);
    expect(result.group_by).toBe('meter_type');
    expect(Array.isArray(result.groups.data)).toBe(true);
    expect(result.totals.input_tokens).toBe(0);
    expect(result.totals.cost_usd).toBeNull();
    // Measured quantities per component, so infra meters are not reported as
    // all-zero buckets. Nothing metered here, so the list is empty.
    expect(result.totals.components).toEqual([]);
    expect(result.filters.meter_type).toBeNull();
  });

  test('get-usage-aggregate narrows the rollup to one meter type', async () => {
    const res = await mcpCall('get-usage-aggregate', {
      project_id: projectId,
      group_by: 'model',
      meter_type: 'storage',
    });
    expect(res.status).toBe(200);
    const result = parseResult(res);
    expect(result.filters.meter_type).toBe('storage');
    expect(result.groups.data).toEqual([]);
  });

  test('get-usage-aggregate buckets tool executions by tool and echoes outcome', async () => {
    const res = await mcpCall('get-usage-aggregate', {
      project_id: projectId,
      group_by: 'tool',
      meter_type: 'tool_execution',
      outcome: 'error',
    });
    expect(res.status).toBe(200);
    const result = parseResult(res);
    expect(result.group_by).toBe('tool');
    expect(result.filters.outcome).toBe('error');
    expect(result.filters.tool_id).toBeNull();
  });

  test('create-, list-, and delete-usage-threshold manage a threshold', async () => {
    const created = parseResult(
      await mcpCall('create-usage-threshold', {
        project_id: projectId,
        metric: 'cost_usd',
        window: 'calendar_month',
        threshold: 250,
      })
    );
    expect(created.id).toMatch(/^uthr_/);
    expect(created.metric).toBe('cost_usd');
    expect(created.window).toBe('calendar_month');
    expect(created.threshold).toBe(250);

    const listed = parseResult(
      await mcpCall('list-usage-thresholds', { project_id: projectId })
    );
    expect(
      listed.data.some((t: { id: string }) => {
        return t.id === created.id;
      })
    ).toBe(true);

    const del = await mcpCall('delete-usage-threshold', {
      threshold_id: created.id,
    });
    expect(del.status).toBe(200);
  });

  test('upload-file-with-token uploads via a presigned token', async () => {
    const presigned = parseResult(
      await mcpCall('create-presigned-url', {
        project_id: projectId,
        prefix: '/mcp',
        filename: 'mcp-token-upload.txt',
      })
    );
    expect(presigned.upload_token).toMatch(/^upt_/);

    const res = await mcpCall('upload-file-with-token', {
      token: presigned.upload_token,
      content: Buffer.from('uploaded via mcp token').toString('base64'),
    });
    expect(res.status).toBe(200);
    const result = parseResult(res);
    expect(result.id).toBeDefined();
    expect(result.filename).toBe('mcp-token-upload.txt');
  });

  // ── Audit Log ──────────────────────────────────────────────────────────────

  test('list-audit-entries and get-audit-entry expose the audit trail', async () => {
    // A mutating REST call the admin just made produces an audit entry; drain
    // the async writer before querying it back through the MCP surface.
    const secretRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/secrets')
      .send({ project_id: projectId, name: 'MCP_AUDIT', value: 'v' });
    const secretId = secretRes.body.id;

    const listed = parseResult(
      await mcpCall('list-audit-entries', {
        project_id: projectId,
        resource_public_id: secretId,
      })
    );
    // MCP responses are snake_case, matching the REST contract.
    expect(Array.isArray(listed.data)).toBe(true);
    const entry = listed.data.find((e: { action: string }) => {
      return e.action === 'secrets:CreateSecret';
    });
    expect(entry).toBeDefined();
    expect(entry.resource_public_id).toBe(secretId);

    const fetched = parseResult(
      await mcpCall('get-audit-entry', { entry_id: entry.id })
    );
    expect(fetched.id).toBe(entry.id);
    expect(fetched.action).toBe('secrets:CreateSecret');
  });

  // ── Exceptions ───────────────────────────────────────────────────────────

  test('list-exceptions, get-exception, and resolve-exception expose the queue', async () => {
    // No public create endpoint — file one through the lib, the way a producer
    // would, then triage it through the MCP surface.
    const project = await db.Project.findOne({
      where: { publicId: projectId },
    });
    const filed = await fileException({
      projectId: project!.id as number,
      kind: 'manual',
      title: 'MCP exception',
    });

    const listed = parseResult(
      await mcpCall('list-exceptions', { project_id: projectId })
    );
    expect(Array.isArray(listed.data)).toBe(true);
    expect(
      listed.data.some((e: { id: string }) => {
        return e.id === filed.id;
      })
    ).toBe(true);

    const fetched = parseResult(
      await mcpCall('get-exception', { exception_id: filed.id })
    );
    expect(fetched.id).toBe(filed.id);
    expect(fetched.kind).toBe('manual');

    const resolved = parseResult(
      await mcpCall('resolve-exception', {
        exception_id: filed.id,
        note: 'Handled via MCP.',
      })
    );
    expect(resolved.status).toBe('resolved');
  });

  // ── Chains ───────────────────────────────────────────────────────────────

  test('list-chains and get-chain expose continuation chains', async () => {
    // Read-only surface with no create endpoint: the row is written by the
    // continuation path, so seed one the way the platform would.
    const project = await db.Project.findOne({
      where: { publicId: projectId },
    });
    const chain = await db.GenerationChain.create({
      projectId: project!.id as number,
      rootGenerationId: 'gen_mcpchainroot000000',
      status: 'budget_exhausted',
      generationCount: 7,
    });

    const listed = parseResult(
      await mcpCall('list-chains', {
        project_id: projectId,
        status: ['expired', 'budget_exhausted'],
      })
    );
    expect(
      listed.data.some((item: { id: string }) => {
        return item.id === chain.publicId;
      })
    ).toBe(true);

    const fetched = parseResult(
      await mcpCall('get-chain', { chain_id: chain.publicId })
    );
    expect(fetched.id).toBe(chain.publicId);
    expect(fetched.generation_count).toBe(7);
    // The chain's internal key never reaches the tool surface either.
    expect(fetched.root_generation_id).toBeUndefined();
  });

  // ── Activity ─────────────────────────────────────────────────────────────

  test('list-activity exposes the autonomous-execution feed', async () => {
    // No public create endpoint — emit one through the lib, the way a
    // producer would, then read it through the MCP surface.
    const project = await db.Project.findOne({
      where: { publicId: projectId },
    });
    const emitted = await emitActivityEntry({
      projectId: project!.id as number,
      kind: 'action_executed',
      summary: 'MCP activity entry',
    });

    const listed = parseResult(
      await mcpCall('list-activity', { project_id: projectId })
    );
    expect(Array.isArray(listed.data)).toBe(true);
    expect(
      listed.data.some((e: { id: string }) => {
        return e.id === emitted!.id;
      })
    ).toBe(true);
  });

  // ── Workflows & Tasks ──────────────────────────────────────────────────────

  test('create-workflow, create-task, transition-task, and history via MCP', async () => {
    const workflow = parseResult(
      await mcpCall('create-workflow', {
        project_id: projectId,
        name: 'mcp-pipeline',
        states: [
          { name: 'todo', initial: true },
          { name: 'doing' },
          { name: 'done', terminal: true },
        ],
        transitions: [
          { name: 'start', from: ['todo'], to: 'doing' },
          { name: 'finish', from: ['doing'], to: 'done' },
        ],
      })
    );
    expect(workflow.id).toMatch(/^wfl_/);
    expect(workflow.states).toHaveLength(3);

    const task = parseResult(
      await mcpCall('create-task', {
        project_id: projectId,
        workflow_id: workflow.id,
        title: 'first card',
      })
    );
    expect(task.id).toMatch(/^task_/);
    expect(task.state).toBe('todo');
    expect(task.status).toBe('open');

    const options = parseResult(
      await mcpCall('list-task-transitions', { task_id: task.id })
    );
    expect(options.data).toEqual([
      {
        name: 'start',
        to: 'doing',
        requires_approval: false,
        fire_on: null,
        allowed: true,
        error_code: null,
      },
      {
        name: 'finish',
        to: 'done',
        requires_approval: false,
        fire_on: null,
        allowed: false,
        error_code: 'TASK_TRANSITION_CONFLICT',
      },
    ]);

    const moved = parseResult(
      await mcpCall('transition-task', {
        task_id: task.id,
        transition: 'start',
        idempotency_key: 'mcp-start',
      })
    );
    expect(moved.state).toBe('doing');

    // A retry under the same key replays instead of answering a conflict.
    const replayed = parseResult(
      await mcpCall('transition-task', {
        task_id: task.id,
        transition: 'start',
        idempotency_key: 'mcp-start',
      })
    );
    expect(replayed.state).toBe('doing');

    const closed = parseResult(
      await mcpCall('transition-task', {
        task_id: task.id,
        transition: 'finish',
      })
    );
    expect(closed.state).toBe('done');
    expect(closed.status).toBe('closed');

    const listed = parseResult(
      await mcpCall('list-tasks', {
        project_id: projectId,
        workflow_id: workflow.id,
      })
    );
    expect(
      listed.data.some((t: { id: string }) => {
        return t.id === task.id;
      })
    ).toBe(true);

    // Alternate entry point: `state` places the task directly in a
    // named non-initial state instead of the workflow's `initial` state.
    const midFlow = parseResult(
      await mcpCall('create-task', {
        project_id: projectId,
        workflow_id: workflow.id,
        title: 'skip todo, start doing',
        state: 'doing',
      })
    );
    expect(midFlow.state).toBe('doing');
    expect(midFlow.status).toBe('open');

    const history = parseResult(
      await mcpCall('get-task-history', { task_id: task.id })
    ).data as Array<{ to_state: string }>;
    // initial placement + two transitions, oldest first.
    expect(history).toHaveLength(3);
    expect(
      history.map((h: { to_state: string }) => {
        return h.to_state;
      })
    ).toEqual(['todo', 'doing', 'done']);
  });

  test('get-task-graph and list-tasks upstream_of via MCP', async () => {
    const workflow = parseResult(
      await mcpCall('create-workflow', {
        project_id: projectId,
        name: 'mcp-graph',
        states: [
          { name: 'todo', initial: true },
          { name: 'done', terminal: true },
        ],
        transitions: [{ name: 'finish', from: ['todo'], to: 'done' }],
      })
    );
    const create = async (title: string) => {
      return parseResult(
        await mcpCall('create-task', {
          project_id: projectId,
          workflow_id: workflow.id,
          title,
        })
      ).id as string;
    };
    const milestone = await create('milestone');
    const step = await create('step');
    parseResult(
      await mcpCall('add-task-dependency', {
        task_id: milestone,
        depends_on_task_id: step,
      })
    );

    const graph = parseResult(
      await mcpCall('get-task-graph', { workflow_id: workflow.id })
    );
    expect(graph.data.nodes).toHaveLength(2);
    expect(graph.data.edges).toEqual([
      {
        task_id: milestone,
        depends_on_task_id: step,
        kind: 'default',
        note: null,
      },
    ]);

    const upstream = parseResult(
      await mcpCall('list-tasks', {
        workflow_id: workflow.id,
        upstream_of: milestone,
      })
    );
    expect(
      upstream.data.map((t: { id: string }) => {
        return t.id;
      })
    ).toEqual([step]);
  });
  test('migrate-task moves a task onto a newer workflow version via MCP', async () => {
    const workflow = parseResult(
      await mcpCall('create-workflow', {
        project_id: projectId,
        name: 'mcp-migration',
        states: [
          { name: 'todo', initial: true },
          { name: 'done', terminal: true },
        ],
        transitions: [{ name: 'finish', from: ['todo'], to: 'done' }],
      })
    );
    const task = parseResult(
      await mcpCall('create-task', {
        project_id: projectId,
        workflow_id: workflow.id,
        title: 'migrating card',
      })
    );
    parseResult(
      await mcpCall('update-workflow', {
        workflow_id: workflow.id,
        states: [
          { name: 'backlog', initial: true },
          { name: 'done', terminal: true },
        ],
        transitions: [{ name: 'finish', from: ['backlog'], to: 'done' }],
      })
    );

    const migrated = parseResult(
      await mcpCall('migrate-task', {
        task_id: task.id,
        to_version: 2,
        state_map: { todo: 'backlog' },
      })
    );
    expect(migrated.workflow_version).toBe(2);
    expect(migrated.state).toBe('backlog');
  });

  test('task dependency tools add, list and remove an edge via MCP', async () => {
    const workflow = parseResult(
      await mcpCall('create-workflow', {
        project_id: projectId,
        name: 'mcp-dependencies',
        states: [
          { name: 'todo', initial: true },
          { name: 'done', terminal: true },
        ],
        transitions: [{ name: 'finish', from: ['todo'], to: 'done' }],
      })
    );
    const [blocker, task] = await Promise.all(
      ['blocker', 'waits'].map(async (title) => {
        return parseResult(
          await mcpCall('create-task', {
            project_id: projectId,
            workflow_id: workflow.id,
            title,
          })
        );
      })
    );

    const dependency = parseResult(
      await mcpCall('add-task-dependency', {
        task_id: task.id,
        depends_on_task_id: blocker.id,
      })
    );
    expect(dependency.depends_on_task.id).toBe(blocker.id);
    expect(
      parseResult(await mcpCall('get-task', { task_id: task.id })).readiness
        .blocked
    ).toBe(true);

    const dependents = parseResult(
      await mcpCall('list-task-dependents', { task_id: blocker.id })
    );
    expect(dependents.data[0].task.id).toBe(task.id);

    await mcpCall('remove-task-dependency', {
      task_id: task.id,
      depends_on_task_id: blocker.id,
    });
    const listed = parseResult(
      await mcpCall('list-task-dependencies', { task_id: task.id })
    );
    expect(listed.data).toEqual([]);
  });

  test('create-workflow-migration moves every open task and get-workflow-migration reads the run', async () => {
    const workflow = parseResult(
      await mcpCall('create-workflow', {
        project_id: projectId,
        name: 'mcp-batch-migration',
        states: [
          { name: 'todo', initial: true },
          { name: 'done', terminal: true },
        ],
        transitions: [{ name: 'finish', from: ['todo'], to: 'done' }],
      })
    );
    const task = parseResult(
      await mcpCall('create-task', {
        project_id: projectId,
        workflow_id: workflow.id,
        title: 'batch card',
      })
    );
    parseResult(
      await mcpCall('update-workflow', {
        workflow_id: workflow.id,
        states: [
          { name: 'backlog', initial: true },
          { name: 'done', terminal: true },
        ],
        transitions: [{ name: 'finish', from: ['backlog'], to: 'done' }],
      })
    );

    const run = parseResult(
      await mcpCall('create-workflow-migration', {
        workflow_id: workflow.id,
        to_version: 2,
        state_map: { todo: 'backlog' },
        wait: true,
      })
    );
    expect(run.status).toBe('completed');
    expect(run.tasks).toEqual([
      { task_id: task.id, status: 'migrated', error: null },
    ]);

    const read = parseResult(
      await mcpCall('get-workflow-migration', {
        workflow_id: workflow.id,
        migration_id: run.id,
      })
    );
    expect(read.migrated_count).toBe(1);
  });

  test('workflow version tools list, fetch and restore a definition', async () => {
    const states = [
      { name: 'todo', initial: true },
      { name: 'done', terminal: true },
    ];
    const transitions = [{ name: 'finish', from: ['todo'], to: 'done' }];

    const workflow = parseResult(
      await mcpCall('create-workflow', {
        project_id: projectId,
        name: 'mcp-versioned-pipeline',
        states,
        transitions,
      })
    );
    expect(workflow.version).toBe(1);

    // A task is pinned to the version it entered on.
    const task = parseResult(
      await mcpCall('create-task', {
        project_id: projectId,
        workflow_id: workflow.id,
        title: 'pinned card',
      })
    );
    expect(task.workflow_version).toBe(1);

    const bumped = parseResult(
      await mcpCall('update-workflow', {
        workflow_id: workflow.id,
        states: [...states, { name: 'blocked' }],
        version_label: 'mcp-rewire',
      })
    );
    expect(bumped.version).toBe(2);

    const versions = parseResult(
      await mcpCall('list-workflow-versions', { workflow_id: workflow.id })
    );
    expect(
      versions.data.map((v: { version: number }) => {
        return v.version;
      })
    ).toEqual([2, 1]);

    const v1 = parseResult(
      await mcpCall('get-workflow-version', {
        workflow_id: workflow.id,
        version: 1,
      })
    );
    expect(v1.workflow_id).toBe(workflow.id);
    expect(v1.config.states).toEqual(states);

    // Restore appends rather than rewinding, so v1's definition comes back as v3.
    const restored = parseResult(
      await mcpCall('restore-workflow-version', {
        workflow_id: workflow.id,
        version: 1,
      })
    );
    expect(restored.version).toBe(3);
    expect(restored.states).toEqual(states);
  });

  // ── Files ────────────────────────────────────────────────────────────────

  afterAll(() => {
    delete process.env.EVAL_WORKER_DISABLED;
  });

  describe('Files tools', () => {
    let fileId: string;
    let createFileResult: { id: string; [key: string]: unknown };

    beforeAll(async () => {
      const res = await mcpCall('upload-file-base64', {
        project_id: projectId,
        content: Buffer.from('hello mcp').toString('base64'),
        filename: 'mcp-test.txt',
      });
      createFileResult = parseResult(res);
      fileId = createFileResult.id;
    });

    test('upload-file creates a file', () => {
      expect(createFileResult.id).toBeDefined();
    });

    test('list-files returns data array', async () => {
      const res = await mcpCall('list-files');
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(Array.isArray(result.data)).toBe(true);
    });

    test('get-file returns the file', async () => {
      const res = await mcpCall('get-file', { file_id: fileId });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(fileId);
    });

    test('download-file returns base64 content', async () => {
      const res = await mcpCall('download-file-base64', { file_id: fileId });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.content).toBeDefined();
    });

    test('update-file-metadata renames the file', async () => {
      const res = await mcpCall('update-file-metadata', {
        file_id: fileId,
        filename: 'mcp-renamed.txt',
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(fileId);
    });

    test('update-file-metadata stores the bag as an object', async () => {
      const res = await mcpCall('update-file-metadata', {
        file_id: fileId,
        metadata: { stage: 'mcp', revision: 2 },
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.metadata).toEqual({ stage: 'mcp', revision: 2 });
    });

    test('create-file registers a file record', async () => {
      const res = await mcpCall('create-file', {
        project_id: projectId,
        filename: 'mcp-registered.txt',
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBeDefined();
    });

    test('delete-file deletes the file', async () => {
      const res = await mcpCall('delete-file', { file_id: fileId });
      expect(res.status).toBe(200);
    });
  });

  // ── Actors ───────────────────────────────────────────────────────────────

  describe('Actors tools', () => {
    let actorId: string;
    let createActorResult: { id: string; [key: string]: unknown };

    beforeAll(async () => {
      const res = await mcpCall('create-actor', {
        project_id: projectId,
        name: 'MCP Actor',
      });
      createActorResult = parseResult(res);
      actorId = createActorResult.id;
    });

    test('create-actor creates an actor', () => {
      expect(createActorResult.id).toBeDefined();
    });

    test('list-actors returns data array', async () => {
      const res = await mcpCall('list-actors');
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(Array.isArray(result.data)).toBe(true);
    });

    test('update-actor updates the name', async () => {
      const res = await mcpCall('update-actor', {
        actor_id: actorId,
        name: 'MCP Actor Updated',
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(actorId);
    });

    test('get-actor returns the actor', async () => {
      const res = await mcpCall('get-actor', { actor_id: actorId });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(actorId);
    });

    test('delete-actor deletes the actor', async () => {
      const res = await mcpCall('delete-actor', { actor_id: actorId });
      expect(res.status).toBe(200);
    });
  });

  describe('Actor identities tools', () => {
    let actorId: string;
    const email = `email:mcp-${Date.now()}@example.com`;
    const google = `google:mcp-${Date.now()}`;

    beforeAll(async () => {
      const created = parseResult(
        await mcpCall('create-actor', {
          project_id: projectId,
          name: 'MCP Identity Actor',
          external_id: email,
        })
      );
      actorId = created.id;
      await mcpCall('link-actor-identity', {
        actor_id: actorId,
        identity: `phone:mcp-${Date.now()}`,
      });
    });

    test('list-actor-identities lists the records', async () => {
      const res = await mcpCall('list-actor-identities', { actor_id: actorId });

      expect(res.status).toBe(200);
      expect(parseResult(res).data[0]).toMatchObject({
        identity: email,
        provider: 'email',
        source: { type: 'caller' },
      });
    });

    test('link-actor-identity links an identity', async () => {
      const res = await mcpCall('link-actor-identity', {
        actor_id: actorId,
        identity: google,
      });

      expect(res.status).toBe(200);
      expect(parseResult(res)).toMatchObject({
        identity: google,
        provider: 'google',
      });
    });

    test('link-actor-identity refuses another actor identity', async () => {
      const other = parseResult(
        await mcpCall('create-actor', { project_id: projectId, name: 'Other' })
      );

      const res = await mcpCall('link-actor-identity', {
        actor_id: other.id,
        identity: email,
      });

      expect(res.body.result.isError).toBe(true);
      expect(res.body.result.structuredContent.error.code).toBe(
        'IDENTITY_ALREADY_LINKED'
      );
    });

    test('unlink-actor-identity unlinks an identity', async () => {
      const identity = `github:mcp-${Date.now()}`;
      await mcpCall('link-actor-identity', { actor_id: actorId, identity });

      const res = await mcpCall('unlink-actor-identity', {
        actor_id: actorId,
        identity,
      });

      expect(res.status).toBe(200);
      expect(res.body.result.isError).toBeFalsy();
    });
  });

  // ── Conversations ─────────────────────────────────────────────────────────

  describe('Conversations tools', () => {
    let conversationId: string;
    let createConversationResult: { id: string; [key: string]: unknown };

    beforeAll(async () => {
      const res = await mcpCall('create-conversation', {
        project_id: projectId,
      });
      createConversationResult = parseResult(res);
      conversationId = createConversationResult.id;
    });

    test('create-conversation creates a conversation', () => {
      expect(createConversationResult.id).toBeDefined();
    });

    test('list-conversations returns data array', async () => {
      const res = await mcpCall('list-conversations');
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(Array.isArray(result.data)).toBe(true);
    });

    test('add-conversation-message adds a message', async () => {
      const res = await mcpCall('add-conversation-message', {
        conversation_id: conversationId,
        message: 'hello from mcp',
        role: 'user',
        actor_id: setupActorId,
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.document_id).toBeDefined();
    });

    test('list-conversation-messages returns data array', async () => {
      const res = await mcpCall('list-conversation-messages', {
        conversation_id: conversationId,
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(Array.isArray(result.data)).toBe(true);
    });

    test('list-actors filtered by conversationId returns results', async () => {
      const res = await mcpCall('list-actors', {
        conversation_id: conversationId,
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(Array.isArray(result.data)).toBe(true);
    });

    test('get-conversation returns the conversation', async () => {
      const res = await mcpCall('get-conversation', {
        conversation_id: conversationId,
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(conversationId);
    });

    test('remove-conversation-message removes the message', async () => {
      const addRes = await mcpCall('add-conversation-message', {
        conversation_id: conversationId,
        message: 'message to remove',
        role: 'user',
        actor_id: setupActorId,
      });
      const documentId = parseResult(addRes).document_id;

      const res = await mcpCall('remove-conversation-message', {
        conversation_id: conversationId,
        document_id: documentId,
      });
      expect(res.status).toBe(200);
    });

    test('update-conversation updates the status', async () => {
      const res = await mcpCall('update-conversation', {
        conversation_id: conversationId,
        status: 'closed',
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(conversationId);
    });

    test('delete-conversation deletes the conversation', async () => {
      const res = await mcpCall('delete-conversation', {
        conversation_id: conversationId,
      });
      expect(res.status).toBe(200);
    });
  });

  // ── Memories ─────────────────────────────────────────────────────────────

  test('create-memory-store and create-memory carry the memory tool surface', async () => {
    const store = parseResult(
      await mcpCall('create-memory-store', {
        project_id: projectId,
        name: 'MCP Memory Store',
        tags: { domain: 'mcp' },
      })
    );
    expect(store.id).toMatch(/^mstore_/);
    expect(store.name).toBe('MCP Memory Store');

    const written = parseResult(
      await mcpCall('create-memory', {
        memory_store_id: store.id,
        content: 'The MCP smoke contact is Priya.',
      })
    );
    expect(written.id).toMatch(/^mem_/);
    expect(written.action).toBe('created');
    // A write with nothing to point at is `manual`, not a mechanism name.
    expect(written.source_type).toBe('manual');
    expect(written.source_id).toBeNull();

    const listed = parseResult(
      await mcpCall('list-memories', { memory_store_id: store.id })
    );
    expect(
      listed.data.map((m: { id: string }) => {
        return m.id;
      })
    ).toEqual([written.id]);

    const fetched = parseResult(
      await mcpCall('get-memory', { memory_id: written.id })
    );
    expect(fetched.memory_store_id).toBe(store.id);

    const stores = parseResult(
      await mcpCall('list-memory-stores', { project_id: projectId })
    );
    expect(
      stores.data.some((m: { id: string }) => {
        return m.id === store.id;
      })
    ).toBe(true);
  });

  test('list-memory-assertions and list-memory-store-assertions read the write ledger', async () => {
    const store = parseResult(
      await mcpCall('create-memory-store', {
        project_id: projectId,
        name: 'MCP Assertion Store',
      })
    );

    const written = parseResult(
      await mcpCall('create-memory', {
        memory_store_id: store.id,
        content: 'The MCP deploy window is Tuesday.',
      })
    );
    // Every stub embedding is identical, so restating anything in this store
    // matches the first memory and skips — the outcome the ledger is the only
    // record of.
    await mcpCall('create-memory', {
      memory_store_id: store.id,
      content: 'Deploys happen on Tuesdays.',
    });

    const history = parseResult(
      await mcpCall('list-memory-assertions', { memory_id: written.id })
    );
    expect(
      history.data.map((assertion: { outcome: string }) => {
        return assertion.outcome;
      })
    ).toEqual(['created', 'skipped']);
    expect(history.data[0].id).toMatch(/^massert_/);
    expect(history.data[0].mechanism).toBe('api');

    const ledger = parseResult(
      await mcpCall('list-memory-store-assertions', {
        memory_store_id: store.id,
        outcome: 'skipped',
      })
    );
    expect(ledger.data).toHaveLength(1);
    expect(ledger.data[0].outcome).toBe('skipped');
  });

  test('create-memory rejects a source_type and source_id that disagree', async () => {
    const store = parseResult(
      await mcpCall('create-memory-store', {
        project_id: projectId,
        name: 'MCP Memory Source Pair',
      })
    );

    const res = await mcpCall('create-memory', {
      memory_store_id: store.id,
      content: 'Missing its source.',
      source_type: 'conversation',
    });
    expect(res.body.result.isError).toBe(true);
    expect(res.body.result.content[0].text).toBe(
      "VALIDATION_FAILED: source_id is required when source_type is 'conversation'"
    );
    expect(res.body.result.structuredContent.error.code).toBe(
      'VALIDATION_FAILED'
    );
  });

  test('create-memory supersedes the memory it names, not the top match', async () => {
    const store = parseResult(
      await mcpCall('create-memory-store', {
        project_id: projectId,
        name: 'MCP Declared Supersede',
      })
    );

    const target = parseResult(
      await mcpCall('create-memory', {
        memory_store_id: store.id,
        content: 'The MCP office is in Lisbon.',
      })
    );

    // Every stub embedding is identical, so this restatement scores 1.0 against
    // the target and would skip. The declaration outranks that band.
    const replacement = parseResult(
      await mcpCall('create-memory', {
        memory_store_id: store.id,
        content: 'The MCP Lisbon office closed.',
        supersedes: target.id,
      })
    );

    expect(replacement.action).toBe('superseded');
    expect(replacement.id).not.toBe(target.id);

    const retired = parseResult(
      await mcpCall('get-memory', { memory_id: target.id })
    );
    expect(retired.superseded_by_memory_id).toBe(replacement.id);

    const history = parseResult(
      await mcpCall('list-memory-assertions', { memory_id: replacement.id })
    );
    expect(history.data[0].declared).toBe(true);
  });

  test('retract-memory retires a fact with no successor', async () => {
    const store = parseResult(
      await mcpCall('create-memory-store', {
        project_id: projectId,
        name: 'MCP Retraction',
      })
    );

    const written = parseResult(
      await mcpCall('create-memory', {
        memory_store_id: store.id,
        content: 'The MCP warehouse is in Porto.',
      })
    );

    const retracted = parseResult(
      await mcpCall('retract-memory', { memory_id: written.id })
    );

    expect(retracted.id).toBe(written.id);
    expect(retracted.invalidated_at).not.toBeNull();
    expect(retracted.superseded_by_memory_id).toBeNull();

    const listed = parseResult(
      await mcpCall('list-memories', { memory_store_id: store.id })
    );
    expect(listed.data).toHaveLength(0);

    const history = parseResult(
      await mcpCall('list-memory-assertions', { memory_id: written.id })
    );
    expect(history.data[1].outcome).toBe('retracted');
  });

  test('list-memory-store-assertions filters retractions by outcome', async () => {
    const store = parseResult(
      await mcpCall('create-memory-store', {
        project_id: projectId,
        name: 'MCP Retraction Ledger',
      })
    );
    const written = parseResult(
      await mcpCall('create-memory', {
        memory_store_id: store.id,
        content: 'The MCP depot opens on Sundays.',
      })
    );
    parseResult(await mcpCall('retract-memory', { memory_id: written.id }));

    const ledger = parseResult(
      await mcpCall('list-memory-store-assertions', {
        memory_store_id: store.id,
        outcome: 'retracted',
      })
    );

    expect(ledger.data).toHaveLength(1);
    expect(ledger.data[0].outcome).toBe('retracted');
    expect(ledger.data[0].memory_id).toBe(written.id);
  });

  test('the memory-rule tools drive a store\u2019s ingestion policy', async () => {
    const store = parseResult(
      await mcpCall('create-memory-store', {
        project_id: projectId,
        name: 'MCP Memory Rule Store',
      })
    );

    const rule = parseResult(
      await mcpCall('create-memory-rule', {
        policy_ids: grant,
        memory_store_id: store.id,
        on: 'generations.completed',
        prompt: 'Only deployment facts',
      })
    );
    expect(rule.id).toMatch(/^mrule_/);
    expect(rule.memory_store_id).toBe(store.id);
    // No handler: the built-in extractor, which is the relocated default.
    expect(rule.agent_id).toBeNull();
    expect(rule.tool_id).toBeNull();
    expect(rule.enabled).toBe(true);

    const listed = parseResult(
      await mcpCall('list-memory-rules', { memory_store_id: store.id })
    );
    expect(
      listed.data.map((r: { id: string }) => {
        return r.id;
      })
    ).toEqual([rule.id]);

    const fetched = parseResult(
      await mcpCall('get-memory-rule', { memory_rule_id: rule.id })
    );
    expect(fetched.prompt).toBe('Only deployment facts');

    const updated = parseResult(
      await mcpCall('update-memory-rule', {
        memory_rule_id: rule.id,
        enabled: false,
      })
    );
    expect(updated.enabled).toBe(false);

    await mcpCall('delete-memory-rule', { memory_rule_id: rule.id });
    const afterDelete = parseResult(
      await mcpCall('list-memory-rules', { memory_store_id: store.id })
    );
    expect(afterDelete.data).toHaveLength(0);
  });

  test('create-memory-rule refuses the built-in extractor on the message event', async () => {
    const store = parseResult(
      await mcpCall('create-memory-store', {
        project_id: projectId,
        name: 'MCP Memory Rule Validation Store',
      })
    );

    const res = await mcpCall('create-memory-rule', {
      policy_ids: grant,
      memory_store_id: store.id,
      on: 'conversation_messages.generated',
    });
    expect(res.body.result.isError).toBe(true);
    expect(res.body.result.content[0].text).toContain(
      "the built-in extractor only runs on 'generations.completed'"
    );
  });

  // ── Documents ────────────────────────────────────────────────────────────

  describe('Documents tools', () => {
    let documentId: string;
    let createDocumentResult: { id: string; [key: string]: unknown };

    beforeAll(async () => {
      const res = await mcpCall('create-document', {
        project_id: projectId,
        content: 'MCP test document content',
      });
      createDocumentResult = parseResult(res);
      documentId = createDocumentResult.id;
    });

    test('create-document creates a document', () => {
      expect(createDocumentResult.id).toBeDefined();
    });

    // A tag key is read back by IAM as a `iam:ResourceTag/<key>`, so rewriting
    // it on read would leave a tag set through one surface not matching a policy
    // written for the other.
    test('create-document preserves multi-word tag keys verbatim', async () => {
      const tags = { cost_center: 'platform', Environment: 'prod' };

      const created = await mcpCall('create-document', {
        project_id: projectId,
        content: 'tagged via mcp',
        tags,
      });
      expect(created.status).toBe(200);
      expect(parseResult(created).tags).toEqual(tags);

      const fetched = await mcpCall('get-document', {
        document_id: parseResult(created).id,
      });
      expect(fetched.status).toBe(200);
      expect(parseResult(fetched).tags).toEqual(tags);
    });

    test('ingest-document ingests a PDF', async () => {
      const uploadRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/files/upload')
        .attach('file', ONE_PAGE_PDF_BUFFER, {
          filename: 'mcp-test.pdf',
          contentType: 'application/pdf',
        })
        .field('project_id', projectId);
      expect(uploadRes.status).toBe(201);
      const pdfFileId = uploadRes.body.id;

      const spy = jest
        .spyOn(pdfModule, 'extractPdfPages')
        .mockResolvedValue(['MCP PDF page 1']);
      try {
        const res = await mcpCall('ingest-document', {
          file_id: pdfFileId,
          project_id: projectId,
        });
        expect(res.status).toBe(200);
        const result = parseResult(res);
        expect(result.id).toBeDefined();
        expect(['pending', 'processing']).toContain(result.status);

        // Ingestion is async — poll until ready
        const docId = result.id;
        const doc = await pollUntil({
          read: async () => {
            return parseResult(
              await mcpCall('get-document', { document_id: docId })
            );
          },
          done: (read) => {
            return read.status !== 'pending' && read.status !== 'processing';
          },
        });
        expect(doc.status).toBe('ready');

        const statusRes = await mcpCall('get-document-status', {
          document_id: docId,
        });
        const status = parseResult(statusRes);
        expect(status.chunk_count).toBeGreaterThan(0);
      } finally {
        spy.mockRestore();
      }
    });

    test('list-documents returns data array', async () => {
      const res = await mcpCall('list-documents');
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(Array.isArray(result.data)).toBe(true);
    });

    test('list-documents narrows by a metadata filter', async () => {
      const created = await mcpCall('create-document', {
        project_id: projectId,
        content: 'Filtered through the tool surface.',
        filename: 'mcp-metadata.txt',
        path: '/mcp-metadata/doc.txt',
        metadata: { mcp_probe: 'yes' },
      });
      expect(created.status).toBe(200);

      const res = await mcpCall('list-documents', {
        project_id: projectId,
        metadata: JSON.stringify({ mcp_probe: 'yes' }),
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(
        result.data.map((doc: { path?: string }) => {
          return doc.path;
        })
      ).toEqual(['/mcp-metadata/doc.txt']);
    });

    test('search-knowledge narrows by a metadata filter', async () => {
      const res = await mcpCall('search-knowledge', {
        project_id: projectId,
        metadata: { mcp_probe: 'yes' },
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(
        result.results.every((hit: { path?: string }) => {
          return hit.path === '/mcp-metadata/doc.txt';
        })
      ).toBe(true);
      expect(result.results.length).toBeGreaterThan(0);
    });

    test('update-document updates content', async () => {
      const res = await mcpCall('update-document', {
        document_id: documentId,
        content: 'MCP updated content',
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(documentId);
    });

    test('get-document returns the document', async () => {
      const res = await mcpCall('get-document', { document_id: documentId });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(documentId);
    });

    test('a relation is asserted, read back and retracted', async () => {
      const target = await mcpCall('create-document', {
        project_id: projectId,
        content: 'The report this one derives from',
        filename: 'mcp-relation-source.txt',
      });
      const targetId = parseResult(target).id as string;

      const created = await mcpCall('create-document-relation', {
        document_id: documentId,
        type: 'derived_from',
        to_document_id: targetId,
      });
      expect(created.status).toBe(200);
      const relation = parseResult(created);
      expect(relation.type).toBe('derived_from');
      expect(relation.to_document_id).toBe(targetId);

      const listed = await mcpCall('list-document-relations', {
        document_id: documentId,
      });
      expect(listed.status).toBe(200);
      expect(
        (parseResult(listed).data as Array<{ id: string }>).map((row) => {
          return row.id;
        })
      ).toEqual([relation.id]);

      const deleted = await mcpCall('delete-document-relation', {
        document_id: documentId,
        relation_id: relation.id as string,
      });
      expect(deleted.status).toBe(200);
    });

    test('list-document-relations pages with limit and cursor', async () => {
      const createDoc = async (filename: string) => {
        const res = await mcpCall('create-document', {
          project_id: projectId,
          content: filename,
          filename,
        });
        return parseResult(res).id as string;
      };
      const from = await createDoc('mcp-page-from.txt');
      const targets = [
        await createDoc('mcp-page-a.txt'),
        await createDoc('mcp-page-b.txt'),
      ];
      for (const to of targets) {
        const created = await mcpCall('create-document-relation', {
          document_id: from,
          type: 'cites',
          to_document_id: to,
        });
        expect(created.status).toBe(200);
      }
      const ids = (page: Record<string, unknown>) => {
        return (page.data as Array<{ to_document_id: string }>).map((row) => {
          return row.to_document_id;
        });
      };

      const first = parseResult(
        await mcpCall('list-document-relations', {
          document_id: from,
          limit: 1,
        })
      );
      const listed = await mcpCall('list-document-relations', {
        document_id: from,
        limit: 1,
        cursor: first.next_cursor,
      });

      expect(listed.status).toBe(200);
      const page = parseResult(listed);
      expect(page.next_cursor).toBeNull();
      // Edges created in one millisecond tie on `createdAt` and fall back to
      // the random `publicId` tiebreak, so only the partition is fixed.
      expect(ids(first)).toHaveLength(1);
      expect([...ids(first), ...ids(page)].sort()).toEqual([...targets].sort());
    });

    test('get-document-status returns a lightweight status payload', async () => {
      const res = await mcpCall('get-document-status', {
        document_id: documentId,
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(documentId);
      expect(result.status).toBe('ready');
      // The heavy chunk content must not be present on the status tool.
      expect(result.content).toBeUndefined();
    });

    test('reingest-document re-processes an existing document', async () => {
      const res = await mcpCall('reingest-document', {
        document_id: documentId,
        wait: true,
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(documentId);
      expect(result.status).toBe('ready');
    });

    test('search-knowledge returns results', async () => {
      const res = await mcpCall('search-knowledge', {
        project_id: projectId,
        query: 'mcp test',
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result).toBeDefined();
    });

    test('delete-document deletes the document', async () => {
      const res = await mcpCall('delete-document', {
        document_id: documentId,
      });
      expect(res.status).toBe(200);
    });
  });

  // ── Projects ─────────────────────────────────────────────────────────────

  describe('Projects tools', () => {
    test('list-projects returns results', async () => {
      const res = await mcpCall('list-projects');
      expect(res.status).toBe(200);
    });

    test('get-project returns the project', async () => {
      const res = await mcpCall('get-project', { project_id: projectId });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(projectId);
    });

    test('update-project renames the project', async () => {
      const res = await mcpCall('update-project', {
        project_id: projectId,
        name: 'MCP Happy Path Renamed',
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(projectId);
      expect(result.name).toBe('MCP Happy Path Renamed');
    });

    // One test, so the shared project is never left paused for the rest of
    // the file.
    test('pause-project and resume-project toggle the pause', async () => {
      const paused = await mcpCall('pause-project', {
        project_id: projectId,
        reason: 'mcp kill switch',
      });
      expect(paused.status).toBe(200);
      const pausedResult = parseResult(paused);
      expect(pausedResult.paused_at).not.toBeNull();
      expect(pausedResult.pause_reason).toBe('mcp kill switch');

      const resumed = await mcpCall('resume-project', {
        project_id: projectId,
      });
      expect(resumed.status).toBe(200);
      expect(parseResult(resumed).paused_at).toBeNull();
    });

    test('publish-project-event refuses an event no deployment registers', async () => {
      const res = await mcpCall('publish-project-event', {
        project_id: projectId,
        event: 'documents.created',
        resource_id: 'doc_1',
      });
      expect(res.body.result.isError).toBe(true);
      expect(res.body.result.structuredContent.error.code).toBe(
        'EVENT_NOT_REGISTERED'
      );
    });
  });

  // ── Metadata schemas ─────────────────────────────────────────────────────

  describe('Metadata schema tools', () => {
    test('the declaration governs what create-document may store', async () => {
      const schema = {
        type: 'object',
        required: ['quarter'],
        properties: { quarter: { type: 'string' } },
      };

      const declared = parseResult(
        await mcpCall('create-metadata-schema', {
          project_id: projectId,
          resource_type: 'document',
          path_prefix: '/mcp-reports',
          schema,
        })
      );
      expect(declared.id).toMatch(/^mdschema_/);
      expect(declared.schema).toEqual(schema);

      const listed = parseResult(
        await mcpCall('list-metadata-schemas', { project_id: projectId })
      );
      expect(
        (listed.data as { id: string }[]).map((entry) => {
          return entry.id;
        })
      ).toContain(declared.id);

      const verdict = parseResult(
        await mcpCall('validate-metadata', {
          project_id: projectId,
          path: '/mcp-reports/report.txt',
          metadata: { owner: 'finance' },
        })
      );
      expect(verdict.valid).toBe(false);
      expect(verdict.metadata_schema_id).toBe(declared.id);

      const refused = await mcpCall('create-document', {
        project_id: projectId,
        content: 'Revenue is up.',
        filename: 'mcp-report.txt',
        path: '/mcp-reports/mcp-report.txt',
        metadata: { owner: 'finance' },
      });
      expect(refused.body.result.isError).toBe(true);
      expect(refused.body.result.content[0].text).toContain(
        "schema declared for '/mcp-reports'"
      );

      const deleted = await mcpCall('delete-metadata-schema', {
        metadata_schema_id: declared.id,
      });
      expect(deleted.status).toBe(200);
    });
  });

  // ── Collections ──────────────────────────────────────────────────────────

  describe('Collection tools', () => {
    test('an agent writes, filters and merges keyed items', async () => {
      const collection = parseResult(
        await mcpCall('create-collection', {
          project_id: projectId,
          name: 'mcp-tickets',
        })
      );
      expect(collection.id).toMatch(/^coll_/);

      const put = parseResult(
        await mcpCall('put-collection-item', {
          collection_id: collection.id,
          key: 'ticket-1',
          data: { status: 'open', priority: 2 },
          tags: { actor_id: 'actor_a' },
        })
      );
      expect(put).toMatchObject({ key: 'ticket-1', version: 1 });

      const merged = parseResult(
        await mcpCall('update-collection-item', {
          collection_id: collection.id,
          key: 'ticket-1',
          data: { status: 'closed' },
          expected_version: 1,
        })
      );
      expect(merged.data).toEqual({ status: 'closed', priority: 2 });

      const listed = parseResult(
        await mcpCall('list-collection-items', {
          collection_id: collection.id,
          data: JSON.stringify({ status: 'closed' }),
        })
      );
      expect(
        (listed.data as { key: string }[]).map((item) => {
          return item.key;
        })
      ).toEqual(['ticket-1']);

      const fetched = parseResult(
        await mcpCall('get-collection-item', {
          collection_id: collection.id,
          key: 'ticket-1',
        })
      );
      expect(fetched.version).toBe(2);

      const deleted = await mcpCall('delete-collection-item', {
        collection_id: collection.id,
        key: 'ticket-1',
      });
      expect(deleted.status).toBe(200);
    });
  });

  // ── Secrets ──────────────────────────────────────────────────────────────

  describe('Secrets tools', () => {
    let secretId: string;
    let createSecretResult: { id: string; [key: string]: unknown };

    beforeAll(async () => {
      const res = await mcpCall('create-secret', {
        project_id: projectId,
        name: 'mcp-secret',
        value: 'supersecretvalue',
      });
      createSecretResult = parseResult(res);
      secretId = createSecretResult.id;
    });

    test('create-secret creates a secret', () => {
      expect(createSecretResult.id).toBeDefined();
      expect(createSecretResult.has_value).toBe(true);
    });

    test('list-secrets returns array', async () => {
      const res = await mcpCall('list-secrets');
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(Array.isArray(result.data)).toBe(true);
    });

    test('get-secret returns the secret', async () => {
      const res = await mcpCall('get-secret', { secret_id: secretId });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(secretId);
    });

    test('update-secret updates the name', async () => {
      const res = await mcpCall('update-secret', {
        secret_id: secretId,
        name: 'mcp-secret-renamed',
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(secretId);
    });

    test('delete-secret deletes the secret', async () => {
      const res = await mcpCall('delete-secret', { secret_id: secretId });
      expect(res.status).toBe(200);
    });
  });

  // ── Shares ───────────────────────────────────────────────────────────────

  describe('Shares tools', () => {
    let granteeProjectId: string;
    let shareId: string;
    let createShareResult: { id: string; [key: string]: unknown };

    beforeAll(async () => {
      const granteeRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/projects')
        .send({ name: 'MCP Share Grantee' });
      granteeProjectId = granteeRes.body.id;
      const toolRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/tools')
        .send({ project_id: projectId, name: 'mcp-shared', type: 'client' });

      const res = await mcpCall('create-share', {
        project_id: projectId,
        resource: `srn:project/${projectId}/tool/${toolRes.body.id}`,
        grantee: granteeProjectId,
      });
      createShareResult = parseResult(res);
      shareId = createShareResult.id;
    });

    test('create-share creates a share', () => {
      expect(createShareResult.id).toMatch(/^shr_/);
      expect(createShareResult.grantee).toBe(granteeProjectId);
    });

    test('update-share sets the cap', async () => {
      const res = await mcpCall('update-share', {
        share_id: shareId,
        cap: { calls: 100, window: 'rolling_1h' },
      });
      expect(res.status).toBe(200);
      expect(parseResult(res).cap).toEqual({
        calls: 100,
        window: 'rolling_1h',
      });
    });

    test('list-shares returns the published share', async () => {
      const res = await mcpCall('list-shares', { project_id: projectId });
      expect(res.status).toBe(200);
      const ids = parseResult(res).data.map((share: { id: string }) => {
        return share.id;
      });
      expect(ids).toContain(shareId);
    });

    test('get-share returns the share with its projection', async () => {
      const res = await mcpCall('get-share', { share_id: shareId });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(shareId);
      expect(result.projection.name).toBe('mcp-shared');
    });

    test('accept-share, list-share-references, suspend-share, resume-share and revoke-share', async () => {
      const accepted = parseResult(
        await mcpCall('accept-share', {
          share_id: shareId,
          project_id: granteeProjectId,
        })
      );
      expect(accepted.status).toBe('active');

      const references = parseResult(
        await mcpCall('list-share-references', {
          share_id: shareId,
          project_id: granteeProjectId,
        })
      );
      expect(references.data).toEqual([]);

      const listed = parseResult(
        await mcpCall('list-share-acceptances', { share_id: shareId })
      );
      expect(listed.data).toHaveLength(1);

      expect(
        parseResult(await mcpCall('suspend-share', { share_id: shareId }))
          .suspended_at
      ).not.toBeNull();
      expect(
        parseResult(await mcpCall('resume-share', { share_id: shareId }))
          .suspended_at
      ).toBeNull();

      const cut = parseResult(
        await mcpCall('revoke-share-acceptance', {
          share_id: shareId,
          acceptance_id: accepted.id,
        })
      );
      expect(cut.revoked_by).toBe('publisher');

      const deleted = await mcpCall('delete-share-acceptance', {
        share_id: shareId,
        acceptance_id: accepted.id,
      });
      expect(deleted.status).toBe(200);

      expect(
        parseResult(await mcpCall('revoke-share', { share_id: shareId }))
          .revoked_at
      ).not.toBeNull();
    });

    test('delete-share deletes the share', async () => {
      const res = await mcpCall('delete-share', { share_id: shareId });
      expect(res.status).toBe(200);
    });
  });

  // ── AI Providers ──────────────────────────────────────────────────────────

  describe('AI Providers tools', () => {
    let testAiProviderId: string;
    let createAiProviderResult: { id: string; [key: string]: unknown };

    beforeAll(async () => {
      const res = await mcpCall('create-ai-provider', {
        project_id: projectId,
        name: 'Test Provider',
        provider: 'ollama',
        default_model: 'llama3',
      });
      createAiProviderResult = parseResult(res);
      testAiProviderId = createAiProviderResult.id;
    });

    test('create-ai-provider creates a provider', () => {
      expect(createAiProviderResult.id).toBeDefined();
    });

    test('list-ai-providers returns results', async () => {
      const res = await mcpCall('list-ai-providers');
      expect(res.status).toBe(200);
    });

    test('get-ai-provider returns the provider', async () => {
      const res = await mcpCall('get-ai-provider', {
        ai_provider_id: testAiProviderId,
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(testAiProviderId);
    });

    test('update-ai-provider updates the name', async () => {
      const res = await mcpCall('update-ai-provider', {
        ai_provider_id: testAiProviderId,
        name: 'Test Provider Updated',
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(testAiProviderId);
    });

    test('delete-ai-provider deletes the provider', async () => {
      const res = await mcpCall('delete-ai-provider', {
        ai_provider_id: testAiProviderId,
      });
      expect(res.status).toBe(200);
    });
  });

  // ── Chats ─────────────────────────────────────────────────────────────────

  describe('Chats tools', () => {
    let chatId: string;
    let createChatResult: { id: string; [key: string]: unknown };

    beforeAll(async () => {
      const res = await mcpCall('create-chat', {
        project_id: projectId,
        ai_provider_id: chatAiProviderId,
        name: 'MCP Chat',
      });
      createChatResult = parseResult(res);
      chatId = createChatResult.id;
    });

    test('create-chat creates a chat', () => {
      expect(createChatResult.id).toBeDefined();
    });

    test('list-chats returns results', async () => {
      const res = await mcpCall('list-chats');
      expect(res.status).toBe(200);
    });

    test('get-chat returns the chat', async () => {
      const res = await mcpCall('get-chat', { chat_id: chatId });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(chatId);
    });

    test('delete-chat deletes the chat', async () => {
      const res = await mcpCall('delete-chat', { chat_id: chatId });
      expect(res.status).toBe(200);
    });

    // create-chat-completion is skipped because it requires a live AI service.
  });

  // ── Tools ───────────────────────────────────────────────────────────────

  describe('Tools tools', () => {
    let toolId: string;
    let createToolResult: { id: string; [key: string]: unknown };

    beforeAll(async () => {
      const res = await mcpCall('create-tool', {
        project_id: projectId,
        name: 'mcp-test-tool',
        type: 'http',
        description: 'A test tool',
        execute: { url: 'https://example.com/hook' },
      });
      createToolResult = parseResult(res);
      toolId = createToolResult.id;
    });

    test('create-tool creates a tool', () => {
      expect(createToolResult.id).toBeDefined();
    });

    test('list-tools returns results', async () => {
      const res = await mcpCall('list-tools');
      expect(res.status).toBe(200);
    });

    test('get-tool returns the tool', async () => {
      const res = await mcpCall('get-tool', { tool_id: toolId });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(toolId);
    });

    test('update-tool updates the tool', async () => {
      const res = await mcpCall('update-tool', {
        tool_id: toolId,
        name: 'mcp-test-tool-renamed',
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(toolId);
    });

    test('delete-tool deletes the tool', async () => {
      const res = await mcpCall('delete-tool', { tool_id: toolId });
      expect(res.status).toBe(200);
      const text = res.body.result?.content?.[0]?.text;
      expect(typeof text).toBe('string');
      expect(text.length).toBeGreaterThan(0);
    });
  });

  // ── Agents ──────────────────────────────────────────────────────────────
  // create-agent-generation is skipped because it requires a live AI service.

  describe('Agents tools', () => {
    let agentId: string;
    let createAgentResult: { id: string; [key: string]: unknown };

    beforeAll(async () => {
      const res = await mcpCall('create-agent', {
        project_id: projectId,
        ai_provider_id: chatAiProviderId,
        name: 'MCP Agent',
      });
      createAgentResult = parseResult(res);
      agentId = createAgentResult.id;
    });

    test('create-agent creates an agent', () => {
      expect(createAgentResult.id).toBeDefined();
    });

    test('list-agents returns results', async () => {
      const res = await mcpCall('list-agents');
      expect(res.status).toBe(200);
    });

    test('get-agent returns the agent', async () => {
      const res = await mcpCall('get-agent', { agent_id: agentId });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(agentId);
    });

    test('update-agent updates the agent', async () => {
      const res = await mcpCall('update-agent', {
        agent_id: agentId,
        name: 'MCP Agent Renamed',
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(agentId);
    });

    test('list-agent-traces returns results', async () => {
      const res = await mcpCall('list-agent-traces');
      expect(res.status).toBe(200);
    });

    test('delete-agent deletes the agent', async () => {
      const res = await mcpCall('delete-agent', { agent_id: agentId });
      expect(res.status).toBe(200);
    });
  });

  // ── Generations ────────────────────────────────────────────────────────
  // create-agent-generation is skipped (needs a live AI service); seed a
  // generation record directly so the read + update tools can be exercised.

  describe('Generations tools', () => {
    let genAgentId: string;
    let mcpGenerationId: string;

    beforeAll(async () => {
      const agentRes = await mcpCall('create-agent', {
        project_id: projectId,
        ai_provider_id: chatAiProviderId,
        name: 'MCP Generations Agent',
      });
      genAgentId = parseResult(agentRes).id;

      const project = await db.Project.findOne({
        where: { publicId: projectId },
      });
      const internalProjectId = project!.id;

      mcpGenerationId = `gen_mcp_${Date.now()}`;
      await createGenerationRecord({
        authority: null,
        actsAsAgent: null,
        clock: null,
        systemAdditions: null,
        publicId: mcpGenerationId,
        projectId: internalProjectId,
        agentId: genAgentId,
        traceId: `trc_mcp_gen_${Date.now()}`,
      });
    });

    test('list-generations returns the seeded generation', async () => {
      const res = await mcpCall('list-generations', {
        agent_id: genAgentId,
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(
        result.data.some((g: { id: string }) => {
          return g.id === mcpGenerationId;
        })
      ).toBe(true);
    });

    test('update-generation attaches caller metadata', async () => {
      const res = await mcpCall('update-generation', {
        generation_id: mcpGenerationId,
        metadata: { playbook: 'refunds-v3' },
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(mcpGenerationId);
      expect(result.metadata.playbook).toBe('refunds-v3');
    });
  });

  // ── Webhooks ───────────────────────────────────────────────────────────

  describe('Webhooks tools', () => {
    let webhookId: string;
    let createWebhookResult: {
      id: string;
      name: string;
      secret?: string;
      [key: string]: unknown;
    };

    beforeAll(async () => {
      const res = await mcpCall('create-webhook', {
        project_id: projectId,
        name: 'MCP Webhook',
        url: 'https://example.com/mcp-hook',
        events: ['file.*'],
        policy_ids: [await createAllowAllPolicy({ adminToken })],
      });
      createWebhookResult = parseResult(res);
      webhookId = createWebhookResult.id;
    });

    test('create-webhook creates a webhook', () => {
      expect(createWebhookResult.id).toBeDefined();
      expect(createWebhookResult.name).toBe('MCP Webhook');
      expect(createWebhookResult.secret).toBeDefined();
    });

    test('list-webhooks returns results', async () => {
      const res = await mcpCall('list-webhooks', { project_id: projectId });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(Array.isArray(result.data)).toBe(true);
      expect(result.data.length).toBeGreaterThan(0);
    });

    test('get-webhook returns the webhook', async () => {
      const res = await mcpCall('get-webhook', {
        webhook_id: webhookId,
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(webhookId);
    });

    test('update-webhook updates the webhook', async () => {
      const res = await mcpCall('update-webhook', {
        webhook_id: webhookId,
        name: 'MCP Webhook Updated',
        active: false,
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.name).toBe('MCP Webhook Updated');
      expect(result.active).toBe(false);
    });

    test('rotate-webhook-secret returns new secret', async () => {
      const res = await mcpCall('rotate-webhook-secret', {
        webhook_id: webhookId,
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.secret).toBeDefined();
    });

    test('list-webhook-deliveries returns results', async () => {
      const res = await mcpCall('list-webhook-deliveries', {
        webhook_id: webhookId,
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.data).toBeDefined();
      expect(Array.isArray(result.data)).toBe(true);
    });

    test('delete-webhook deletes the webhook', async () => {
      const res = await mcpCall('delete-webhook', {
        project_id: projectId,
        webhook_id: webhookId,
      });
      expect(res.status).toBe(200);
    });
  });

  // ── Triggers ───────────────────────────────────────────────────────────────

  describe('Triggers tools', () => {
    let triggerOrchestrationId: string;
    let manualTriggerId: string;
    let createTriggerResult: {
      id: string;
      type: string;
      target_type: string;
      secret?: string;
      [key: string]: unknown;
    };

    beforeAll(async () => {
      // Orchestration target — a single transform node runs synchronously, so a
      // manual fire reaches a terminal state without an LLM/external boundary.
      triggerOrchestrationId = (
        await authenticatedTestClient(adminToken)
          .post('/api/v1/orchestrations')
          .send({
            project_id: projectId,
            name: 'MCP Trigger Orchestration',
            nodes: [
              {
                id: 'start',
                type: 'transform',
                expression: { var: '' },
                state_mapping: { 'state.result': { var: 'output.output' } },
              },
            ],
            edges: [],
          })
      ).body.id;

      const res = await mcpCall('create-trigger', {
        project_id: projectId,
        name: 'MCP Manual Trigger',
        policy_ids: [await createAllowAllPolicy({ adminToken })],
        type: 'manual',
        target_type: 'orchestration',
        target_id: triggerOrchestrationId,
        input: { foo: 'bar' },
      });
      createTriggerResult = parseResult(res);
      manualTriggerId = createTriggerResult.id;
    });

    test('create-trigger creates a trigger', () => {
      expect(createTriggerResult.id).toMatch(/^trg_/);
      expect(createTriggerResult.type).toBe('manual');
      expect(createTriggerResult.target_type).toBe('orchestration');
      // Manual triggers have no signing secret.
      expect(createTriggerResult.secret).toBeUndefined();
    });

    test('list-triggers returns results', async () => {
      const res = await mcpCall('list-triggers', { project_id: projectId });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(Array.isArray(result.data)).toBe(true);
      expect(result.data.length).toBeGreaterThan(0);
    });

    test('get-trigger returns the trigger', async () => {
      const res = await mcpCall('get-trigger', {
        trigger_id: manualTriggerId,
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(manualTriggerId);
      expect(result.name).toBe('MCP Manual Trigger');
    });

    test('fire-trigger runs the target and records a terminal firing', async () => {
      const res = await mcpCall('fire-trigger', {
        trigger_id: manualTriggerId,
        input: { extra: 'value' },
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toMatch(/^trg_fire_/);
      expect(result.source).toBe('manual');
      expect(['completed', 'failed']).toContain(result.status);
      expect(result.acted_as.principal_type).toBe('user');
    });

    test('list-trigger-firings returns results', async () => {
      const res = await mcpCall('list-trigger-firings', {
        trigger_id: manualTriggerId,
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(Array.isArray(result.data)).toBe(true);
      expect(result.data.length).toBeGreaterThan(0);
    });

    test('get-trigger-firing returns the firing', async () => {
      const list = parseResult(
        await mcpCall('list-trigger-firings', {
          trigger_id: manualTriggerId,
        })
      );
      const firingId = list.data[0].id;
      const res = await mcpCall('get-trigger-firing', { firing_id: firingId });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(firingId);
      expect(result.trigger_id).toBe(manualTriggerId);
    });

    test('update-trigger updates the trigger', async () => {
      const res = await mcpCall('update-trigger', {
        trigger_id: manualTriggerId,
        name: 'MCP Manual Trigger Updated',
        active: false,
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.name).toBe('MCP Manual Trigger Updated');
      expect(result.active).toBe(false);
    });

    test('get-trigger-secret and rotate-trigger-secret work for a webhook trigger', async () => {
      const created = parseResult(
        await mcpCall('create-trigger', {
          project_id: projectId,
          name: 'MCP Webhook Trigger',
          policy_ids: [await createAllowAllPolicy({ adminToken })],
          type: 'webhook',
          target_type: 'orchestration',
          target_id: triggerOrchestrationId,
        })
      );
      const webhookTriggerId = created.id;
      // Webhook triggers return a secret on create.
      expect(created.secret).toBeDefined();

      const secret = parseResult(
        await mcpCall('get-trigger-secret', { trigger_id: webhookTriggerId })
      );
      expect(secret.secret).toBeDefined();

      const rotated = parseResult(
        await mcpCall('rotate-trigger-secret', {
          trigger_id: webhookTriggerId,
        })
      );
      expect(rotated.secret).toBeDefined();
      expect(rotated.secret).not.toBe(secret.secret);
    });

    test('delete-trigger deletes the trigger', async () => {
      const res = await mcpCall('delete-trigger', {
        trigger_id: manualTriggerId,
      });
      expect(res.status).toBe(200);
    });
  });

  // ── Sessions ─────────────────────────────────────────────────────────────

  describe('Sessions tools', () => {
    let sessionAgentId: string;
    let sessionId: string;
    let createSessionResult: {
      id: string;
      agent_id: string;
      conversation_id: string;
      [key: string]: unknown;
    };

    beforeAll(async () => {
      const agentRes = await mcpCall('create-agent', {
        project_id: projectId,
        ai_provider_id: chatAiProviderId,
        name: 'MCP Session Agent',
      });
      sessionAgentId = parseResult(agentRes).id;

      const res = await mcpCall('create-session', {
        agent_id: sessionAgentId,
        name: 'MCP Test Session',
      });
      createSessionResult = parseResult(res);
      sessionId = createSessionResult.id;
    });

    test('create-session creates a session', () => {
      expect(createSessionResult.id).toMatch(/^sess_/);
      expect(createSessionResult.agent_id).toBe(sessionAgentId);
      expect(createSessionResult.conversation_id).toBeDefined();
    });

    test('create-session accepts toolContext', async () => {
      const res = await mcpCall('create-session', {
        agent_id: sessionAgentId,
        tool_context: { userId: 'u1' },
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      const stored = await db.Session.findOne({
        where: { publicId: result.id },
      });
      expect(stored?.toolContext).toEqual({ userId: 'u1' });
    });

    // A `toolContext` key is an HTTP header name, not a naturali engine field name, so
    // rewriting it on the way in changes which header the tool receives.
    test('create-session preserves non-camelCase toolContext keys verbatim', async () => {
      const toolContext = {
        tenant_external_id: 'snake',
        'tenant-external-id': 'kebab',
        PascalKey: 'pascal',
      };

      const created = await mcpCall('create-session', {
        agent_id: sessionAgentId,
        tool_context: toolContext,
      });
      expect(created.status).toBe(200);

      const stored = await db.Session.findOne({
        where: { publicId: parseResult(created).id },
      });
      expect(stored?.toolContext).toEqual(toolContext);
    });

    // Over MCP as over REST: the bag is what the session's tools authorize
    // with, so no read hands it back.
    test('no session read returns the bag', async () => {
      const created = await mcpCall('create-session', {
        agent_id: sessionAgentId,
        tool_context: { ocaToken: TOOL_CONTEXT_TOKEN },
      });
      expect(created.status).toBe(200);
      expect(JSON.stringify(parseResult(created))).not.toContain(
        TOOL_CONTEXT_TOKEN
      );

      const fetched = await mcpCall('get-session', {
        session_id: parseResult(created).id,
      });
      expect(fetched.status).toBe(200);
      expect(JSON.stringify(parseResult(fetched))).not.toContain(
        TOOL_CONTEXT_TOKEN
      );
    });

    test('list-sessions filtered by agentId returns sessions', async () => {
      const res = await mcpCall('list-sessions', {
        agent_id: sessionAgentId,
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(Array.isArray(result.data)).toBe(true);
      expect(result.data.length).toBeGreaterThan(0);
    });

    test('get-session returns session details', async () => {
      const res = await mcpCall('get-session', {
        session_id: sessionId,
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(sessionId);
      expect(result.name).toBe('MCP Test Session');
    });

    test('add-session-message adds a user message and returns 201 body', async () => {
      const res = await mcpCall('add-session-message', {
        session_id: sessionId,
        message: 'hello from mcp session',
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.role).toBe('user');
      expect(result.content).toBe('hello from mcp session');
    });

    test('list-session-messages reads the session history', async () => {
      const session = parseResult(
        await mcpCall('create-session', { agent_id: sessionAgentId })
      );
      await mcpCall('add-session-message', {
        session_id: session.id,
        message: 'history through the session',
      });

      const res = await mcpCall('list-session-messages', {
        session_id: session.id,
      });

      expect(res.status).toBe(200);
      const listed = parseResult(res);
      expect(listed.data).toHaveLength(1);
      expect(listed.data[0]).toMatchObject({
        role: 'user',
        content: 'history through the session',
      });
    });

    test('generate-session-response answers the stored message record', async () => {
      const session = parseResult(
        await mcpCall('create-session', { agent_id: sessionAgentId })
      );
      await mcpCall('add-session-message', {
        session_id: session.id,
        message: 'hello',
      });
      mockCreateGeneration.mockResolvedValueOnce({
        id: 'gen_mcp_session_reply',
        traceId: 'trace_mcp_session_reply',
        status: 'completed',
        output: { model: 'test-model', content: 'Hi', finishReason: 'stop' },
      });

      const res = await mcpCall('generate-session-response', {
        session_id: session.id,
      });

      expect(res.status).toBe(200);
      const reply = parseResult(res);
      const listed = parseResult(
        await mcpCall('list-conversation-messages', {
          conversation_id: session.conversation_id,
        })
      );
      expect(reply.status).toBe('completed');
      expect(reply.message.document_id).toMatch(/^doc_/);
      expect(listed.data).toContainEqual(reply.message);
    });

    test('delete-session deletes the session', async () => {
      const res = await mcpCall('delete-session', {
        session_id: sessionId,
      });
      expect(res.status).toBe(200);
    });
  });

  // ── Policies ─────────────────────────────────────────────────────────────

  describe('Policies tools', () => {
    let mcpPolicyId: string;
    let createPolicyResult: {
      id: string;
      name: string;
      document: { statement: Array<{ action: string[] }> };
      [key: string]: unknown;
    };

    beforeAll(async () => {
      const res = await mcpCall('create-policy', {
        name: 'MCP Test Policy',
        document: {
          statement: [{ effect: 'Allow', action: ['files:GetFile'] }],
        },
      });
      createPolicyResult = parseResult(res);
      mcpPolicyId = createPolicyResult.id;
    });

    test('create-policy creates a policy', () => {
      expect(createPolicyResult.id).toMatch(/^pol_/);
      expect(createPolicyResult.name).toBe('MCP Test Policy');
      expect(createPolicyResult.document.statement[0].action).toContain(
        'files:GetFile'
      );
    });

    // An IAM condition must survive here too: rewriting its context key on read
    // means echoing a policy back through update-policy silently changes which
    // tag the condition selects.
    test('policy condition keys survive a read → write round-trip', async () => {
      const condition = {
        StringEquals: { 'iam:ResourceTag/cost_center': 'platform' },
      };

      const created = await mcpCall('create-policy', {
        name: 'MCP Condition Policy',
        document: {
          statement: [
            {
              effect: 'Allow',
              action: ['documents:GetDocument'],
              resource: ['*'],
              condition,
            },
          ],
        },
      });
      expect(created.status).toBe(200);
      const createdPolicy = parseResult(created);
      expect(createdPolicy.document.statement[0].condition).toEqual(condition);

      const fetched = await mcpCall('get-policy', {
        policy_id: createdPolicy.id,
      });
      expect(fetched.status).toBe(200);
      expect(parseResult(fetched).document.statement[0].condition).toEqual(
        condition
      );
    });

    test('list-policies returns results', async () => {
      const res = await mcpCall('list-policies');

      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(Array.isArray(result.data)).toBe(true);
      expect(
        result.data.some((p: { id: string }) => {
          return p.id === mcpPolicyId;
        })
      ).toBe(true);
    });

    test('get-policy returns the policy', async () => {
      const res = await mcpCall('get-policy', { policy_id: mcpPolicyId });

      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(mcpPolicyId);
      expect(result.name).toBe('MCP Test Policy');
    });

    test('update-policy updates the policy', async () => {
      const res = await mcpCall('update-policy', {
        policy_id: mcpPolicyId,
        name: 'MCP Updated Policy',
        document: {
          statement: [
            { effect: 'Allow', action: ['files:GetFile', 'files:DeleteFile'] },
          ],
        },
      });

      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(mcpPolicyId);
      expect(result.name).toBe('MCP Updated Policy');
      expect(result.document.statement[0].action).toContain('files:DeleteFile');
    });

    test('delete-policy deletes the policy', async () => {
      const res = await mcpCall('delete-policy', { policy_id: mcpPolicyId });

      expect(res.status).toBe(200);
    });
  });

  // ── API Keys ──────────────────────────────────────────────────────────────

  describe('API Keys tools', () => {
    let apiKeyPolicyId: string;
    let mcpApiKeyId: string;
    let createApiKeyResult: {
      id: string;
      name: string;
      key?: string;
      [key: string]: unknown;
    };

    beforeAll(async () => {
      const policyRes = await mcpCall('create-policy', {
        name: 'MCP API Key Policy',
        document: {
          statement: [{ effect: 'Allow', action: ['files:GetFile'] }],
        },
      });
      apiKeyPolicyId = parseResult(policyRes).id;

      const res = await mcpCall('create-api-key', {
        name: 'MCP Test Key',
        project_id: projectId,
        policy_ids: [apiKeyPolicyId],
      });
      createApiKeyResult = parseResult(res);
      mcpApiKeyId = createApiKeyResult.id;
    });

    test('create-api-key creates a key', () => {
      expect(createApiKeyResult.id).toMatch(/^key_/);
      expect(createApiKeyResult.name).toBe('MCP Test Key');
      expect(createApiKeyResult.key).toMatch(/^sk_/); // only at creation
    });

    test('get-api-key returns the key', async () => {
      const res = await mcpCall('get-api-key', { api_key_id: mcpApiKeyId });

      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(mcpApiKeyId);
      expect(result.name).toBe('MCP Test Key');
      expect(result.key).toBeUndefined(); // not returned after creation
      expect(result.project_id).toBe(projectId);
      expect(result.policy_ids).toContain(apiKeyPolicyId);
    });

    test('update-api-key updates the key', async () => {
      const res = await mcpCall('update-api-key', {
        api_key_id: mcpApiKeyId,
        name: 'MCP Updated Key',
      });

      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(mcpApiKeyId);
      expect(result.name).toBe('MCP Updated Key');
    });

    test('delete-api-key deletes the key', async () => {
      const res = await mcpCall('delete-api-key', {
        api_key_id: mcpApiKeyId,
      });

      expect(res.status).toBe(200);
    });
  });

  // ── Traces ───────────────────────────────────────────────────────────────

  describe('Traces tools', () => {
    let tracesAgentId: string;
    let tracesProjectDbId: number;
    let mcpTraceId: string;
    let mcpChildTraceId: string;

    beforeAll(async () => {
      const agentRes = await mcpCall('create-agent', {
        project_id: projectId,
        ai_provider_id: chatAiProviderId,
        name: 'MCP Traces Agent',
      });
      tracesAgentId = parseResult(agentRes).id;

      const project = await db.Project.findOne({
        where: { publicId: projectId },
      });
      const internalProjectId = project!.id;
      tracesProjectDbId = internalProjectId;

      mcpTraceId = `trc_mcp_root_${Date.now()}`;
      mcpChildTraceId = `trc_mcp_child_${Date.now()}`;

      await saveTrace({
        traceId: mcpTraceId,
        projectId: internalProjectId,
        projectPublicId: projectId,
        agentId: tracesAgentId,
        generationId: 'gen_test_steps',
        steps: [{ type: 'text-delta', text: 'hello' }],
      });

      await saveTrace({
        traceId: mcpChildTraceId,
        projectId: internalProjectId,
        projectPublicId: projectId,
        agentId: tracesAgentId,
        generationId: 'gen_test_steps',
        steps: [{ type: 'text-delta', text: 'world' }],
        parentTraceId: mcpTraceId,
        rootTraceId: mcpTraceId,
      });
    });

    test('list-traces returns results after seeding', async () => {
      const res = await mcpCall('list-traces', { project_id: projectId });

      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(Array.isArray(result.data)).toBe(true);
      expect(
        result.data.some((t: { id: string }) => {
          return t.id === mcpTraceId;
        })
      ).toBe(true);
    });

    test('get-trace returns the trace', async () => {
      const res = await mcpCall('get-trace', { trace_id: mcpTraceId });

      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(mcpTraceId);
      expect(result.project_id).toBe(projectId);
    });

    test('list-traces pages the direct children of a trace', async () => {
      const res = await mcpCall('list-traces', {
        project_id: projectId,
        parent_trace_id: mcpTraceId,
      });

      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.data).toHaveLength(1);
      expect(result.data[0].id).toBe(mcpChildTraceId);
    });

    test('get-trace-tree returns tree with child', async () => {
      const res = await mcpCall('get-trace-tree', { trace_id: mcpTraceId });

      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(mcpTraceId);
      expect(Array.isArray(result.children)).toBe(true);
      expect(result.children).toHaveLength(1);
      expect(result.children[0].id).toBe(mcpChildTraceId);
    });

    // Destructive, so it runs on its own trace rather than the shared fixture.
    test('purge-trace-content redacts the trace and returns the skeleton', async () => {
      const purgeTraceId = 'trc_mcp_purge_001';
      const purgeGenerationId = 'gen_mcp_purge_001';
      await createGenerationRecord({
        authority: null,
        actsAsAgent: null,
        clock: null,
        systemAdditions: null,
        publicId: purgeGenerationId,
        projectId: tracesProjectDbId,
        agentId: tracesAgentId,
        traceId: purgeTraceId,
      });
      await saveTrace({
        traceId: purgeTraceId,
        projectId: tracesProjectDbId,
        projectPublicId: projectId,
        agentId: tracesAgentId,
        generationId: purgeGenerationId,
        steps: [{ type: 'text-delta', text: 'purge me' }],
      });

      const res = await mcpCall('purge-trace-content', {
        trace_id: purgeTraceId,
      });

      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.id).toBe(purgeTraceId);
      expect(result.content_redacted_at).not.toBeNull();
      expect(result.file_id).toBeNull();
      // Skeleton survives — a purged trace is readable, not a 404.
      expect(result.step_count).toBe(1);
    });
  });

  // ── Docs ─────────────────────────────────────────────────────────────────

  describe('Docs tools', () => {
    const MOCK_LLMS_TXT =
      '# naturali engine Documentation\n\n- [Agents](https://naturali.ai/engine/docs/modules/agents)\n';
    const MOCK_PAGE = '# Agents\n\nAgents are the core reasoning units.\n';

    let fetchSpy: jest.SpyInstance;

    beforeEach(() => {
      fetchSpy = jest
        .spyOn(global, 'fetch')
        .mockImplementation(async (url: Parameters<typeof fetch>[0]) => {
          const urlStr = url.toString();
          if (urlStr.endsWith('/llms.txt')) {
            return new Response(MOCK_LLMS_TXT, { status: 200 });
          }
          if (urlStr.includes('naturali.ai/engine')) {
            return new Response(MOCK_PAGE, { status: 200 });
          }
          return new Response('Not Found', { status: 404 });
        });
    });

    afterEach(() => {
      fetchSpy.mockRestore();
    });

    test('get-docs returns the documentation index', async () => {
      const res = await mcpCall('get-docs');
      expect(res.status).toBe(200);
      const text = res.body.result?.content?.[0]?.text;
      expect(typeof text).toBe('string');
      expect(text).toContain('naturali engine Documentation');
    });

    test('get-doc-page returns page content for a valid docs URL', async () => {
      const res = await mcpCall('get-doc-page', {
        url: 'https://naturali.ai/engine/docs/modules/agents',
      });
      expect(res.status).toBe(200);
      const text = res.body.result?.content?.[0]?.text;
      expect(typeof text).toBe('string');
      expect(text).toContain('Agents');
    });

    test('get-docs returns an error when the fetch fails', async () => {
      fetchSpy.mockImplementation(async () => {
        return new Response('Gone', { status: 503 });
      });
      const res = await mcpCall('get-docs');
      expect(res.status).toBe(200);
      expect(res.body.result?.isError).toBe(true);
    });

    test('get-doc-page returns an error for an invalid URL', async () => {
      const res = await mcpCall('get-doc-page', { url: 'not-a-url' });
      expect(res.status).toBe(200);
      expect(res.body.result?.isError).toBe(true);
    });

    test('get-doc-page returns an error for a URL from a different domain', async () => {
      const res = await mcpCall('get-doc-page', {
        url: 'https://evil.example.com/steal',
      });
      expect(res.status).toBe(200);
      expect(res.body.result?.isError).toBe(true);
    });

    test('get-doc-page returns an error when the page fetch fails', async () => {
      fetchSpy.mockImplementation(async () => {
        return new Response('Not Found', { status: 404 });
      });
      const res = await mcpCall('get-doc-page', {
        url: 'https://naturali.ai/engine/docs/modules/missing',
      });
      expect(res.status).toBe(200);
      expect(res.body.result?.isError).toBe(true);
    });
  });

  // ── Orchestrations ───────────────────────────────────────────────────────

  describe('Orchestration tools', () => {
    test('validate-orchestration returns valid=true for a sound graph', async () => {
      const res = await mcpCall('validate-orchestration', {
        nodes: [
          {
            id: 'a',
            type: 'transform',
            expression: 1,
            state_mapping: { 'state.step1': { var: 'output.result' } },
          },
          {
            id: 'b',
            type: 'transform',
            expression: 1,
            input_mapping: { val: { var: 'step1' } },
          },
        ],
        edges: [{ from: 'a', to: 'b' }],
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.valid).toBe(true);
    });

    test('list-orchestration-run-node-executions pages a run', async () => {
      const orchestration = await authenticatedTestClient(adminToken)
        .post('/api/v1/orchestrations')
        .send({
          project_id: projectId,
          name: 'mcp node executions',
          nodes: [
            { id: 'one', type: 'transform', expression: 1 },
            { id: 'two', type: 'transform', expression: 2 },
          ],
          edges: [{ from: 'one', to: 'two' }],
        });
      const run = await authenticatedTestClient(adminToken)
        .post('/api/v1/orchestration-runs')
        .send({ wait: true, orchestration_id: orchestration.body.id });
      expect(run.body.status).toBe('completed');

      const first = parseResult(
        await mcpCall('list-orchestration-run-node-executions', {
          orchestration_run_id: run.body.id,
          limit: 1,
        })
      );
      const res = await mcpCall('list-orchestration-run-node-executions', {
        orchestration_run_id: run.body.id,
        limit: 1,
        cursor: first.next_cursor,
      });

      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.next_cursor).toBeNull();
      expect(result.data[0].node_id).toBe('two');
    });

    test('validate-orchestration reports problems for an invalid graph', async () => {
      const res = await mcpCall('validate-orchestration', {
        nodes: [{ id: 'a', type: 'agent' }],
        edges: [{ from: 'a', to: 'ghost' }],
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.valid).toBe(false);
      expect(result.problems).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'UNKNOWN_NODE',
            path: 'edges[0].to',
          }),
        ])
      );
    });

    test('get-orchestration surfaces a readable not-found message', async () => {
      const res = await mcpCall('get-orchestration', {
        orchestration_id: 'orch_doesnotexist',
      });
      expect(res.status).toBe(200);
      expect(res.body.result?.isError).toBe(true);
      const text = res.body.result?.content?.[0]?.text;
      expect(text).not.toContain('[object Object]');
      expect(text).toMatch(/not found/i);
    });

    test('update-orchestration on a nonexistent id surfaces a readable message, not [object Object]', async () => {
      const res = await mcpCall('update-orchestration', {
        orchestration_id: 'orch_doesnotexist',
        name: 'renamed',
      });
      expect(res.status).toBe(200);
      expect(res.body.result?.isError).toBe(true);
      const text = res.body.result?.content?.[0]?.text;
      expect(text).not.toContain('[object Object]');
      expect(text).toMatch(/not found/i);
    });

    test('delete-orchestration on a nonexistent id surfaces a readable message, not [object Object]', async () => {
      const res = await mcpCall('delete-orchestration', {
        orchestration_id: 'orch_doesnotexist',
      });
      expect(res.status).toBe(200);
      expect(res.body.result?.isError).toBe(true);
      const text = res.body.result?.content?.[0]?.text;
      expect(text).not.toContain('[object Object]');
      expect(text).toMatch(/not found/i);
    });
  });

  // ── Ingestion Rules ────────────────────────────────────────────────────────
  describe('Ingestion Rules tools', () => {
    let ruleToolId: string;
    let ruleId: string;
    let createRuleResult: {
      id: string;
      content_type_glob: string;
      tool_id: string;
      [key: string]: unknown;
    };

    beforeAll(async () => {
      const toolRes = await mcpCall('create-tool', {
        project_id: projectId,
        name: 'mcp-ocr-http',
        type: 'http',
        execute: { url: 'https://example.test/ocr', method: 'POST' },
      });
      ruleToolId = parseResult(toolRes).id;

      const res = await mcpCall('create-ingestion-rule', {
        policy_ids: grant,
        project_id: projectId,
        content_type_glob: 'image/*',
        tool_id: ruleToolId,
        file_delivery: 'base64',
        chunk_strategy: 'whole',
      });
      createRuleResult = parseResult(res);
      ruleId = createRuleResult.id;
    });

    test('create-ingestion-rule creates a rule', () => {
      expect(createRuleResult.id).toMatch(/^igr_/);
      expect(createRuleResult.content_type_glob).toBe('image/*');
      expect(createRuleResult.tool_id).toBe(ruleToolId);
    });

    test('list-ingestion-rules returns the rule', async () => {
      const res = await mcpCall('list-ingestion-rules', {
        project_id: projectId,
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(Array.isArray(result.data)).toBe(true);
      expect(
        result.data.some((r: { id: string }) => {
          return r.id === ruleId;
        })
      ).toBe(true);
    });

    test('get-ingestion-rule returns the rule', async () => {
      const res = await mcpCall('get-ingestion-rule', {
        ingestion_rule_id: ruleId,
      });
      expect(res.status).toBe(200);
      expect(parseResult(res).id).toBe(ruleId);
    });

    test('delete-ingestion-rule removes the rule', async () => {
      const res = await mcpCall('delete-ingestion-rule', {
        ingestion_rule_id: ruleId,
      });
      expect(res.status).toBe(200);
    });
  });

  // A guardrail `document` and an evaluation `context_snapshot` are free-form
  // bags whose keys are contract fields and fully-qualified var paths. A
  // key-blind transform mangled both, breaking read→write round-trips and the
  // audit-key contract.
  describe('Guardrails', () => {
    let guardrailId: string;

    beforeAll(async () => {
      const res = await mcpCall('create-guardrail', {
        project_id: projectId,
        name: 'MCP Guardrail',
        document: {
          class: {
            if: [{ '<': [{ var: 'args.amount' }, 500] }, 'B', 'C'],
          },
          default_class: 'C',
          guard: {
            and: [
              {
                '<=': [
                  { var: 'args.amount' },
                  { var: 'context.max_daily_budget' },
                ],
              },
              { '<': [{ var: 'runtime.projects.cost_usd.24h' }, 1000] },
            ],
          },
          expires_in: 259200,
        },
      });
      expect(res.status).toBe(200);
      guardrailId = parseResult(res).id;
    });

    test('get-guardrail preserves document contract keys verbatim (snake_case)', async () => {
      const res = await mcpCall('get-guardrail', {
        guardrail_id: guardrailId,
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      // Contract fields stay snake_case — not camelCased to defaultClass/expiresIn.
      expect(result.document.default_class).toBe('C');
      expect(result.document.expires_in).toBe(259200);
      expect(result.document.defaultClass).toBeUndefined();
      expect(result.document.expiresIn).toBeUndefined();
      // The guardrail's own naturali engine fields are snake_case too.
      expect(result.context_mode).toBe('merge');
    });

    test('a document read via MCP can be written back without a 400', async () => {
      const getRes = await mcpCall('get-guardrail', {
        guardrail_id: guardrailId,
      });
      const document = parseResult(getRes).document;
      // Echo the exact document back: a read carrying `defaultClass` would be
      // rejected as an unknown field.
      const updRes = await mcpCall('update-guardrail', {
        guardrail_id: guardrailId,
        document,
      });
      expect(updRes.status).toBe(200);
      expect(updRes.body.result?.isError).toBeFalsy();
      const updated = parseResult(updRes);
      expect(updated.document.default_class).toBe('C');
    });

    test('list-guardrail-versions returns the archive newest first', async () => {
      const res = await mcpCall('list-guardrail-versions', {
        guardrail_id: guardrailId,
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.data.length).toBeGreaterThanOrEqual(1);
      expect(result.data[0].guardrail_id).toBe(guardrailId);
      // The archived config carries the document as a value — its contract keys
      // survive the MCP round trip uncased, same as the live read above.
      expect(result.data[0].config.document.default_class).toBe('C');
      expect(result.data[0].config.document.defaultClass).toBeUndefined();
    });

    test('get-guardrail-version returns one archived config', async () => {
      const res = await mcpCall('get-guardrail-version', {
        guardrail_id: guardrailId,
        version: 1,
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.version).toBe(1);
      expect(result.config.document.default_class).toBe('C');
    });

    test('restore-guardrail-version appends rather than rewinding', async () => {
      const tightened = await mcpCall('update-guardrail', {
        guardrail_id: guardrailId,
        document: { class: 'D' },
      });
      expect(tightened.status).toBe(200);
      const bumped = parseResult(tightened).version;

      const res = await mcpCall('restore-guardrail-version', {
        guardrail_id: guardrailId,
        version: 1,
      });
      expect(res.status).toBe(200);
      const restored = parseResult(res);
      expect(restored.version).toBe(bumped + 1);
      expect(restored.document.default_class).toBe('C');
    });

    test('evaluate-guardrail keeps context_snapshot var-path keys verbatim', async () => {
      const res = await mcpCall('evaluate-guardrail', {
        guardrail_id: guardrailId,
        args: { amount: 100 },
        guardrail_context: { max_daily_budget: 500 },
      });
      expect(res.status).toBe(200);
      const result = parseResult(res);
      expect(result.class).toBe('B');
      expect(result.decision).toBe('execute');
      const keys = Object.keys(result.context_snapshot);
      // Var paths are a fixed contract — snake_case, matching the runtime.* catalog.
      expect(keys).toContain('args.amount');
      expect(keys).toContain('context.max_daily_budget');
      expect(keys).toContain('runtime.projects.cost_usd.24h');
      // Not camel-mangled to non-catalog names.
      expect(keys).not.toContain('context.maxDailyBudget');
      expect(keys).not.toContain('runtime.projects.costUsd.24h');
    });

    test('delete-guardrail removes the guardrail', async () => {
      const res = await mcpCall('delete-guardrail', {
        guardrail_id: guardrailId,
      });
      expect(res.status).toBe(200);
    });
  });

  // ── Evaluations ────────────────────────────────────────────────────────────

  describe('Evaluations', () => {
    let datasetId: string;
    let evalAgentId: string;
    let evalId: string;

    beforeAll(async () => {
      const datasetRes = await mcpCall('create-dataset', {
        project_id: projectId,
        name: 'MCP Dataset',
        description: 'Curated through the MCP surface',
      });
      expect(datasetRes.status).toBe(200);
      datasetId = parseResult(datasetRes).id;

      const agentRes = await mcpCall('create-agent', {
        project_id: projectId,
        ai_provider_id: chatAiProviderId,
        name: 'MCP Eval Agent',
      });
      expect(agentRes.status).toBe(200);
      evalAgentId = parseResult(agentRes).id;
    });

    test('create-dataset returns a dataset with a public id', () => {
      expect(datasetId).toMatch(/^dset_/);
    });

    test('create-dataset-item stores message-shaped input verbatim', async () => {
      const res = await mcpCall('create-dataset-item', {
        dataset_id: datasetId,
        input: [{ role: 'user', content: 'When is my invoice issued?' }],
        expected_output: 'On the first of each month.',
        metadata: { topic: 'billing' },
      });

      expect(res.status).toBe(200);
      const item = parseResult(res);
      expect(item.id).toMatch(/^dsit_/);
      // Field names reach the tool exactly as the spec declares them.
      expect(item.expected_output).toBe('On the first of each month.');
      expect(item.metadata).toEqual({ topic: 'billing' });
    });

    test('list-datasets and list-dataset-items page the fixtures', async () => {
      const datasets = await mcpCall('list-datasets', {
        project_id: projectId,
      });
      expect(datasets.status).toBe(200);
      expect(parseResult(datasets).data.length).toBeGreaterThan(0);

      const items = await mcpCall('list-dataset-items', {
        dataset_id: datasetId,
      });
      expect(items.status).toBe(200);
      expect(parseResult(items).data).toHaveLength(1);
    });

    test('create-dataset-item-from-generation curates a completed turn', async () => {
      // Its own dataset, so the item-count assertion above stays about the
      // fixtures it authored. The generation is seeded rather than run, matching
      // how the Generations tools above are exercised without a live AI service.
      const curatedDataset = parseResult(
        await mcpCall('create-dataset', {
          project_id: projectId,
          name: 'MCP Curated Dataset',
        })
      );

      const project = await db.Project.findOne({
        where: { publicId: projectId },
      });
      const generationPublicId = `gen_mcpcur_${Date.now()}`;
      const tracePublicId = `trc_mcpcur_${Date.now()}`;
      const input = [{ role: 'user', content: 'When is my invoice issued?' }];

      await createGenerationRecord({
        authority: null,
        actsAsAgent: null,
        clock: null,
        systemAdditions: null,
        publicId: generationPublicId,
        projectId: project!.id,
        agentId: evalAgentId,
        traceId: tracePublicId,
        inputMessages: input,
      });
      await saveTrace({
        traceId: tracePublicId,
        projectId: project!.id,
        projectPublicId: projectId,
        agentId: evalAgentId,
        // The steps are this generation's, and saying so is what lets the turn
        // reader take its own slice out of the trace's object.
        generationId: generationPublicId,
        steps: [
          { content: [{ type: 'text', text: 'On the first of each month.' }] },
        ],
      });
      await settleTestGeneration({
        publicId: generationPublicId,
        status: 'completed',
      });

      const res = await mcpCall('create-dataset-item-from-generation', {
        dataset_id: curatedDataset.id,
        generation_id: generationPublicId,
      });

      expect(res.status).toBe(200);
      const item = parseResult(res);
      expect(item.id).toMatch(/^dsit_/);
      // Path and body arguments reach the tool under the spec's own names, and
      // the response is the REST body with nothing rewritten.
      expect(item.input).toEqual(input);
      expect(item.expected_output).toBe('On the first of each month.');
      expect(item.source_generation_id).toBe(generationPublicId);
    });

    test('create-eval binds an agent, a dataset, and scorers', async () => {
      const res = await mcpCall('create-eval', {
        policy_ids: grant,
        project_id: projectId,
        name: 'MCP Eval',
        agent_id: evalAgentId,
        dataset_id: datasetId,
        scorers: [{ type: 'contains', name: 'contains', value: 'invoice' }],
        pass_threshold: 0.5,
      });

      expect(res.status).toBe(200);
      const created = parseResult(res);
      evalId = created.id;
      expect(evalId).toMatch(/^eval_/);
      // The scorer config round-trips untouched — it is an opaque bag.
      expect(created.scorers).toEqual([
        { type: 'contains', name: 'contains', value: 'invoice' },
      ]);
      expect(created.pass_threshold).toBe(0.5);
    });

    test('create-eval accepts a group_by key', async () => {
      const res = await mcpCall('create-eval', {
        policy_ids: grant,
        project_id: projectId,
        name: 'MCP Grouped Eval',
        agent_id: evalAgentId,
        dataset_id: datasetId,
        scorers: [{ type: 'contains', name: 'contains', value: 'invoice' }],
        group_by: 'kind',
      });

      expect(res.status).toBe(200);
      expect(parseResult(res).group_by).toBe('kind');
    });

    test('get-eval and list-eval-runs read the eval back', async () => {
      const get = await mcpCall('get-eval', { eval_id: evalId });
      expect(get.status).toBe(200);
      expect(parseResult(get).agent_id).toBe(evalAgentId);

      const runs = await mcpCall('list-eval-runs', { eval_id: evalId });
      expect(runs.status).toBe(200);
      expect(parseResult(runs).data).toHaveLength(0);
    });

    test('start-eval-run queues a run through the MCP surface', async () => {
      const res = await mcpCall('start-eval-run', {
        eval_id: evalId,
        wait: false,
      });

      expect(res.status).toBe(200);
      const run = parseResult(res);
      expect(run.id).toMatch(/^evrun_/);
      expect(run.status).toBe('queued');
    });

    test('cancel-eval-run settles the queued run', async () => {
      const started = await mcpCall('start-eval-run', {
        eval_id: evalId,
        wait: false,
      });
      const runId = parseResult(started).id as string;

      const res = await mcpCall('cancel-eval-run', {
        eval_id: evalId,
        eval_run_id: runId,
      });

      expect(res.status).toBe(200);
      expect(parseResult(res).status).toBe('cancelled');
    });

    test('delete-eval and delete-dataset remove them', async () => {
      expect((await mcpCall('delete-eval', { eval_id: evalId })).status).toBe(
        200
      );
      expect(
        (await mcpCall('delete-dataset', { dataset_id: datasetId })).status
      ).toBe(200);
    });
  });

  // ── Deciders ───────────────────────────────────────────────────────────────

  describe('Deciders', () => {
    const questions = [
      {
        type: 'predicate',
        name: 'escalate',
        instructions: 'Must a person read this first?',
      },
    ];
    let deciderId: string;

    // A pipeline answering from a builtin read: deterministic, no model. It
    // reads the decider the input names and answers true once the read lands.
    const createRuleEngine = async (args: {
      name: string;
    }): Promise<string> => {
      const engineRes = await mcpCall('create-tool', {
        project_id: projectId,
        name: args.name,
        type: 'pipeline',
        description: 'Answers from the decider it reads',
        pipeline: {
          steps: [
            {
              id: 'read',
              tool: {
                name: 'read-decider',
                type: 'builtin',
                actions: ['get-decider'],
              },
              action: 'get-decider',
              input: { decider_id: { var: 'input.input.decider_id' } },
            },
          ],
          output: {
            answers: [
              {
                type: 'predicate',
                name: 'escalate',
                probability: {
                  if: [
                    {
                      '==': [
                        { var: 'steps.read.id' },
                        { var: 'input.input.decider_id' },
                      ],
                    },
                    1,
                    0,
                  ],
                },
              },
            ],
          },
        },
      });
      expect(engineRes.status).toBe(200);
      return parseResult(engineRes).id as string;
    };

    beforeAll(async () => {
      const agentRes = await mcpCall('create-agent', {
        project_id: projectId,
        ai_provider_id: chatAiProviderId,
        name: 'MCP Decider Agent',
      });
      expect(agentRes.status).toBe(200);

      const deciderRes = await mcpCall('create-decider', {
        policy_ids: grant,
        project_id: projectId,
        name: 'mcp-triage',
        answerer: { type: 'agent', id: parseResult(agentRes).id },
        questions,
      });
      expect(deciderRes.status).toBe(200);
      deciderId = parseResult(deciderRes).id;
    });

    test('create-decider returns the decider at version 1', async () => {
      const res = await mcpCall('get-decider', { decider_id: deciderId });

      expect(res.status).toBe(200);
      expect(deciderId).toMatch(/^dcd_/);
      expect(parseResult(res).version).toBe(1);
      expect(parseResult(res).questions).toEqual(questions);
    });

    test('create-decider takes a tool as the backend', async () => {
      const toolRes = await mcpCall('create-tool', {
        project_id: projectId,
        name: 'mcp-decider-engine',
        type: 'http',
        description: 'Answers a question set',
        execute: { url: 'https://engine.example.com/decide', method: 'POST' },
      });
      expect(toolRes.status).toBe(200);

      const res = await mcpCall('create-decider', {
        policy_ids: grant,
        project_id: projectId,
        name: 'mcp-tool-triage',
        answerer: { type: 'tool', id: parseResult(toolRes).id },
        questions,
      });

      expect(res.status).toBe(200);
      expect(parseResult(res).answerer).toEqual({
        type: 'tool',
        id: parseResult(toolRes).id,
      });
    });

    test('list-deciders pages the project’s deciders', async () => {
      const res = await mcpCall('list-deciders', { project_id: projectId });

      expect(res.status).toBe(200);
      expect(parseResult(res).data.length).toBeGreaterThan(0);
    });

    test('update-decider archives a changed question set', async () => {
      const res = await mcpCall('update-decider', {
        decider_id: deciderId,
        questions: [
          {
            type: 'predicate',
            name: 'escalate',
            instructions: 'Escalate it now?',
          },
        ],
      });

      expect(res.status).toBe(200);
      expect(parseResult(res).version).toBe(2);

      const versions = await mcpCall('list-decider-versions', {
        decider_id: deciderId,
      });
      expect(parseResult(versions).data).toHaveLength(2);

      const first = await mcpCall('get-decider-version', {
        decider_id: deciderId,
        version: 1,
      });
      expect(parseResult(first).config.questions).toEqual(questions);
    });

    test('restore-decider-version appends the archived questions', async () => {
      const res = await mcpCall('restore-decider-version', {
        decider_id: deciderId,
        version: 1,
      });

      expect(res.status).toBe(200);
      expect(parseResult(res).questions).toEqual(questions);
    });

    test('create-decision, get-decision and list-decisions', async () => {
      const created = await mcpCall('create-decision', {
        decider_id: deciderId,
        input: 'A customer threatens legal action.',
        metadata: { ticket_id: 'mcp-1' },
      });
      expect(created.status).toBe(200);
      const decision = parseResult(created);
      expect(decision.id).toMatch(/^dec_/);
      expect(decision.metadata).toEqual({ ticket_id: 'mcp-1' });

      const got = await mcpCall('get-decision', { decision_id: decision.id });
      expect(parseResult(got).decider_id).toBe(deciderId);

      const listed = await mcpCall('list-decisions', {
        project_id: projectId,
        decider_id: deciderId,
      });
      expect(parseResult(listed).data).toHaveLength(1);
    });

    test('create-decision always waits, returning the settled decision', async () => {
      const engineId = await createRuleEngine({ name: 'mcp-decider-rules' });
      const ruleDeciderRes = await mcpCall('create-decider', {
        policy_ids: grant,
        project_id: projectId,
        name: 'mcp-rule-triage',
        answerer: { type: 'tool', id: engineId },
        questions,
      });
      const ruleDeciderId = parseResult(ruleDeciderRes).id;

      const res = await mcpCall('create-decision', {
        decider_id: ruleDeciderId,
        input: { decider_id: ruleDeciderId },
      });

      expect(res.status).toBe(200);
      const decision = parseResult(res);
      expect(decision.status).toBe('completed');
      expect(decision.answers).toEqual([
        { type: 'predicate', name: 'escalate', probability: 1 },
      ]);
      expect(decision.answers_by_name).toEqual({
        escalate: { type: 'predicate', name: 'escalate', probability: 1 },
      });
    });

    test('create-inline-decision answers questions sent with the call', async () => {
      const engineId = await createRuleEngine({ name: 'mcp-inline-rules' });

      const res = await mcpCall('create-inline-decision', {
        project_id: projectId,
        answerer: { type: 'tool', id: engineId },
        questions,
        input: { decider_id: deciderId },
        metadata: { ticket_id: 'mcp-inline-1' },
      });

      expect(res.status).toBe(200);
      const decision = parseResult(res);
      expect(decision.id).toMatch(/^dec_/);
      expect(decision.status).toBe('completed');
      expect(decision.decider_id).toBeNull();
      expect(decision.decider_version).toBeNull();
      expect(decision.questions).toEqual(questions);
      expect(decision.answers).toEqual([
        { type: 'predicate', name: 'escalate', probability: 1 },
      ]);
      expect(decision.metadata).toEqual({ ticket_id: 'mcp-inline-1' });
    });

    test('create-inline-decision refuses a call naming no answerer', async () => {
      const res = await mcpCall('create-inline-decision', {
        project_id: projectId,
        questions,
        input: 'A customer threatens legal action.',
      });

      expect(res.body.result?.isError).toBe(true);
      const text = JSON.stringify(res.body.result);
      expect(text).toContain('VALIDATION_FAILED');
      expect(text).toContain('answerer');
    });

    test('delete-decider removes it', async () => {
      const res = await mcpCall('delete-decider', { decider_id: deciderId });
      expect(res.status).toBe(200);

      const after = await mcpCall('get-decider', { decider_id: deciderId });
      expect(after.body.result?.isError).toBe(true);
    });
  });

  // ── Playbooks ──────────────────────────────────────────────────────────────

  describe('Playbooks', () => {
    const definition = {
      nodes: [
        {
          id: 'revenue',
          title: 'Annual revenue',
          kind: 'collect',
          inputs: [
            {
              name: 'amount',
              schema: { type: 'number' },
              required: true,
              source: 'manual',
            },
          ],
        },
        {
          id: 'pricing',
          title: 'Pricing',
          kind: 'collect',
          final: true,
          inputs: [
            {
              name: 'revenue',
              schema: { type: 'number' },
              required: true,
              source: { node_id: 'revenue', field: 'output.amount' },
            },
            {
              name: 'margin',
              schema: { type: 'number' },
              required: true,
              source: 'manual',
            },
          ],
        },
      ],
    };
    let playbookId: string;
    let caseId: string;
    // An http tool on a closed loopback port, so a node or an export naming it
    // fails without a request leaving the machine.
    let downToolId: string;

    beforeAll(async () => {
      const toolRes = await mcpCall('create-tool', {
        project_id: projectId,
        name: 'mcp-playbook-down-tool',
        type: 'http',
        description: 'Never answers',
        parameters: { type: 'object', properties: {} },
        execute: { url: 'http://127.0.0.1:9/never', method: 'POST' },
      });
      expect(toolRes.status).toBe(200);
      downToolId = parseResult(toolRes).id;

      const playbookRes = await mcpCall('create-playbook', {
        policy_ids: grant,
        project_id: projectId,
        name: 'mcp-pricing',
        definition,
      });
      expect(playbookRes.status).toBe(200);
      playbookId = parseResult(playbookRes).id;

      const caseRes = await createPlaybookCaseOverMcp({
        call: mcpCall,
        body: {
          playbook_id: playbookId,
          subject: 'ACME Ltda',
        },
      });
      expect(caseRes.status).toBe(200);
      caseId = parseResult(caseRes).id;
    });

    test('create-playbook-case binds a case of a declared upstream', async () => {
      const dependent = await mcpCall('create-playbook', {
        policy_ids: grant,
        project_id: projectId,
        name: 'mcp-pricing-monthly',
        definition: {
          upstreams: [{ name: 'pricing', playbook_id: playbookId }],
          nodes: [
            {
              id: 'pricing',
              title: 'Pricing',
              kind: 'upstream',
              upstream: { name: 'pricing', node_id: 'pricing' },
              inputs: [],
            },
          ],
        },
      });
      expect(dependent.status).toBe(200);

      const res = await createPlaybookCaseOverMcp({
        call: mcpCall,
        body: {
          playbook_id: parseResult(dependent).id,
          subject: 'ACME Ltda · 2026-08',
          upstreams: { pricing: caseId },
        },
      });

      expect(res.status).toBe(200);
      expect(parseResult(res).upstreams).toEqual({ pricing: caseId });

      // The bound case is deleted by a later test, so the binding goes first.
      await mcpCall('delete-playbook-case', { case_id: parseResult(res).id });
      await mcpCall('delete-playbook', {
        playbook_id: parseResult(dependent).id,
      });
    });

    test('create-playbook returns the playbook at version 1', async () => {
      const res = await mcpCall('get-playbook', { playbook_id: playbookId });

      expect(res.status).toBe(200);
      expect(playbookId).toMatch(/^pbk_/);
      expect(parseResult(res).version).toBe(1);
    });

    test('validate-playbook reports a missing node', async () => {
      const res = await mcpCall('validate-playbook', {
        definition: {
          nodes: [
            {
              id: 'a',
              title: 'A',
              kind: 'collect',
              inputs: [
                {
                  name: 'x',
                  schema: {},
                  required: true,
                  source: { node_id: 'nope', field: 'output' },
                },
              ],
            },
          ],
        },
      });

      expect(res.status).toBe(200);
      expect(parseResult(res).valid).toBe(false);
    });

    test('validate-playbook reports an executor the project does not hold', async () => {
      const res = await mcpCall('validate-playbook', {
        project_id: projectId,
        definition: {
          nodes: [
            {
              id: 'run',
              title: 'Run',
              kind: 'execute',
              inputs: [],
              executor: { type: 'agent', id: 'agt_doesnotexist0000' },
            },
          ],
        },
      });

      expect(res.status).toBe(200);
      expect(parseResult(res).problems).toEqual([
        expect.objectContaining({
          code: 'EXECUTOR_NOT_FOUND',
          path: 'definition.nodes[0].executor.id',
        }),
      ]);
    });

    test('list-playbooks and list-playbook-versions page the playbook', async () => {
      const list = await mcpCall('list-playbooks', { project_id: projectId });
      expect(parseResult(list).data.length).toBeGreaterThan(0);

      const versions = await mcpCall('list-playbook-versions', {
        playbook_id: playbookId,
      });
      expect(parseResult(versions).data[0].version).toBe(1);
    });

    test('run-playbook-case-node retries a failed node and the executions read it back', async () => {
      // Its own playbook, so the shared one keeps the single case the tests
      // below count and delete. Its tool never answers, so the node fails.
      const runPlaybook = await mcpCall('create-playbook', {
        policy_ids: grant,
        project_id: projectId,
        name: 'mcp-runs',
        definition: {
          nodes: [
            {
              id: 'pricing',
              title: 'Pricing',
              kind: 'execute',
              inputs: [
                {
                  name: 'amount',
                  schema: { type: 'number' },
                  required: true,
                  source: 'manual',
                },
              ],
              executor: { type: 'tool', id: downToolId },
            },
          ],
        },
      });
      const created = await createPlaybookCaseOverMcp({
        call: mcpCall,
        body: {
          playbook_id: parseResult(runPlaybook).id,
          subject: 'Runs Ltda',
        },
      });
      const runCaseId = parseResult(created).id;
      await mcpCall('write-playbook-case-inputs', {
        case_id: runCaseId,
        inputs: [
          {
            node_id: 'pricing',
            name: 'amount',
            value: 5,
            expected_revision: null,
          },
        ],
      });
      await flushPlaybookExecutions();

      const res = await mcpCall('run-playbook-case-node', {
        case_id: runCaseId,
        node: 'pricing',
        wait: true,
      });
      expect(res.status).toBe(200);
      const execution = parseResult(res);
      expect(execution.status).toBe('failed');
      expect(execution.input).toEqual({ amount: 5 });

      const list = await mcpCall('list-playbook-case-executions', {
        case_id: runCaseId,
      });
      expect(parseResult(list).data).toHaveLength(2);
      expect(parseResult(list).data[0].id).toBe(execution.id);

      const one = await mcpCall('get-playbook-case-execution', {
        case_id: runCaseId,
        execution_id: execution.id,
      });
      expect(parseResult(one).output_revision).toBeNull();
    });

    test('export-playbook-case-node waits for the file and the exports read it back', async () => {
      // Its tool never answers, so the export settles failed.
      const exportPlaybook = await mcpCall('create-playbook', {
        policy_ids: grant,
        project_id: projectId,
        name: 'mcp-exports',
        definition: {
          nodes: [
            {
              id: 'pricing',
              title: 'Pricing',
              kind: 'collect',
              final: true,
              inputs: [
                {
                  name: 'amount',
                  schema: { type: 'number' },
                  required: true,
                  source: 'manual',
                },
              ],
              transformations: [
                {
                  name: 'proposal',
                  format: 'pdf',
                  tool: downToolId,
                },
              ],
            },
          ],
        },
      });
      const created = await createPlaybookCaseOverMcp({
        call: mcpCall,
        body: {
          playbook_id: parseResult(exportPlaybook).id,
          subject: 'Exports Ltda',
        },
      });
      const exportCaseId = parseResult(created).id;
      await mcpCall('write-playbook-case-inputs', {
        case_id: exportCaseId,
        inputs: [
          {
            node_id: 'pricing',
            name: 'amount',
            value: 5,
            expected_revision: null,
          },
        ],
      });
      await flushPlaybookExecutions();

      const res = await mcpCall('export-playbook-case-node', {
        case_id: exportCaseId,
        node: 'pricing',
      });
      expect(res.status).toBe(200);
      const [exported] = parseResult(res).data;
      expect(exported).toMatchObject({
        id: expect.stringMatching(/^pbk_exp_/),
        status: 'failed',
        transformation: 'proposal',
      });

      const list = await mcpCall('list-playbook-case-exports', {
        case_id: exportCaseId,
      });
      expect(parseResult(list).data).toHaveLength(1);

      const one = await mcpCall('get-playbook-case-export', {
        case_id: exportCaseId,
        export_id: exported.id,
      });
      expect(parseResult(one).file_id).toBeNull();
    });

    test('upgrade-playbook-case moves a case and list-playbook-case-upgrades reads it', async () => {
      const node = (key: string) => {
        return { id: key, title: key, kind: 'collect', inputs: [] };
      };
      const upgradePlaybook = await mcpCall('create-playbook', {
        policy_ids: grant,
        project_id: projectId,
        name: 'mcp-upgrades',
        definition: { nodes: [node('first')] },
      });
      const upgradePlaybookId = parseResult(upgradePlaybook).id;
      const created = await createPlaybookCaseOverMcp({
        call: mcpCall,
        body: {
          playbook_id: upgradePlaybookId,
          subject: 'Upgrades Ltda',
        },
      });
      const upgradeCaseId = parseResult(created).id;
      await mcpCall('update-playbook', {
        playbook_id: upgradePlaybookId,
        definition: { nodes: [node('first'), node('second')] },
      });

      const res = await mcpCall('upgrade-playbook-case', {
        case_id: upgradeCaseId,
      });
      expect(res.status).toBe(200);
      expect(parseResult(res).playbook_version).toBe(2);

      const list = await mcpCall('list-playbook-case-upgrades', {
        case_id: upgradeCaseId,
      });
      expect(parseResult(list).data[0]).toMatchObject({
        from_version: 1,
        to_version: 2,
        diff: { added: ['second'] },
      });
      await flushPlaybookExecutions();
    });

    test('confirm-playbook-case-node approves a confirm node', async () => {
      const confirmed = await mcpCall('create-playbook', {
        policy_ids: grant,
        project_id: projectId,
        name: 'mcp-confirmed',
        definition: {
          nodes: [
            definition.nodes[0],
            {
              id: 'approve',
              title: 'Approve',
              kind: 'confirm',
              inputs: [
                {
                  name: 'amount',
                  schema: { type: 'number' },
                  required: true,
                  source: { node_id: 'revenue', field: 'output.amount' },
                },
              ],
            },
          ],
        },
      });
      const created = await createPlaybookCaseOverMcp({
        call: mcpCall,
        body: {
          playbook_id: parseResult(confirmed).id,
          subject: 'Confirms Ltda',
        },
      });
      const confirmCaseId = parseResult(created).id;
      await mcpCall('write-playbook-case-inputs', {
        case_id: confirmCaseId,
        inputs: [
          {
            node_id: 'revenue',
            name: 'amount',
            value: 8,
            expected_revision: null,
          },
        ],
      });
      await flushPlaybookExecutions();

      const res = await mcpCall('confirm-playbook-case-node', {
        case_id: confirmCaseId,
        node: 'approve',
        decision: 'approve',
        expected_revisions: { amount: 2 },
      });

      expect(res.status).toBe(200);
      const approve = parseResult(res).nodes.find((node: { id: string }) => {
        return node.id === 'approve';
      });
      expect(approve).toMatchObject({
        state: 'done',
        output: { value: { amount: 8 } },
      });
    });

    test('get-playbook-case-missing names what to ask, by wave', async () => {
      const res = await mcpCall('get-playbook-case-missing', {
        case_id: caseId,
        node_id: 'pricing',
      });

      expect(res.status).toBe(200);
      expect(parseResult(res).waves).toEqual([
        [
          {
            case_id: caseId,
            node_id: 'revenue',
            input: 'amount',
            schema: { type: 'number' },
            required: true,
          },
        ],
        [
          {
            case_id: caseId,
            node_id: 'pricing',
            input: 'margin',
            schema: { type: 'number' },
            required: true,
          },
        ],
      ]);
    });

    test('get-playbook-case-missing without node_id answers for each final node', async () => {
      const res = await mcpCall('get-playbook-case-missing', {
        case_id: caseId,
      });

      expect(res.status).toBe(200);
      const body = parseResult(res);
      expect(body.node_id).toBeUndefined();
      expect(body.nodes).toEqual([
        {
          node_id: 'pricing',
          waves: [
            [expect.objectContaining({ node_id: 'revenue', input: 'amount' })],
            [expect.objectContaining({ node_id: 'pricing', input: 'margin' })],
          ],
          instructions: [],
        },
      ]);
    });

    test('search-playbook-case-knowledge answers from the case version', async () => {
      const res = await mcpCall('search-playbook-case-knowledge', {
        case_id: caseId,
        node_id: 'pricing',
      });

      expect(res.status).toBe(200);
      expect(parseResult(res)).toEqual({
        case_id: caseId,
        node_id: 'pricing',
        playbook_version: 1,
        results: [],
      });
    });

    test('search-playbook-knowledge answers from the version named', async () => {
      const res = await mcpCall('search-playbook-knowledge', {
        playbook_id: playbookId,
        version: 1,
      });

      expect(res.status).toBe(200);
      expect(parseResult(res)).toEqual({
        playbook_id: playbookId,
        node_id: null,
        playbook_version: 1,
        results: [],
      });
    });

    test('write-playbook-case-inputs writes a batch and the history reads it back', async () => {
      const res = await mcpCall('write-playbook-case-inputs', {
        case_id: caseId,
        inputs: [
          {
            node_id: 'revenue',
            name: 'amount',
            value: 100,
            expected_revision: null,
          },
        ],
      });
      expect(res.status).toBe(200);
      // The write queues the collect node, whose output is the next entry.
      await flushPlaybookExecutions();

      const entries = await mcpCall('list-playbook-case-entries', {
        case_id: caseId,
        node_id: 'revenue',
      });
      expect(
        parseResult(entries).data.map(
          (entry: { kind: string; value: unknown }) => {
            return [entry.kind, entry.value];
          }
        )
      ).toEqual([
        ['output', { amount: 100 }],
        ['input', 100],
      ]);

      const cases = await mcpCall('list-playbook-cases', {
        project_id: projectId,
        playbook_id: playbookId,
      });
      expect(parseResult(cases).data).toHaveLength(1);

      const read = await mcpCall('get-playbook-case', { case_id: caseId });
      expect(parseResult(read).revision).toBe(2);
    });

    test('update and restore archive new versions', async () => {
      const updated = await mcpCall('update-playbook', {
        playbook_id: playbookId,
        definition: { nodes: [definition.nodes[0]] },
      });
      expect(parseResult(updated).version).toBe(2);

      const version = await mcpCall('get-playbook-version', {
        playbook_id: playbookId,
        version: 1,
      });
      expect(parseResult(version).config.definition.nodes).toHaveLength(2);

      const restored = await mcpCall('restore-playbook-version', {
        playbook_id: playbookId,
        version: 1,
      });
      expect(parseResult(restored).version).toBe(3);
    });

    test('a case tool pinned to actor_id reaches that actor’s cases only', async () => {
      const actor = async (name: string) => {
        return parseResult(
          await mcpCall('create-actor', { project_id: projectId, name })
        ).id as string;
      };
      const mine = await actor('MCP case owner');
      const theirs = await actor('MCP case stranger');
      const created = await createPlaybookCaseOverMcp({
        call: mcpCall,
        body: {
          playbook_id: playbookId,
          subject: 'Pinned Ltda',
          actor_id: mine,
        },
      });
      const pinnedCaseId = parseResult(created).id;

      const listed = await mcpCall('list-playbook-cases', {
        project_id: projectId,
        actor_id: mine,
      });
      expect(
        parseResult(listed).data.map((row: { id: string }) => {
          return row.id;
        })
      ).toEqual([pinnedCaseId]);

      const own = await mcpCall('get-playbook-case', {
        case_id: pinnedCaseId,
        actor_id: mine,
      });
      expect(parseResult(own).actor_id).toBe(mine);

      const other = await mcpCall('get-playbook-case', {
        case_id: pinnedCaseId,
        actor_id: theirs,
      });
      expect(other.body.result.isError).toBe(true);

      await mcpCall('delete-playbook-case', { case_id: pinnedCaseId });
    });

    test('delete-playbook-case then delete-playbook remove them', async () => {
      const caseRes = await mcpCall('delete-playbook-case', {
        case_id: caseId,
      });
      expect(caseRes.status).toBe(200);

      const res = await mcpCall('delete-playbook', { playbook_id: playbookId });
      expect(res.status).toBe(200);

      const after = await mcpCall('get-playbook', { playbook_id: playbookId });
      expect(after.body.result?.isError).toBe(true);
    });
  });
});

describe('MCP OAuth discovery (RFC 9728)', () => {
  let adminToken: string;

  beforeAll(async () => {
    adminToken = await loginAs('mcphappy', 'mcphappypass');
  });

  test('GET /.well-known/oauth-protected-resource returns protected resource metadata', async () => {
    const res = await testClient.get('/.well-known/oauth-protected-resource');
    expect(res.status).toBe(200);
    expect(typeof res.body.resource).toBe('string');
    expect(Array.isArray(res.body.authorization_servers)).toBe(true);
    expect(res.body.authorization_servers.length).toBeGreaterThan(0);
  });

  test('initialize without a token returns 401 with WWW-Authenticate header', async () => {
    // The handshake itself must be challenged so OAuth-aware clients (e.g.
    // Claude connectors) begin the OAuth flow instead of treating the server
    // as public.
    const res = await testClient
      .post('/mcp')
      .set('Content-Type', 'application/json')
      .set('Accept', 'application/json, text/event-stream')
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'test-client', version: '1.0.0' },
        },
      });
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toBeDefined();
  });

  test('notifications/initialized without a token returns 401', async () => {
    const res = await testClient
      .post('/mcp')
      .set('Content-Type', 'application/json')
      .set('Accept', 'application/json, text/event-stream')
      .send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toBeDefined();
  });

  test('initialize with a valid token returns 200', async () => {
    const res = await authenticatedTestClient(adminToken)
      .post('/mcp')
      .set('Content-Type', 'application/json')
      .set('Accept', 'application/json, text/event-stream')
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'test-client', version: '1.0.0' },
        },
      });
    expect(res.status).toBe(200);
    expect(res.body.result.serverInfo.name).toBe('naturali-engine');
  });

  test('tools/list without a token returns 401', async () => {
    const res = await testClient
      .post('/mcp')
      .set('Content-Type', 'application/json')
      .set('Accept', 'application/json, text/event-stream')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    expect(res.status).toBe(401);
  });

  test('accepts an sk_ API key for authentication', async () => {
    // A valid, working API key (confirmed against REST below) must also
    // authenticate to the MCP endpoint — the documented headless-agent path.
    const keyRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/api-keys')
      .send({ name: 'mcp-sk-key' });
    expect(keyRes.status).toBe(201);
    const rawKey = keyRes.body.key as string;
    expect(rawKey).toMatch(/^sk_/);

    // Sanity: the key works against REST.
    const rest = await authenticatedTestClient(rawKey).get('/api/v1/projects');
    expect(rest.status).toBe(200);

    // The same key against /mcp must succeed, not meet a blanket 401.
    const res = await testClient
      .post('/mcp')
      .set('Content-Type', 'application/json')
      .set('Accept', 'application/json, text/event-stream')
      .set('Authorization', `Bearer ${rawKey}`)
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.result.tools)).toBe(true);
    expect(res.body.result.tools.length).toBeGreaterThan(0);

    // An invalid sk_ key is still rejected.
    const bad = await testClient
      .post('/mcp')
      .set('Content-Type', 'application/json')
      .set('Accept', 'application/json, text/event-stream')
      .set('Authorization', 'Bearer sk_deadbeefdeadbeefdeadbeef')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    expect(bad.status).toBe(401);
  });

  const withActorToken = async (
    run: (args: {
      mint: (audience: string) => Promise<string>;
    }) => Promise<void>
  ) => {
    const savedKey = process.env.TOOL_ASSERTION_PRIVATE_KEY;
    process.env.TOOL_ASSERTION_PRIVATE_KEY = crypto
      .generateKeyPairSync('ed25519')
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString();
    try {
      const project = await authenticatedTestClient(adminToken)
        .post('/api/v1/projects')
        .send({ name: 'MCP actor token' });
      const actor = await authenticatedTestClient(adminToken)
        .post('/api/v1/actors')
        .send({ project_id: project.body.id, name: 'MCP actor' });
      const policy = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [{ effect: 'Allow', action: ['agents:GetSession'] }],
          },
        });
      expect(policy.status).toBe(201);
      await run({
        mint: async (audience) => {
          const token = await authenticatedTestClient(adminToken)
            .post('/api/v1/actor-tokens')
            .send({
              actor_id: actor.body.id,
              audience,
              policy_ids: [policy.body.id],
            });
          expect(token.status).toBe(201);
          return token.body.access_token;
        },
      });
    } finally {
      if (savedKey === undefined) delete process.env.TOOL_ASSERTION_PRIVATE_KEY;
      else process.env.TOOL_ASSERTION_PRIVATE_KEY = savedKey;
    }
  };

  const listSessionsAs = (token: string) => {
    return testClient
      .post('/mcp')
      .set('Content-Type', 'application/json')
      .set('Accept', 'application/json, text/event-stream')
      .set('Authorization', `Bearer ${token}`)
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'call',
          arguments: { name: 'list-sessions', arguments: {} },
        },
      });
  };

  test('an actor access token calls a tool as its actor', async () => {
    await withActorToken(async ({ mint }) => {
      const res = await listSessionsAs(await mint(actorTokenAudience()));

      expect(res.status).toBe(200);
      // The token's policy does not allow listing sessions.
      expect(res.body.result.isError).toBe(true);
      expect(res.body.result.content[0].text).toMatch(/^FORBIDDEN:/);
    });
  });

  test("an actor access token minted for a tool's origin is 401", async () => {
    await withActorToken(async ({ mint }) => {
      const res = await listSessionsAs(await mint('https://tool.example.com'));

      expect(res.status).toBe(401);
    });
  });

  test('tools/call with an invalid token returns 401', async () => {
    const res = await testClient
      .post('/mcp')
      .set('Content-Type', 'application/json')
      .set('Accept', 'application/json, text/event-stream')
      .set('Authorization', 'Bearer invalid.token.here')
      .send({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'list-agents', arguments: {} },
      });
    expect(res.status).toBe(401);
  });
});

/**
 * What the in-process dispatch must keep true.
 *
 * Sharing a process with the API is not the same as being authorized by it, and
 * a rejected action is not a result. Both are properties of
 * `dispatchApiRequestOrThrow`, so both are pinned
 * here — at the entry point, where a client actually observes them.
 */
describe('MCP in-process dispatch', () => {
  let adminToken: string;
  let unprivilegedToken: string;
  let projectId: string;

  const rpc = (token: string | null, body: Record<string, unknown>) => {
    const req = testClient
      .post('/mcp')
      .set('Content-Type', 'application/json')
      .set('Accept', 'application/json, text/event-stream');
    if (token) req.set('Authorization', `Bearer ${token}`);
    return req.send({ jsonrpc: '2.0', id: 7, ...body });
  };

  const callTool = (token: string | null, name: string, args = {}) => {
    return rpc(token, {
      method: 'tools/call',
      params: STANDALONE_TOOLS.has(name)
        ? { name, arguments: args }
        : { name: 'call', arguments: { name, arguments: args } },
    });
  };

  /** A JSON-RPC response carrying either a tool result or a call error. */
  type ToolCallResponse = {
    body: {
      result?: { content?: Array<{ text?: string }>; isError?: boolean };
      error?: { message?: string };
    };
  };

  /** The text of a tool result, whether it came back as a result or an error. */
  const resultText = (res: ToolCallResponse): string => {
    return res.body.result?.content?.[0]?.text ?? res.body.error?.message ?? '';
  };

  /** Whether the call failed, on either of the two shapes a failure can take. */
  const failed = (res: ToolCallResponse): boolean => {
    return Boolean(res.body.result?.isError) || Boolean(res.body.error);
  };

  beforeAll(async () => {
    adminToken = await loginAs('mcphappy', 'mcphappypass');

    const projRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/projects')
      .send({ name: 'MCP Dispatch Guards' });
    projectId = projRes.body.id;

    await authenticatedTestClient(adminToken)
      .post('/api/v1/users')
      .send({ username: 'mcpnoperm', password: 'mcpnopermpass' });
    unprivilegedToken = await loginAs('mcpnoperm', 'mcpnopermpass');
  });

  test('a caller without permission is refused, not served', async () => {
    // The dispatch carries the caller's own credential into the app's real auth
    // and permission middleware. If it ever dispatched with ambient authority
    // — the process's, or the token that happened to open the MCP session —
    // this would return the admin's project list instead.
    const res = await callTool(unprivilegedToken, 'get-project', {
      project_id: projectId,
    });

    expect(resultText(res)).not.toContain('MCP Dispatch Guards');
    expect(failed(res)).toBe(true);
  });

  test('a failed action surfaces as an error, never as tool data', async () => {
    // A non-2xx rendered into the tool result reads to an agent as the answer
    // — "unauthorized" or "not found" — and it carries on. The status is what
    // decides, and it decides in one place for both tool surfaces
    // (`dispatchApiRequestOrThrow`).
    const res = await callTool(adminToken, 'get-project', {
      project_id: 'prj_does_not_exist',
    });

    expect(failed(res)).toBe(true);
    expect(resultText(res)).toMatch(/not found/i);
    expect(resultText(res)).not.toContain('[object Object]');
  });

  test('a successful action still returns its body', async () => {
    const res = await callTool(adminToken, 'get-project', {
      project_id: projectId,
    });

    expect(res.status).toBe(200);
    expect(JSON.parse(resultText(res)).id).toBe(projectId);
  });

  describe('a failed call carries the REST error envelope', () => {
    type EnvelopeResponse = {
      body: {
        result: {
          isError?: boolean;
          content: Array<{ text: string }>;
          structuredContent: {
            status: number;
            error: { code: string; message: string; meta?: unknown };
          };
        };
      };
    };

    const expectEnvelope = (args: {
      res: EnvelopeResponse;
      status: number;
      code: string;
    }) => {
      const { result } = args.res.body;
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        status: args.status,
        error: { code: args.code, message: expect.any(String) },
      });
      expect(result.content[0].text).toBe(
        `${args.code}: ${result.structuredContent.error.message}`
      );
    };

    test('400', async () => {
      const store = await callTool(adminToken, 'create-memory-store', {
        project_id: projectId,
        name: 'MCP Envelope Store',
      });
      const res = await callTool(adminToken, 'create-memory', {
        memory_store_id: JSON.parse(resultText(store)).id,
        content: 'Missing its source.',
        source_type: 'conversation',
      });
      expectEnvelope({ res, status: 400, code: 'VALIDATION_FAILED' });
    });

    test('403', async () => {
      const res = await callTool(unprivilegedToken, 'create-memory-store', {
        project_id: projectId,
        name: 'Refused',
      });
      expectEnvelope({ res, status: 403, code: 'FORBIDDEN' });
      expect(res.body.result.structuredContent.error.meta).toMatchObject({
        action: 'memories:CreateMemoryStore',
      });
    });

    test('409', async () => {
      const declare = () => {
        return callTool(adminToken, 'create-metadata-schema', {
          project_id: projectId,
          resource_type: 'document',
          path_prefix: '/mcp-envelope',
          schema: { type: 'object' },
        });
      };
      await declare();
      const res = await declare();
      expectEnvelope({ res, status: 409, code: 'NAME_CONFLICT' });
    });
  });
});

/**
 * The tool surface is derived from the OpenAPI specs, so an operation that
 * cannot work as a tool has to be excluded *there* — otherwise every client
 * pays for its schema and discovers the problem by calling it.
 */
describe('MCP tool surface excludes what a tool call cannot carry', () => {
  let adminToken: string;
  let tools: Array<{
    name: string;
    inputSchema?: { properties?: Record<string, unknown> };
  }>;

  beforeAll(async () => {
    adminToken = await loginAs('mcphappy', 'mcphappypass');
    // `describe` answers the names it knows and lists the rest as `unknown`,
    // so an excluded operation is simply absent from `tools`.
    const res = await authenticatedTestClient(adminToken)
      .post('/mcp')
      .set('Content-Type', 'application/json')
      .set('Accept', 'application/json, text/event-stream')
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'describe',
          arguments: {
            names: [
              'download-file',
              'download-file-base64',
              'export-audit-entries',
              'list-audit-entries',
              'create-agent-generation',
              'create-decision',
              'create-inline-decision',
              'generate-conversation-message',
              'generate-session-response',
            ],
          },
        },
      });
    expect(res.status).toBe(200);
    tools = res.body.result.structuredContent.tools;
  });

  const toolNames = () => {
    return tools.map((t) => {
      return t.name;
    });
  };

  test('download-file is absent; the base64 form that a tool can carry is present', () => {
    expect(toolNames()).not.toContain('download-file');
    expect(toolNames()).toContain('download-file-base64');
  });

  test('export-audit-entries is absent; the paged list form is present', () => {
    expect(toolNames()).not.toContain('export-audit-entries');
    expect(toolNames()).toContain('list-audit-entries');
  });

  test('create-agent-generation is offered without its stream field', () => {
    const generate = tools.find((t) => {
      return t.name === 'create-agent-generation';
    });

    expect(generate).toBeDefined();
    expect(generate?.inputSchema?.properties?.messages).toBeDefined();
    // A tool call is one request and one result; there is no channel to stream
    // deltas over, so the field is not offered rather than refused on use.
    expect(generate?.inputSchema?.properties?.stream).toBeUndefined();
  });

  test('create-agent-generation is offered without its wait field', () => {
    const generate = tools.find((t) => {
      return t.name === 'create-agent-generation';
    });

    // Same reasoning as `stream`, opposite direction: a tool call has no way to
    // poll a background generation later, so the nested call must block. The
    // value is forced server-side rather than left to the model.
    expect(generate?.inputSchema?.properties?.wait).toBeUndefined();
  });

  test('create-agent-generation is offered with its idempotency_key field', () => {
    const generate = tools.find((t) => {
      return t.name === 'create-agent-generation';
    });

    expect(generate?.inputSchema?.properties?.idempotency_key).toBeDefined();
  });

  test('generate-conversation-message is offered without its wait field', () => {
    const generate = tools.find((t) => {
      return t.name === 'generate-conversation-message';
    });

    expect(generate).toBeDefined();
    expect(generate?.inputSchema?.properties?.wait).toBeUndefined();
  });

  test('create-decision is offered without its wait field', () => {
    const decide = tools.find((t) => {
      return t.name === 'create-decision';
    });

    expect(decide).toBeDefined();
    expect(decide?.inputSchema?.properties?.wait).toBeUndefined();
  });

  test('create-inline-decision is offered without its wait field', () => {
    const decide = tools.find((t) => {
      return t.name === 'create-inline-decision';
    });

    expect(decide).toBeDefined();
    expect(decide?.inputSchema?.properties?.questions).toBeDefined();
    expect(decide?.inputSchema?.properties?.wait).toBeUndefined();
  });

  test('generate-session-response is offered without its wait field', () => {
    const generate = tools.find((t) => {
      return t.name === 'generate-session-response';
    });

    expect(generate).toBeDefined();
    expect(generate?.inputSchema?.properties?.wait).toBeUndefined();
  });
});
