import {
  createProjectPolicy,
  createScopedPrincipal,
  setupProjectWithUsers,
  testGrant,
} from '../../fixtures/bootstrap';
import { createPlaybookCase } from '../../fixtures/playbookCase';
import { authenticatedTestClient, testClient } from '../../testClient';

type ExecutorType = 'agent' | 'tool' | 'decider' | 'workflow' | 'orchestration';

const MISSING: Record<ExecutorType, string> = {
  agent: 'agt_doesnotexist0000',
  tool: 'tool_doesnotexist000',
  decider: 'dcd_doesnotexist0000',
  workflow: 'wf_doesnotexist00000',
  orchestration: 'orch_doesnotexist000',
};

const definitionOf = (executor: {
  type: string;
  id: string;
  operation_id?: string;
}) => {
  return {
    nodes: [
      {
        id: 'run',
        title: 'Run',
        kind: 'execute',
        final: true,
        inputs: [],
        executor,
      },
    ],
  };
};

const codesOf = (problems: { code: string; path: string }[]) => {
  return problems.map(({ code, path }) => {
    return { code, path };
  });
};

describe('Playbook executor references', () => {
  let adminToken: string;
  let adminGrant: string[];
  let noPermToken: string;
  let projectId: string;
  let otherProjectId: string;
  let toolId: string;
  let otherToolId: string;
  let mcpToolId: string;
  let scopedMcpToolId: string;
  let clientToolId: string;
  const existing = {} as Record<ExecutorType, string>;
  let seq = 0;

  const asAdmin = () => {
    return authenticatedTestClient(adminToken);
  };

  const create = async (
    path: string,
    body: Record<string, unknown>,
    project = projectId
  ) => {
    const res = await asAdmin()
      .post(path)
      .send({ project_id: project, ...body });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const httpTool = (project: string) => {
    seq += 1;
    return create(
      '/api/v1/tools',
      {
        name: `ref-tool-${seq}`,
        type: 'http',
        description: 'A tool',
        parameters: { type: 'object', properties: {} },
        execute: { url: 'http://127.0.0.1:9/never', method: 'POST' },
      },
      project
    );
  };

  /** A person answerer takes no policy_ids; an agent or tool answerer needs them. */
  const createDecider = async (answering: {
    answerer: { type: string; id?: string };
    escalation?: object;
  }) => {
    seq += 1;
    return create('/api/v1/deciders', {
      ...(answering.answerer.type === 'person'
        ? {}
        : { policy_ids: adminGrant }),
      name: `refs-decider-${seq}`,
      questions: [
        { type: 'predicate', name: 'escalate', instructions: 'Escalate?' },
      ],
      ...answering,
    });
  };

  const createPlaybook = (
    definition: object,
    token = adminToken,
    policyIds = adminGrant
  ) => {
    seq += 1;
    return authenticatedTestClient(token)
      .post('/api/v1/playbooks')
      .send({
        policy_ids: policyIds,
        project_id: projectId,
        name: `refs-${seq}`,
        definition,
      });
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'pbkrefs',
      policyActions: ['playbooks:ValidatePlaybook'],
      createOtherProject: true,
    });
    adminToken = setup.adminToken;
    adminGrant = await testGrant({ token: adminToken });
    noPermToken = setup.noPermToken!;
    projectId = setup.projectId;
    otherProjectId = setup.otherProjectId!;

    toolId = await httpTool(projectId);
    mcpToolId = await create('/api/v1/tools', {
      name: 'ref-mcp-tool',
      type: 'mcp',
      description: 'An MCP server',
      mcp: { url: 'http://127.0.0.1:9/mcp' },
    });
    scopedMcpToolId = await create('/api/v1/tools', {
      name: 'ref-scoped-mcp-tool',
      type: 'mcp',
      description: 'An MCP server bound to two actions',
      mcp: { url: 'http://127.0.0.1:9/mcp' },
      actions: ['search', 'delete'],
      denied_actions: ['delete'],
    });
    clientToolId = await create('/api/v1/tools', {
      name: 'ref-client-tool',
      type: 'client',
      description: 'Runs in the calling client',
      parameters: { type: 'object', properties: {} },
    });
    otherToolId = await httpTool(otherProjectId);
    const providerId = await create('/api/v1/ai-providers', {
      name: 'refs-provider',
      provider: 'ollama',
      default_model: 'stub-model',
      base_url: 'http://127.0.0.1:9',
    });
    existing.agent = await create('/api/v1/agents', {
      ai_provider_id: providerId,
      name: 'refs-agent',
    });
    existing.tool = toolId;
    existing.decider = await create('/api/v1/deciders', {
      policy_ids: await testGrant({ token: adminToken }),
      name: 'refs-decider',
      answerer: { type: 'tool', id: toolId },
      questions: [
        { type: 'predicate', name: 'escalate', instructions: 'Escalate?' },
      ],
    });
    existing.workflow = await create('/api/v1/workflows', {
      name: 'refs-workflow',
      states: [
        { name: 'open', initial: true },
        { name: 'done', terminal: true },
      ],
      transitions: [{ name: 'finish', from: ['open'], to: 'done' }],
    });
    existing.orchestration = await create('/api/v1/orchestrations', {
      name: 'refs-orchestration',
      nodes: [{ id: 'start', type: 'transform', expression: 'done' }],
      edges: [],
    });
  });

  const TYPES = Object.keys(MISSING) as ExecutorType[];

  describe('POST /api/v1/playbooks', () => {
    test.each(TYPES)('accepts an existing %s executor', async (type) => {
      const res = await createPlaybook(
        definitionOf({ type, id: existing[type] })
      );
      expect(res.status).toBe(201);
      expect(res.body.id).toMatch(/^pbk_/);
    });

    test.each(TYPES)('refuses an unknown %s executor', async (type) => {
      const res = await createPlaybook(
        definitionOf({ type, id: MISSING[type] })
      );
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PLAYBOOK_VALIDATION_FAILED');
      expect(codesOf(res.body.error.meta.problems)).toEqual([
        { code: 'EXECUTOR_NOT_FOUND', path: 'definition.nodes[0].executor.id' },
      ]);
    });

    test('refuses a transformation tool that does not exist', async () => {
      const definition = definitionOf({ type: 'tool', id: toolId });
      const res = await createPlaybook({
        nodes: [
          {
            ...definition.nodes[0],
            transformations: [
              { name: 'doc', format: 'pdf', tool: MISSING.tool },
            ],
          },
        ],
      });
      expect(res.status).toBe(400);
      expect(codesOf(res.body.error.meta.problems)).toEqual([
        {
          code: 'EXECUTOR_NOT_FOUND',
          path: 'definition.nodes[0].transformations[0].tool',
        },
      ]);
    });

    test('refuses an mcp tool as a transformation tool', async () => {
      const definition = definitionOf({ type: 'tool', id: toolId });
      const res = await createPlaybook({
        nodes: [
          {
            ...definition.nodes[0],
            transformations: [
              { name: 'doc', format: 'pdf', tool: toolId },
              { name: 'mcp', format: 'pdf', tool: mcpToolId },
            ],
          },
        ],
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PLAYBOOK_VALIDATION_FAILED');
      expect(codesOf(res.body.error.meta.problems)).toEqual([
        {
          code: 'TRANSFORMATION_TOOL_UNSUPPORTED',
          path: 'definition.nodes[0].transformations[1].tool',
        },
      ]);
    });

    test('refuses a client tool executor', async () => {
      const res = await createPlaybook(
        definitionOf({ type: 'tool', id: clientToolId })
      );
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PLAYBOOK_VALIDATION_FAILED');
      expect(codesOf(res.body.error.meta.problems)).toEqual([
        {
          code: 'EXECUTOR_TOOL_UNSUPPORTED',
          path: 'definition.nodes[0].executor.id',
        },
      ]);
    });

    test.each([
      [
        'answered by a person',
        () => {
          return { answerer: { type: 'person' } };
        },
      ],
      [
        'that escalates to a person',
        () => {
          return {
            answerer: { type: 'agent', id: existing.agent },
            escalation: { when: { '==': [1, 1] } },
          };
        },
      ],
    ])('refuses a decider executor %s', async (_label, answering) => {
      const deciderId = await createDecider(answering());
      const res = await createPlaybook(
        definitionOf({ type: 'decider', id: deciderId })
      );
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PLAYBOOK_VALIDATION_FAILED');
      expect(codesOf(res.body.error.meta.problems)).toEqual([
        {
          code: 'DECIDER_WAITS_ON_PERSON',
          path: 'definition.nodes[0].executor.id',
        },
      ]);
    });

    test('accepts a decider executor answered by an agent that never escalates', async () => {
      const deciderId = await createDecider({
        answerer: { type: 'agent', id: existing.agent },
      });
      const res = await createPlaybook(
        definitionOf({ type: 'decider', id: deciderId })
      );
      expect(res.status).toBe(201);
    });

    test('fails the run of a decider that escalates since the playbook was written, without a decision', async () => {
      const deciderId = await createDecider({
        answerer: { type: 'tool', id: toolId },
      });
      const playbook = await createPlaybook(
        definitionOf({ type: 'decider', id: deciderId })
      );
      expect(playbook.status).toBe(201);
      const patched = await asAdmin()
        .patch(`/api/v1/deciders/${deciderId}`)
        .send({ escalation: { when: { '==': [1, 1] } } });
      expect(patched.status).toBe(200);
      const playbookCase = await createPlaybookCase({
        client: asAdmin(),
        playbookId: playbook.body.id,
        body: { subject: `refs-case-${seq}` },
      });
      expect(playbookCase.status).toBe(201);

      const run = await asAdmin()
        .post(`/api/v1/playbook-cases/${playbookCase.body.id}/nodes/run/run`)
        .send({ wait: true });

      expect(run.status).toBe(201);
      expect(run.body).toMatchObject({
        status: 'failed',
        error: { code: 'DECIDER_WAITS_ON_PERSON' },
      });
      const decisions = await asAdmin().get(
        `/api/v1/decisions?project_id=${projectId}&decider_id=${deciderId}`
      );
      expect(decisions.status).toBe(200);
      expect(decisions.body.data).toEqual([]);
    });

    test('refuses a client tool as a transformation tool', async () => {
      const definition = definitionOf({ type: 'tool', id: toolId });
      const res = await createPlaybook({
        nodes: [
          {
            ...definition.nodes[0],
            transformations: [
              { name: 'doc', format: 'pdf', tool: clientToolId },
            ],
          },
        ],
      });
      expect(res.status).toBe(400);
      expect(codesOf(res.body.error.meta.problems)).toEqual([
        {
          code: 'TRANSFORMATION_TOOL_UNSUPPORTED',
          path: 'definition.nodes[0].transformations[0].tool',
        },
      ]);
    });

    test('refuses an mcp tool executor without an operation_id', async () => {
      const res = await createPlaybook(
        definitionOf({ type: 'tool', id: mcpToolId })
      );
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PLAYBOOK_VALIDATION_FAILED');
      expect(codesOf(res.body.error.meta.problems)).toEqual([
        {
          code: 'EXECUTOR_ACTION_REQUIRED',
          path: 'definition.nodes[0].executor.operation_id',
        },
      ]);
    });

    test.each(['lookup', 'delete'])(
      "refuses an mcp tool executor whose operation_id '%s' the tool does not allow",
      async (operationId) => {
        const res = await createPlaybook(
          definitionOf({
            type: 'tool',
            id: scopedMcpToolId,
            operation_id: operationId,
          })
        );
        expect(res.status).toBe(400);
        expect(codesOf(res.body.error.meta.problems)).toEqual([
          {
            code: 'EXECUTOR_ACTION_UNAVAILABLE',
            path: 'definition.nodes[0].executor.operation_id',
          },
        ]);
      }
    );

    test.each(['unscoped', 'scoped'])(
      'accepts an %s mcp tool executor naming an allowed action',
      async (scope) => {
        const res = await createPlaybook(
          definitionOf({
            type: 'tool',
            id: scope === 'scoped' ? scopedMcpToolId : mcpToolId,
            operation_id: 'search',
          })
        );
        expect(res.status).toBe(201);
      }
    );

    test("refuses another project's tool", async () => {
      const res = await createPlaybook(
        definitionOf({ type: 'tool', id: otherToolId })
      );
      expect(res.status).toBe(400);
      expect(res.body.error.meta.problems[0].code).toBe('EXECUTOR_NOT_FOUND');
    });

    test('answers 403, not 400, to a writer who may not start the missing executor', async () => {
      const token = await createScopedPrincipal({
        adminToken,
        projectId,
        username: 'pbkrefsnostart',
        actions: ['playbooks:CreatePlaybook'],
      });
      const held = await createProjectPolicy({
        adminToken,
        projectId,
        actions: ['playbooks:CreatePlaybook'],
      });
      const res = await createPlaybook(
        definitionOf({ type: 'agent', id: MISSING.agent }),
        token,
        [held]
      );
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ACTION_NOT_HELD');
    });
  });

  describe('PATCH /api/v1/playbooks/{playbook_id}', () => {
    test.each(TYPES)('refuses an unknown %s executor', async (type) => {
      const created = await createPlaybook(
        definitionOf({ type, id: existing[type] })
      );
      expect(created.status).toBe(201);

      const res = await asAdmin()
        .patch(`/api/v1/playbooks/${created.body.id}`)
        .send({ definition: definitionOf({ type, id: MISSING[type] }) });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PLAYBOOK_VALIDATION_FAILED');
      expect(codesOf(res.body.error.meta.problems)).toEqual([
        { code: 'EXECUTOR_NOT_FOUND', path: 'definition.nodes[0].executor.id' },
      ]);
    });
  });

  test('PATCH refuses an mcp tool executor without an operation_id', async () => {
    const created = await createPlaybook(
      definitionOf({ type: 'tool', id: mcpToolId, operation_id: 'search' })
    );
    expect(created.status).toBe(201);

    const res = await asAdmin()
      .patch(`/api/v1/playbooks/${created.body.id}`)
      .send({ definition: definitionOf({ type: 'tool', id: mcpToolId }) });
    expect(res.status).toBe(400);
    expect(codesOf(res.body.error.meta.problems)).toEqual([
      {
        code: 'EXECUTOR_ACTION_REQUIRED',
        path: 'definition.nodes[0].executor.operation_id',
      },
    ]);
  });

  test('PATCH refuses a client tool executor', async () => {
    const created = await createPlaybook(
      definitionOf({ type: 'tool', id: toolId })
    );
    expect(created.status).toBe(201);

    const res = await asAdmin()
      .patch(`/api/v1/playbooks/${created.body.id}`)
      .send({ definition: definitionOf({ type: 'tool', id: clientToolId }) });
    expect(res.status).toBe(400);
    expect(codesOf(res.body.error.meta.problems)).toEqual([
      {
        code: 'EXECUTOR_TOOL_UNSUPPORTED',
        path: 'definition.nodes[0].executor.id',
      },
    ]);
  });

  describe('POST /api/v1/playbooks/validate', () => {
    const validate = (body: Record<string, unknown>, token = adminToken) => {
      return authenticatedTestClient(token)
        .post('/api/v1/playbooks/validate')
        .send(body);
    };

    test.each(TYPES)(
      'reports an unknown %s executor in the named project',
      async (type) => {
        const res = await validate({
          project_id: projectId,
          definition: definitionOf({ type, id: MISSING[type] }),
        });
        expect(res.status).toBe(200);
        expect(res.body.valid).toBe(false);
        expect(codesOf(res.body.problems)).toEqual([
          {
            code: 'EXECUTOR_NOT_FOUND',
            path: 'definition.nodes[0].executor.id',
          },
        ]);
      }
    );

    test.each(TYPES)(
      'answers valid for an existing %s executor',
      async (type) => {
        const res = await validate({
          project_id: projectId,
          definition: definitionOf({ type, id: existing[type] }),
        });
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ valid: true, problems: [] });
      }
    );

    test('reports an mcp tool executor without an operation_id', async () => {
      const res = await validate({
        project_id: projectId,
        definition: definitionOf({ type: 'tool', id: mcpToolId }),
      });
      expect(res.status).toBe(200);
      expect(res.body.valid).toBe(false);
      expect(codesOf(res.body.problems)).toEqual([
        {
          code: 'EXECUTOR_ACTION_REQUIRED',
          path: 'definition.nodes[0].executor.operation_id',
        },
      ]);
    });

    test('reports a client tool executor', async () => {
      const res = await validate({
        project_id: projectId,
        definition: definitionOf({ type: 'tool', id: clientToolId }),
      });
      expect(res.status).toBe(200);
      expect(res.body.valid).toBe(false);
      expect(codesOf(res.body.problems)).toEqual([
        {
          code: 'EXECUTOR_TOOL_UNSUPPORTED',
          path: 'definition.nodes[0].executor.id',
        },
      ]);
    });

    test('reports an mcp tool as a transformation tool', async () => {
      const definition = definitionOf({ type: 'tool', id: toolId });
      const res = await validate({
        project_id: projectId,
        definition: {
          nodes: [
            {
              ...definition.nodes[0],
              transformations: [
                { name: 'doc', format: 'pdf', tool: scopedMcpToolId },
              ],
            },
          ],
        },
      });
      expect(res.status).toBe(200);
      expect(res.body.valid).toBe(false);
      expect(codesOf(res.body.problems)).toEqual([
        {
          code: 'TRANSFORMATION_TOOL_UNSUPPORTED',
          path: 'definition.nodes[0].transformations[0].tool',
        },
      ]);
    });

    test('reports an unknown upstream playbook in the named project', async () => {
      const res = await validate({
        project_id: projectId,
        definition: {
          upstreams: [{ name: 'intake', playbook_id: 'pbk_doesnotexist000' }],
          nodes: [{ id: 'a', title: 'A', kind: 'collect', inputs: [] }],
        },
      });
      expect(res.status).toBe(200);
      expect(codesOf(res.body.problems)).toEqual([
        {
          code: 'UNKNOWN_UPSTREAM',
          path: 'definition.upstreams[0].playbook_id',
        },
      ]);
    });

    test('checks no reference without a project', async () => {
      const res = await validate({
        definition: definitionOf({ type: 'agent', id: MISSING.agent }),
      });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ valid: true, problems: [] });
    });

    test('returns 401 without a token', async () => {
      const res = await testClient.post('/api/v1/playbooks/validate').send({
        project_id: projectId,
        definition: definitionOf({ type: 'agent', id: MISSING.agent }),
      });
      expect(res.status).toBe(401);
    });

    test('returns 403 for a project the caller may not validate in', async () => {
      const res = await validate(
        {
          project_id: projectId,
          definition: definitionOf({ type: 'agent', id: MISSING.agent }),
        },
        noPermToken
      );
      expect(res.status).toBe(403);
    });
  });
});
