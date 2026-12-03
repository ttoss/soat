import { db } from 'src/db';
import { parseWorkAuthority } from 'src/lib/workAuthority';
import { authUserOfWork } from 'src/middleware/auth';

import {
  type AgentToolTurn,
  startAgentToolTurn,
} from '../../fixtures/agentToolTurn';
import { proposeCalls } from '../../fixtures/scriptedModel';
import { authenticatedTestClient, loginAs, testClient } from '../../testClient';

/**
 * `run_as` states what an agent's `policy_ids` are: a cap on the caller
 * (`caller`), or the agent's own grant (`agent`). What the caller names in
 * the call is checked as the caller in both.
 */
describe('Agent run_as', () => {
  let turn: AgentToolTurn;
  let runnerToken: string;
  let documentId: string;
  let readDocumentsPolicy: string;
  let getDocumentTool: { id: string; name: string };

  const generateAs = (args: {
    token: string;
    agentId: string;
    body: Record<string, unknown>;
  }) => {
    return authenticatedTestClient(args.token)
      .post(`/api/v1/agents/${args.agentId}/generate?wait=true`)
      .send(args.body);
  };

  const readDocumentAs = async (args: { token: string; agentId: string }) => {
    const res = await generateAs({
      ...args,
      body: {
        messages: [
          proposeCalls([
            {
              name: `${getDocumentTool.name}_get-document`,
              args: { document_id: documentId },
            },
          ]),
        ],
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('completed');
    const results = JSON.parse(res.body.output?.content ?? '[]');
    const generation = await turn
      .api()
      .get(`/api/v1/generations/${res.body.id}`);
    expect(generation.status).toBe(200);
    return { generation: generation.body, result: results[0] };
  };

  beforeAll(async () => {
    turn = await startAgentToolTurn({ prefix: 'runas' });

    const doc = await turn.api().post('/api/v1/documents').send({
      project_id: turn.projectId,
      content: 'the agent reads this',
      path: '/runas/secret.txt',
    });
    expect(doc.status).toBe(201);
    documentId = doc.body.id;

    getDocumentTool = await turn.createTool({
      type: 'builtin',
      execute: undefined,
      parameters: undefined,
      actions: ['get-document'],
    });
    readDocumentsPolicy = await turn.createPolicy({
      statement: [
        {
          effect: 'Allow',
          action: ['documents:GetDocument', 'tools:CallTool'],
        },
      ],
    });

    const runner = await turn
      .api()
      .post('/api/v1/users')
      .send({ username: 'runasrunner', password: 'runasrunnerpass' });
    expect(runner.status).toBe(201);
    const runOnly = await turn.createPolicy({
      statement: [
        { effect: 'Allow', action: ['agents:CreateAgentGeneration'] },
      ],
    });
    const attach = await turn
      .api()
      .put(`/api/v1/users/${runner.body.id}/policies`)
      .send({ policy_ids: [runOnly] });
    expect(attach.status).toBe(204);
    runnerToken = await loginAs('runasrunner', 'runasrunnerpass');
  });

  afterAll(async () => {
    await turn.close();
  });

  describe('run_as: agent', () => {
    let agentId: string;

    beforeAll(async () => {
      agentId = await turn.createAgent({
        run_as: 'agent',
        policy_ids: [readDocumentsPolicy],
        tool_bindings: [{ tool_id: getDocumentTool.id }],
      });
    });

    test('the agent reports run_as', async () => {
      const res = await turn.api().get(`/api/v1/agents/${agentId}`);

      expect(res.status).toBe(200);
      expect(res.body.run_as).toBe('agent');
    });

    test('a builtin tool reads what the agent holds and the caller does not', async () => {
      const { generation, result } = await readDocumentAs({
        token: runnerToken,
        agentId,
      });

      expect(result.error).toBeUndefined();
      expect(result.id).toBe(documentId);
      expect(generation.acted_as).toEqual({
        principal_type: 'agent',
        principal_id: agentId,
        acts_for: null,
      });
    });

    test('a document the caller names is checked as the caller', async () => {
      const res = await generateAs({
        token: runnerToken,
        agentId,
        body: {
          messages: [
            {
              role: 'user',
              content: { type: 'document', document_id: documentId },
            },
          ],
        },
      });

      expect(res.status).toBe(403);
    });

    test('work a builtin call starts stores the agent grant', async () => {
      const workflow = await turn
        .api()
        .post('/api/v1/workflows')
        .send({
          project_id: turn.projectId,
          name: `runas-${Math.random().toString(36).slice(2)}`,
          states: [
            { name: 'open', initial: true },
            { name: 'done', terminal: true },
          ],
          transitions: [{ name: 'finish', from: ['open'], to: 'done' }],
        });
      expect(workflow.status).toBe(201);
      const createTask = await turn.createTool({
        type: 'builtin',
        execute: undefined,
        parameters: undefined,
        actions: ['create-task'],
      });
      const createsTasks = await turn.createPolicy({
        statement: [
          { effect: 'Allow', action: ['tasks:CreateTask', 'tools:CallTool'] },
        ],
      });
      const taskAgent = await turn.createAgent({
        run_as: 'agent',
        policy_ids: [createsTasks],
        tool_bindings: [{ tool_id: createTask.id }],
      });

      const res = await generateAs({
        token: runnerToken,
        agentId: taskAgent,
        body: {
          messages: [
            proposeCalls([
              {
                name: `${createTask.name}_create-task`,
                args: { workflow_id: workflow.body.id, title: 'by the agent' },
              },
            ]),
          ],
        },
      });

      const [result] = JSON.parse(res.body.output?.content ?? '[]');
      expect(result.error).toBeUndefined();
      const task = await db.Task.findOne({ where: { publicId: result.id } });
      const stored = parseWorkAuthority(task!.authority);
      expect(stored).toMatchObject({
        project: turn.projectId,
        grant: { holder: 'resource', carrier: 'agents', id: taskAgent },
        // The project's `agent_policy_ids`, read live at every later check.
        caps: [{ kind: 'project_agents', project: turn.projectId }],
      });

      const createsTask = async () => {
        const authUser = await authUserOfWork({ db, authority: stored! });
        return authUser!.isAllowed({
          projectPublicId: turn.projectId,
          action: 'tasks:CreateTask',
        });
      };
      expect(await createsTask()).toBe(true);
      const edit = await turn
        .api()
        .patch(`/api/v1/agents/${taskAgent}`)
        .send({ policy_ids: [readDocumentsPolicy] });
      expect(edit.status).toBe(200);
      expect(await createsTask()).toBe(false);
    });

    test('work stored under an agent holder reads as the agent grant', async () => {
      const policy = {
        statement: [{ effect: 'Allow', action: ['documents:GetDocument'] }],
      };
      const stored = parseWorkAuthority({
        project: turn.projectId,
        grant: { holder: 'agent', agent: agentId, policy },
        caps: [
          { kind: 'grant', grant: { holder: 'agent', agent: agentId, policy } },
        ],
        principal: { type: 'user', id: 'usr_legacy' },
        trigger: null,
        work: null,
        acts_for: null,
      });

      expect(stored).toMatchObject({
        grant: { holder: 'resource', carrier: 'agents', id: agentId },
        caps: [
          {
            kind: 'bound',
            bound: { policy },
            by: { type: 'agent', id: agentId },
          },
        ],
      });
    });

    test('a released version runs under the policy_ids it archived', async () => {
      const releasedAgent = await turn.createAgent({
        run_as: 'agent',
        policy_ids: [readDocumentsPolicy],
        tool_bindings: [{ tool_id: getDocumentTool.id }],
      });
      const callsOnly = await turn.createPolicy({
        statement: [{ effect: 'Allow', action: ['tools:CallTool'] }],
      });
      const draft = await turn
        .api()
        .patch(`/api/v1/agents/${releasedAgent}`)
        .send({ policy_ids: [callsOnly] });
      expect(draft.status).toBe(200);
      const release = await turn
        .api()
        .put(`/api/v1/agents/${releasedAgent}/release`)
        .send({ stable_version: 1, canary_version: 2, canary_percent: 0 });
      expect(release.status).toBe(200);

      const { result } = await readDocumentAs({
        token: runnerToken,
        agentId: releasedAgent,
      });

      expect(result.error).toBeUndefined();
      expect(result.id).toBe(documentId);
    });

    test('the agent grant does not reach past its policies', async () => {
      const listFiles = await turn.createTool({
        type: 'builtin',
        execute: undefined,
        parameters: undefined,
        actions: ['list-files'],
      });
      const narrowAgent = await turn.createAgent({
        run_as: 'agent',
        policy_ids: [readDocumentsPolicy],
        tool_bindings: [{ tool_id: listFiles.id }],
      });

      const res = await generateAs({
        token: turn.adminToken,
        agentId: narrowAgent,
        body: {
          messages: [
            proposeCalls([{ name: `${listFiles.name}_list-files`, args: {} }]),
          ],
        },
      });

      const results = JSON.parse(res.body.output?.content ?? '[]');
      expect(results[0].error).toMatchObject({
        code: 'FORBIDDEN',
        meta: { denied_by: { type: 'agent', id: narrowAgent } },
      });
    });
  });

  describe('run_as: caller', () => {
    test('is the default and caps the caller', async () => {
      const agentId = await turn.createAgent({
        policy_ids: [readDocumentsPolicy],
        tool_bindings: [{ tool_id: getDocumentTool.id }],
      });
      const read = await turn.api().get(`/api/v1/agents/${agentId}`);
      expect(read.body.run_as).toBe('caller');

      const { generation, result } = await readDocumentAs({
        token: runnerToken,
        agentId,
      });

      expect(result.error).toMatchObject({ code: 'FORBIDDEN' });
      expect(generation.acted_as?.principal_type).toBe('user');
    });
  });

  describe('writes', () => {
    test('run_as: agent without policy_ids is refused', async () => {
      const agentId = await turn.createAgent({});
      const res = await turn
        .api()
        .post('/api/v1/agents')
        .send({
          project_id: turn.projectId,
          ai_provider_id: (await turn.api().get(`/api/v1/agents/${agentId}`))
            .body.ai_provider_id,
          name: turn.unique('agent'),
          run_as: 'agent',
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('AGENT_RUN_AS_REQUIRES_POLICIES');
    });

    test('run_as: agent with an empty policy_ids is refused', async () => {
      const agentId = await turn.createAgent({});

      const res = await turn
        .api()
        .patch(`/api/v1/agents/${agentId}`)
        .send({ run_as: 'agent', policy_ids: [] });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('AGENT_RUN_AS_REQUIRES_POLICIES');
    });

    test('detaching every policy from a run_as: agent agent is refused', async () => {
      const agentId = await turn.createAgent({
        run_as: 'agent',
        policy_ids: [readDocumentsPolicy],
      });

      const res = await turn
        .api()
        .patch(`/api/v1/agents/${agentId}`)
        .send({ policy_ids: null });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('AGENT_RUN_AS_REQUIRES_POLICIES');
    });

    test('restoring a version back to run_as: agent keeps the policies it needs', async () => {
      const agentId = await turn.createAgent({
        run_as: 'agent',
        policy_ids: [readDocumentsPolicy],
      });
      const patched = await turn
        .api()
        .patch(`/api/v1/agents/${agentId}`)
        .send({ run_as: 'caller', policy_ids: null });
      expect(patched.status).toBe(200);

      const restored = await turn
        .api()
        .post(`/api/v1/agents/${agentId}/versions/1/restore`)
        .send({});

      expect(restored.status).toBe(200);
      expect(restored.body.run_as).toBe('agent');
      expect(restored.body.policy_ids).toEqual([readDocumentsPolicy]);
    });

    test('an unknown run_as is a validation error', async () => {
      const agentId = await turn.createAgent({});

      const res = await turn
        .api()
        .patch(`/api/v1/agents/${agentId}`)
        .send({ run_as: 'owner' });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('unauthenticated request returns 401', async () => {
      const res = await testClient
        .post('/api/v1/agents')
        .send({ project_id: turn.projectId, run_as: 'agent' });

      expect(res.status).toBe(401);
    });
  });
});
