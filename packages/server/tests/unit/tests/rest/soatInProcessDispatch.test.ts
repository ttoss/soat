import { db } from 'src/db';
import { DomainError } from 'src/errors';
import { dispatchApiRequest } from 'src/lib/inProcessApi';
import { callTool } from 'src/lib/tools';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { mockCreateGeneration } from '../../setupTestsAfterEnv';
import { authenticatedTestClient, workAuthorityOf } from '../../testClient';

/**
 * Pins the in-process dispatch path: a `builtin` tool reaches the platform
 * by running the app's own middleware stack against a synthetic request,
 * instead of making an HTTP request to `http://localhost:$PORT`.
 *
 * **The file's setup is the primary assertion.** It deliberately binds no
 * listener, unlike `mcp.test.ts`, which needs one. A self-call that goes back
 * over the wire has nothing to connect to here, so it fails with
 * `ECONNREFUSED` rather than passing quietly.
 *
 * Everything else in the file is about what the missing network hop must not
 * cost: the same permission evaluation, on the caller's live policies, and the
 * same error contract.
 */
describe('SOAT in-process dispatch', () => {
  let adminToken: string;
  let userToken: string;
  let userId: string;
  let projectId: string;
  let policyId: string;
  let listToolsId: string;

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'soatinproc',
      policyActions: [
        'tools:CreateTool',
        'tools:ListTools',
        'tools:GetTool',
        'tools:CallTool',
        'tools:DeleteTool',
        'agents:GetAgent',
        'files:UploadFile',
        'files:GetFile',
        'files:DownloadFile',
        'workflows:CreateWorkflow',
        'workflows:GetWorkflow',
        'tasks:CreateTask',
        'tasks:GetTask',
        'tasks:TransitionTask',
      ],
      createNoPermUser: false,
    });

    adminToken = setup.adminToken;
    userToken = setup.userToken;
    userId = setup.userId;
    projectId = setup.projectId;
    policyId = setup.policyId;

    const toolRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/tools')
      .send({
        project_id: projectId,
        name: 'soat-inproc-list-tools',
        type: 'builtin',
        actions: ['list-tools'],
      });
    expect(toolRes.status).toBe(201);
    listToolsId = toolRes.body.id;
  });

  test('a soat action resolves with no HTTP listener bound', async () => {
    // Nothing is listening on the server's port in this file, so a loopback
    // self-call could not have produced this listing.
    const response = await authenticatedTestClient(userToken)
      .post(`/api/v1/tools/${listToolsId}/call`)
      .send({ action: 'list-tools', input: {} });

    expect(response.status).toBe(200);
    const listing = response.body as { data?: { name?: string }[] };
    expect(Array.isArray(listing.data)).toBe(true);
    expect(
      listing.data!.some((entry) => {
        return entry.name === 'soat-inproc-list-tools';
      })
    ).toBe(true);
  });

  test('a soat action makes no outbound request', async () => {
    // The network boundary is not ours, so observing it is fair game — and it
    // is the only direct evidence that the hop is gone rather than merely
    // pointed somewhere else. `fetch` stays real: this asserts on calls, it
    // does not substitute behaviour.
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    try {
      const response = await authenticatedTestClient(userToken)
        .post(`/api/v1/tools/${listToolsId}/call`)
        .send({ action: 'list-tools', input: {} });

      expect(response.status).toBe(200);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  test('a non-2xx self-call still fails the tool call with the target status', async () => {
    const toolRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/tools')
      .send({
        project_id: projectId,
        name: 'soat-inproc-get-agent',
        type: 'builtin',
        actions: ['get-agent'],
      });
    expect(toolRes.status).toBe(201);

    const response = await authenticatedTestClient(userToken)
      .post(`/api/v1/tools/${toolRes.body.id}/call`)
      .send({
        action: 'get-agent',
        input: { agent_id: 'agent_nonexistent' },
      });

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('RESOURCE_NOT_FOUND');
  });

  test('a 204 action returns an empty result instead of failing to parse one', async () => {
    const doomedRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/tools')
      .send({
        project_id: projectId,
        name: 'soat-inproc-doomed-tool',
        type: 'builtin',
        actions: ['list-tools'],
      });
    expect(doomedRes.status).toBe(201);

    const toolRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/tools')
      .send({
        project_id: projectId,
        name: 'soat-inproc-delete-tool',
        type: 'builtin',
        actions: ['delete-tool'],
      });
    expect(toolRes.status).toBe(201);

    const response = await authenticatedTestClient(userToken)
      .post(`/api/v1/tools/${toolRes.body.id}/call`)
      .send({
        action: 'delete-tool',
        input: { tool_id: doomedRes.body.id },
      });

    // A `204` carries no body to parse. Over the loopback that was read as a
    // failed JSON parse, so a delete that had already happened came back to the
    // caller as a failed tool call.
    expect(response.status).toBe(200);
    expect(response.body).toBeNull();

    const deleted = await db.Tool.findOne({
      where: { publicId: doomedRes.body.id },
    });
    expect(deleted).toBeNull();
  });

  test('a streaming action is not a bindable action at all', async () => {
    const toolRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/tools')
      .send({
        project_id: projectId,
        name: 'soat-inproc-download',
        type: 'builtin',
        actions: ['download-file'],
      });

    // Refusing the binding beats refusing the call: an action that can only ever
    // fail is never offered to a model, never spends its schema's tokens, and
    // fails the author at create time rather than mid-generation.
    expect(toolRes.status).toBe(400);
    expect(toolRes.body.error.code).toBe('VALIDATION_FAILED');
    expect(toolRes.body.error.message).toMatch(/download-file/);

    const callable = await authenticatedTestClient(adminToken)
      .post('/api/v1/tools')
      .send({
        project_id: projectId,
        name: 'soat-inproc-download-base64',
        type: 'builtin',
        actions: ['download-file-base64'],
      });
    expect(callable.status).toBe(201);
  });

  test('a stream body is still refused if a route ever returns one', async () => {
    const uploadRes = await authenticatedTestClient(userToken)
      .post('/api/v1/files/upload')
      .attach('file', Buffer.from('not json at all'), {
        filename: 'inproc.txt',
        contentType: 'text/plain',
      })
      .field('project_id', projectId);
    expect(uploadRes.status).toBe(201);

    // No entry point reaches this any more, but the guard must keep holding for
    // whatever route grows one next. Binary content has no JSON projection, and
    // the alternative is a result built from a stream's internals with its file
    // descriptor left open.
    await expect(
      dispatchApiRequest({
        method: 'GET',
        path: `/api/v1/files/${uploadRes.body.id}/download`,
        as: { authorization: `Bearer ${userToken}` },
      })
    ).rejects.toMatchObject({
      code: 'TOOL_CALL_NOT_SUPPORTED',
      message: expect.stringMatching(/base64/),
    });
  });

  test('permission is evaluated per call against the caller policies of the moment', async () => {
    const creatorRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/tools')
      .send({
        project_id: projectId,
        name: 'soat-inproc-create-tool',
        type: 'builtin',
        actions: ['create-tool'],
      });
    expect(creatorRes.status).toBe(201);

    const createInput = (name: string) => {
      return {
        action: 'create-tool',
        input: {
          project_id: projectId,
          name,
          type: 'builtin',
          actions: ['list-tools'],
        },
      };
    };

    const allowed = await authenticatedTestClient(userToken)
      .post(`/api/v1/tools/${creatorRes.body.id}/call`)
      .send(createInput('soat-inproc-created-while-allowed'));
    expect(allowed.status).toBe(200);
    expect(allowed.body.name).toBe('soat-inproc-created-while-allowed');

    // Keeps `tools:CallTool` — so the outer route still authorizes — and drops
    // `tools:CreateTool`, which only the self-call needs. Without that split the
    // outer route would reject first and the self-call would never run.
    const narrowedRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/policies')
      .send({
        document: {
          statement: [{ effect: 'Allow', action: ['tools:CallTool'] }],
        },
      });
    expect(narrowedRes.status).toBe(201);

    await authenticatedTestClient(adminToken)
      .put(`/api/v1/users/${userId}/policies`)
      .send({ policy_ids: [narrowedRes.body.id] });

    try {
      // The same token, the same tool, the same action — denied now, because
      // the self-call re-authorizes against the policies as they stand rather
      // than any snapshot taken when the tool was resolved.
      const denied = await authenticatedTestClient(userToken)
        .post(`/api/v1/tools/${creatorRes.body.id}/call`)
        .send(createInput('soat-inproc-created-while-denied'));
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe('FORBIDDEN');
      expect(denied.body.error.meta.action).toBe('tools:CreateTool');

      const neverCreated = await db.Tool.findOne({
        where: { name: 'soat-inproc-created-while-denied' },
      });
      expect(neverCreated).toBeNull();
    } finally {
      await authenticatedTestClient(adminToken)
        .put(`/api/v1/users/${userId}/policies`)
        .send({ policy_ids: [policyId] });
    }
  });

  test('stored work keeps its chain-hop marker across the in-process hop', async () => {
    const workflowRes = await authenticatedTestClient(userToken)
      .post('/api/v1/workflows')
      .send({
        project_id: projectId,
        name: 'soat-inproc-pingpong',
        states: [{ name: 'ping', initial: true }, { name: 'pong' }],
        transitions: [{ name: 'to_pong', from: ['ping'], to: 'pong' }],
      });
    expect(workflowRes.status).toBe(201);

    const taskRes = await authenticatedTestClient(userToken)
      .post('/api/v1/tasks')
      .send({
        project_id: projectId,
        workflow_id: workflowRes.body.id,
        title: 'bounce',
      });
    expect(taskRes.status).toBe(201);

    const toolRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/tools')
      .send({
        project_id: projectId,
        name: 'soat-inproc-transition',
        type: 'builtin',
        actions: ['transition-task'],
      });
    expect(toolRes.status).toBe(201);

    const project = await db.Project.findOne({
      where: { publicId: projectId },
    });

    const result = await callTool({
      attribution: {},
      guardrails: 'apply',
      projectId: project!.id as number,
      reach: 'project',
      id: toolRes.body.id,
      action: 'transition-task',
      input: { task_id: taskRes.body.id, transition: 'to_pong' },
      authority: workAuthorityOf({
        project: projectId,
        user: userId,
        work: taskRes.body.id,
      }),
    });

    // The cycle budget keys on `authUser.work`, which the auth middleware
    // sets from the authority the in-process request carries. A seam that
    // skipped that middleware would count the hop as a person's move and the
    // cycle would be unbounded, while every chain-limit test still passed.
    expect(
      (result as { automation_chain_depth?: number }).automation_chain_depth
    ).toBe(1);
  });

  test('a self-call with no stored authority is refused, not served', async () => {
    const toolRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/tools')
      .send({
        project_id: projectId,
        name: 'soat-inproc-unauth',
        type: 'builtin',
        actions: ['list-tools'],
      });
    expect(toolRes.status).toBe(201);

    // Sharing the process must never imply sharing the caller's authority:
    // work holding none sends nothing.
    const project = await db.Project.findOne({
      where: { publicId: projectId },
    });
    await expect(
      callTool({
        attribution: {},
        guardrails: 'apply',
        projectId: project!.id as number,
        reach: 'project',
        id: toolRes.body.id,
        action: 'list-tools',
        input: {},
        authority: null,
      })
    ).rejects.toMatchObject({ code: 'WORK_AUTHORITY_MISSING' });
  });

  describe("the caller's signal", () => {
    const deadline = () => {
      return new DomainError(
        'GENERATION_DEADLINE_EXCEEDED',
        'The generation ran past its deadline and was cancelled.'
      );
    };

    afterEach(() => {
      jest.clearAllMocks();
    });

    test('aborting it stops a dispatched generation', async () => {
      const providerRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/ai-providers')
        .send({
          project_id: projectId,
          name: 'soat-inproc-provider',
          provider: 'ollama',
          default_model: 'llama3.2',
        });
      expect(providerRes.status).toBe(201);
      const agentRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/agents')
        .send({
          project_id: projectId,
          ai_provider_id: providerRes.body.id,
          name: 'soat-inproc-child',
        });
      expect(agentRes.status).toBe(201);

      let signalStarted!: () => void;
      const started = new Promise<void>((resolve) => {
        signalStarted = resolve;
      });
      let seen: AbortSignal | undefined;
      mockCreateGeneration.mockImplementationOnce((args) => {
        seen = args.abortSignal;
        return new Promise((_resolve, reject) => {
          signalStarted();
          args.abortSignal?.addEventListener('abort', () => {
            reject(args.abortSignal?.reason);
          });
        });
      });

      const controller = new AbortController();
      const dispatched = dispatchApiRequest({
        method: 'POST',
        path: `/api/v1/agents/${agentRes.body.id}/generate?wait=true`,
        as: { authorization: `Bearer ${adminToken}` },
        body: { messages: [{ role: 'user', content: 'hi' }] },
        signal: controller.signal,
      });
      await started;
      const reason = deadline();
      controller.abort(reason);

      const response = await dispatched;
      expect(seen?.reason).toBe(reason);
      expect(response.body).toMatchObject({
        error: { code: 'GENERATION_DEADLINE_EXCEEDED' },
      });
    });

    test('an aborted one stops a dispatched knowledge search', async () => {
      const controller = new AbortController();
      controller.abort(deadline());

      const response = await dispatchApiRequest({
        method: 'POST',
        path: '/api/v1/knowledge/search',
        as: { authorization: `Bearer ${adminToken}` },
        body: { project_id: projectId, query: 'anything' },
        signal: controller.signal,
      });

      expect(response.body).toMatchObject({
        error: { code: 'GENERATION_DEADLINE_EXCEEDED' },
      });
    });
  });
});
