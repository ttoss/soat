import {
  createProjectPolicy,
  setupProjectWithUsers,
  testGrant,
} from '../../fixtures/bootstrap';
import { authenticatedTestClient, testClient } from '../../testClient';

const definitionOf = (executor: { type: string; id: string }) => {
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

const NOT_GRANTED = {
  code: 'EXECUTOR_NOT_GRANTED',
  path: 'definition.nodes[0].executor.id',
};

describe('Playbook executors its policy_ids do not grant', () => {
  let adminToken: string;
  let adminGrant: string[];
  let noPermToken: string;
  let projectId: string;
  let agentId: string;
  let toolId: string;
  let readOnlyGrant: string;
  let seq = 0;

  const asAdmin = () => {
    return authenticatedTestClient(adminToken);
  };

  const create = async (path: string, body: Record<string, unknown>) => {
    const res = await asAdmin()
      .post(path)
      .send({ project_id: projectId, ...body });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const createPlaybook = (definition: object, policyIds: string[]) => {
    seq += 1;
    return asAdmin()
      .post('/api/v1/playbooks')
      .send({
        project_id: projectId,
        name: `grants-${seq}`,
        policy_ids: policyIds,
        definition,
      });
  };

  const validate = (body: Record<string, unknown>, token = adminToken) => {
    return authenticatedTestClient(token)
      .post('/api/v1/playbooks/validate')
      .send({ project_id: projectId, ...body });
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'pbkgrants',
      policyActions: ['playbooks:ValidatePlaybook'],
    });
    adminToken = setup.adminToken;
    noPermToken = setup.noPermToken!;
    projectId = setup.projectId;
    adminGrant = await testGrant({ token: adminToken });
    readOnlyGrant = await createProjectPolicy({
      adminToken,
      projectId,
      actions: ['playbooks:GetPlaybook'],
    });
    const providerId = await create('/api/v1/ai-providers', {
      name: 'grants-provider',
      provider: 'ollama',
      default_model: 'stub-model',
      base_url: 'http://127.0.0.1:9',
    });
    agentId = await create('/api/v1/agents', {
      ai_provider_id: providerId,
      name: 'grants-agent',
    });
    toolId = await create('/api/v1/tools', {
      name: 'grants-tool',
      type: 'http',
      description: 'A tool',
      parameters: { type: 'object', properties: {} },
      execute: { url: 'http://127.0.0.1:9/never', method: 'POST' },
    });
  });

  describe('POST /api/v1/playbooks/validate', () => {
    test('reports an agent executor its policy_ids do not grant', async () => {
      const res = await validate({
        policy_ids: [readOnlyGrant],
        definition: definitionOf({ type: 'agent', id: agentId }),
      });
      expect(res.status).toBe(200);
      expect(res.body.valid).toBe(false);
      expect(codesOf(res.body.problems)).toEqual([NOT_GRANTED]);
    });

    test('reports a tool executor its policy_ids do not grant', async () => {
      const res = await validate({
        policy_ids: [readOnlyGrant],
        definition: definitionOf({ type: 'tool', id: toolId }),
      });
      expect(res.status).toBe(200);
      expect(codesOf(res.body.problems)).toEqual([NOT_GRANTED]);
    });

    test('reports a transformation tool its policy_ids do not grant', async () => {
      const callsTool = await createProjectPolicy({
        adminToken,
        projectId,
        actions: ['agents:CreateAgentGeneration'],
      });
      const definition = definitionOf({ type: 'agent', id: agentId });
      const res = await validate({
        policy_ids: [callsTool],
        definition: {
          nodes: [
            {
              ...definition.nodes[0],
              transformations: [{ name: 'doc', format: 'pdf', tool: toolId }],
            },
          ],
        },
      });
      expect(res.status).toBe(200);
      expect(codesOf(res.body.problems)).toEqual([
        {
          code: 'EXECUTOR_NOT_GRANTED',
          path: 'definition.nodes[0].transformations[0].tool',
        },
      ]);
    });

    test('answers valid when policy_ids grant every executor', async () => {
      const res = await validate({
        policy_ids: adminGrant,
        definition: definitionOf({ type: 'agent', id: agentId }),
      });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ valid: true, problems: [] });
    });

    test("checks against the playbook's own policy_ids with playbook_id", async () => {
      const created = await createPlaybook(
        definitionOf({ type: 'agent', id: agentId }),
        adminGrant
      );
      expect(created.status).toBe(201);

      const res = await validate({
        playbook_id: created.body.id,
        definition: definitionOf({ type: 'agent', id: agentId }),
      });
      expect(res.body).toEqual({ valid: true, problems: [] });
    });

    test('checks no grant without policy_ids or playbook_id', async () => {
      const res = await validate({
        definition: definitionOf({ type: 'agent', id: agentId }),
      });
      expect(res.body).toEqual({ valid: true, problems: [] });
    });

    test.each([[[]], ['pol_x']])(
      'returns 400 for policy_ids %p, as a write would',
      async (policyIds) => {
        const res = await validate({
          policy_ids: policyIds,
          definition: definitionOf({ type: 'agent', id: agentId }),
        });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_FAILED');
      }
    );

    test('returns 400 for policy_ids without a project', async () => {
      const res = await asAdmin()
        .post('/api/v1/playbooks/validate')
        .send({
          policy_ids: [readOnlyGrant],
          definition: definitionOf({ type: 'agent', id: agentId }),
        });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('returns 401 without a token', async () => {
      const res = await testClient.post('/api/v1/playbooks/validate').send({
        project_id: projectId,
        policy_ids: [readOnlyGrant],
        definition: definitionOf({ type: 'agent', id: agentId }),
      });
      expect(res.status).toBe(401);
    });

    test('returns 403 for a project the caller may not validate in', async () => {
      const res = await validate(
        {
          policy_ids: [readOnlyGrant],
          definition: definitionOf({ type: 'agent', id: agentId }),
        },
        noPermToken
      );
      expect(res.status).toBe(403);
    });
  });

  test('POST /api/v1/playbooks refuses an executor its policy_ids do not grant', async () => {
    const res = await createPlaybook(
      definitionOf({ type: 'agent', id: agentId }),
      [readOnlyGrant]
    );
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('PLAYBOOK_VALIDATION_FAILED');
    expect(codesOf(res.body.error.meta.problems)).toEqual([NOT_GRANTED]);
  });

  test('PATCH /api/v1/playbooks/{playbook_id} refuses policy_ids that drop an executor', async () => {
    const created = await createPlaybook(
      definitionOf({ type: 'agent', id: agentId }),
      adminGrant
    );
    expect(created.status).toBe(201);

    const res = await asAdmin()
      .patch(`/api/v1/playbooks/${created.body.id}`)
      .send({ policy_ids: [readOnlyGrant] });
    expect(res.status).toBe(400);
    expect(codesOf(res.body.error.meta.problems)).toEqual([NOT_GRANTED]);
  });
});
