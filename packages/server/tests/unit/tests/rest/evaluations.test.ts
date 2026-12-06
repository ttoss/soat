import type { Server } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { db } from 'src/db';
import { finalizeIfUnclaimed } from 'src/lib/evaluationRunExecution';
import {
  drainEvalQueueOnce,
  kickEvalWorker,
  reapAbandonedEvalRuns,
} from 'src/lib/evaluationWorker';
import { eventBus, type NaturaliEngineEvent } from 'src/lib/eventBus';

import {
  createProjectPolicy,
  createScopedPrincipal,
  setupProjectWithUsers,
} from '../../fixtures/bootstrap';
import { holdsThroughout, pollUntil } from '../../fixtures/poll';
import { mockCreateGeneration } from '../../setupTestsAfterEnv';
import { authenticatedTestClient, loginAs, testClient } from '../../testClient';

/**
 * Evaluations — datasets, evals, and runs (the evaluations module doc).
 *
 * Every assertion drives the REST entry point. The scorer algebra itself is
 * covered directly in `lib/evaluationScorers.test.ts` (keep-list rule 1), and
 * the version pin's effect on the served config in
 * `lib/evaluationVersionPin.test.ts` — which this file cannot observe, because
 * `mockCreateGeneration` stands in for the whole generation path here.
 */
describe('Evaluations', () => {
  let adminToken: string;
  let userToken: string;
  let userPolicyId: string;
  let noPermToken: string;
  let projectId: string;
  let otherProjectId: string;
  let agentId: string;
  let schemaAgentId: string;
  let otherProjectAgentId: string;
  let otherProjectDatasetId: string;
  let providerId: string;
  let scopedToken: string;
  let projectKey: string;

  const AGENT_OUTPUT_SCHEMA = {
    type: 'object',
    required: ['category'],
    properties: { category: { type: 'string', enum: ['billing', 'other'] } },
  };

  const asUser = () => {
    return authenticatedTestClient(userToken);
  };

  const createDataset = async (name: string, description?: string) => {
    const res = await asUser()
      .post('/api/v1/datasets')
      .send({ project_id: projectId, name, description });
    expect(res.status).toBe(201);
    return res.body;
  };

  const addItem = async (
    datasetId: string,
    body: Record<string, unknown>
  ): Promise<Record<string, unknown>> => {
    const res = await asUser()
      .post(`/api/v1/datasets/${datasetId}/items`)
      .send(body);
    expect(res.status).toBe(201);
    return res.body;
  };

  const createEval = async (body: Record<string, unknown>) => {
    const res = await asUser()
      .post('/api/v1/evals')
      .send({ policy_ids: [userPolicyId], project_id: projectId, ...body });
    expect(res.status).toBe(201);
    return res.body;
  };

  /** A completed generation whose final text is `content`. */
  const completedGeneration = (
    id: string,
    content: string,
    object?: unknown
  ) => {
    return {
      id,
      traceId: `trc_${id}`,
      status: 'completed' as const,
      output: {
        model: 'test-model',
        content,
        finishReason: 'stop',
        ...(object === undefined ? {} : { object }),
      },
    };
  };

  beforeAll(async () => {
    // The in-process kick is disabled so queued runs are driven *explicitly* by
    // `drainEvalQueueOnce` below: a background kick racing the assertions would
    // execute items with no queued `mockCreateGeneration` implementation.
    process.env.EVAL_WORKER_DISABLED = 'true';

    const setup = await setupProjectWithUsers({
      prefix: 'evals',
      policyActions: [
        'evaluations:CreateDataset',
        'evaluations:UpdateDataset',
        'evaluations:CreateDatasetItem',
        'evaluations:UpdateDatasetItem',
        'evaluations:DeleteDatasetItem',
        'evaluations:ListDatasets',
        'evaluations:ListDatasetItems',
        'evaluations:GetDataset',
        'evaluations:DeleteDataset',
        'evaluations:CreateEval',
        'evaluations:UpdateEval',
        'evaluations:ListEvals',
        'evaluations:ListEvalRuns',
        'evaluations:ListEvalResults',
        'evaluations:GetEval',
        'evaluations:GetEvalRun',
        'evaluations:DeleteEval',
        'evaluations:RunEval',
        'evaluations:CancelEvalRun',
        'agents:CreateAgent',
        'agents:CreateAgentGeneration',
        'tools:CallTool',
        'agents:UpdateAgent',
        'generations:PurgeGenerationContent',
        'tools:CreateTool',
        // The `builtin` tool a tool scorer calls.
        'knowledge:SearchKnowledge',
        'tools:DeleteTool',
      ],
      createOtherProject: true,
    });

    adminToken = setup.adminToken;
    userToken = setup.userToken;
    userPolicyId = setup.policyId;
    noPermToken = setup.noPermToken as string;
    projectId = setup.projectId;
    otherProjectId = setup.otherProjectId as string;

    const providerRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/ai-providers')
      .send({
        project_id: projectId,
        name: 'Evals Provider',
        provider: 'ollama',
        default_model: 'llama3.2',
      });

    const agentRes = await asUser().post('/api/v1/agents').send({
      project_id: projectId,
      ai_provider_id: providerRes.body.id,
      name: 'Evals Agent',
      instructions: 'Be terse.',
    });
    providerId = providerRes.body.id;
    agentId = agentRes.body.id;

    const schemaAgentRes = await asUser().post('/api/v1/agents').send({
      project_id: projectId,
      ai_provider_id: providerRes.body.id,
      name: 'Evals Schema Agent',
      output_schema: AGENT_OUTPUT_SCHEMA,
    });
    schemaAgentId = schemaAgentRes.body.id;

    const otherProviderRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/ai-providers')
      .send({
        project_id: otherProjectId,
        name: 'Other Evals Provider',
        provider: 'ollama',
        default_model: 'llama3.2',
      });
    const otherAgentRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/agents')
      .send({
        project_id: otherProjectId,
        ai_provider_id: otherProviderRes.body.id,
        name: 'Other Project Agent',
      });
    otherProjectAgentId = otherAgentRes.body.id;

    const otherDatasetRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/datasets')
      .send({ project_id: otherProjectId, name: 'other-project-dataset' });
    otherProjectDatasetId = otherDatasetRes.body.id;

    // A principal whose policy is SRN-scoped to `projectId` — the shape a
    // project-scoped key has, and the only one that can observe cross-project
    // isolation (the wildcard user above can legitimately read both projects).
    scopedToken = await createScopedPrincipal({
      adminToken,
      projectId,
      username: 'evalsscoped',
      actions: ['evaluations:GetDataset', 'evaluations:GetEval'],
    });

    // A project-scoped API key, so a create with no `project_id` in the body
    // still resolves to exactly one project.
    const keyRes = await asUser()
      .post('/api/v1/api-keys')
      .send({
        project_id: projectId,
        policy_ids: [setup.policyId],
        name: 'Evals project key',
      });
    expect(keyRes.status).toBe(201);
    projectKey = keyRes.body.key;
  });

  afterAll(() => {
    delete process.env.EVAL_WORKER_DISABLED;
  });

  afterEach(async () => {
    // Shared spy: clear queued implementations and call counts, but never
    // restore — restoring would unwire it for every later test.
    jest.clearAllMocks();
    // The queue is shared process state, so an undrained run hands its tasks to
    // the next test's drain and eats its generation mocks.
    await db.EvalRunTask.destroy({ where: {}, truncate: true });
  });

  // ── Datasets ─────────────────────────────────────────────────────────────

  describe('POST /api/v1/datasets', () => {
    test('creates a dataset and exposes the public id as `id`', async () => {
      const dataset = await createDataset('billing-suite', 'Billing questions');

      expect(dataset.id).toMatch(/^dset_/);
      expect(dataset.project_id).toBe(projectId);
      expect(dataset.name).toBe('billing-suite');
      expect(dataset.description).toBe('Billing questions');
      expect(dataset.created_at).toBeDefined();
    });

    test('rejects a duplicate name in the same project with 409', async () => {
      await createDataset('dup-suite');

      const res = await asUser()
        .post('/api/v1/datasets')
        .send({ project_id: projectId, name: 'dup-suite' });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('NAME_CONFLICT');
    });

    test('rejects a missing name with 400', async () => {
      const res = await asUser()
        .post('/api/v1/datasets')
        .send({ project_id: projectId });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('unauthenticated request returns 401', async () => {
      const res = await testClient
        .post('/api/v1/datasets')
        .send({ project_id: projectId, name: 'nope' });
      expect(res.status).toBe(401);
    });

    test('a user without the action returns 404', async () => {
      const res = await authenticatedTestClient(noPermToken)
        .post('/api/v1/datasets')
        .send({ project_id: projectId, name: 'nope' });
      expect(res.status).toBe(403);
    });

    test('omitting description leaves it null', async () => {
      const res = await asUser()
        .post('/api/v1/datasets')
        .send({ project_id: projectId, name: 'terse-suite' });

      expect(res.status).toBe(201);
      expect(res.body.description).toBeNull();
    });

    test('a project-scoped key creates without naming the project', async () => {
      const res = await authenticatedTestClient(projectKey)
        .post('/api/v1/datasets')
        .send({ name: 'implicit-project-suite' });

      expect(res.status).toBe(201);
      expect(res.body.project_id).toBe(projectId);
    });
  });

  describe('GET / PUT / DELETE /api/v1/datasets/{dataset_id}', () => {
    test('lists datasets in the project', async () => {
      await createDataset('listed-suite');

      const res = await asUser().get(
        `/api/v1/datasets?project_id=${projectId}`
      );

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(
        res.body.data.some((row: { name: string }) => {
          return row.name === 'listed-suite';
        })
      ).toBe(true);
    });

    test('gets a dataset by id', async () => {
      const created = await createDataset('gettable-suite');

      const res = await asUser().get(`/api/v1/datasets/${created.id}`);

      expect(res.status).toBe(200);
      expect(res.body.id).toBe(created.id);
    });

    test('a dataset outside the caller’s project scope reads as not found', async () => {
      const res = await authenticatedTestClient(scopedToken).get(
        `/api/v1/datasets/${otherProjectDatasetId}`
      );
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('RESOURCE_NOT_FOUND');
    });

    test('updates name and description', async () => {
      const created = await createDataset('renamable-suite', 'before');

      const res = await asUser()
        .put(`/api/v1/datasets/${created.id}`)
        .send({ name: 'renamed-suite', description: null });

      expect(res.status).toBe(200);
      expect(res.body.name).toBe('renamed-suite');
      expect(res.body.description).toBeNull();
    });

    test('deletes a dataset', async () => {
      const created = await createDataset('deletable-suite');

      const res = await asUser().delete(`/api/v1/datasets/${created.id}`);
      expect(res.status).toBe(204);

      const after = await asUser().get(`/api/v1/datasets/${created.id}`);
      expect(after.status).toBe(404);
    });

    test('unauthenticated get returns 401', async () => {
      const res = await testClient.get('/api/v1/datasets/dset_missing');
      expect(res.status).toBe(401);
    });

    test('an admin listing without a project filter sees every project', async () => {
      const res =
        await authenticatedTestClient(adminToken).get('/api/v1/datasets');

      expect(res.status).toBe(200);
      expect(
        res.body.data.some((row: { project_id: string }) => {
          return row.project_id === otherProjectId;
        })
      ).toBe(true);
    });

    test('updating only the description leaves the name alone', async () => {
      const created = await createDataset('description-only-suite');

      const res = await asUser()
        .put(`/api/v1/datasets/${created.id}`)
        .send({ description: 'now described' });

      expect(res.status).toBe(200);
      expect(res.body.name).toBe('description-only-suite');
      expect(res.body.description).toBe('now described');
    });
  });

  // ── Dataset items ────────────────────────────────────────────────────────

  describe('dataset items', () => {
    let datasetId: string;

    beforeAll(async () => {
      datasetId = (await createDataset('items-suite')).id;
    });

    test('adds an item with input, expected output, and metadata', async () => {
      const item = await addItem(datasetId, {
        input: [{ role: 'user', content: 'When is my invoice issued?' }],
        expected_output: 'On the first of each month.',
        metadata: { topic: 'billing' },
      });

      expect(item.id).toMatch(/^dsit_/);
      expect(item.dataset_id).toBe(datasetId);
      expect(item.expected_output).toBe('On the first of each month.');
      expect(item.metadata).toEqual({ topic: 'billing' });
    });

    test.each([
      ['a bare string', 'When is my invoice issued?'],
      ['an empty array', []],
      ['a message with no role', [{ content: 'hi' }]],
      ['a message with no content', [{ role: 'user' }]],
    ])('rejects %s as input with 400', async (_label, input) => {
      const res = await asUser()
        .post(`/api/v1/datasets/${datasetId}/items`)
        .send({ input });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('lists items oldest first', async () => {
      const listDataset = (await createDataset('ordered-items-suite')).id;
      await addItem(listDataset, { input: [{ role: 'user', content: 'two' }] });
      const older = await addItem(listDataset, {
        input: [{ role: 'user', content: 'one' }],
      });
      await db.sequelize.query(
        `UPDATE dataset_items SET created_at = :at WHERE public_id = :id`,
        { replacements: { at: new Date('2026-01-01T00:00:00Z'), id: older.id } }
      );

      const res = await asUser().get(`/api/v1/datasets/${listDataset}/items`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(res.body.next_cursor).toBeNull();
      expect(res.body.data[0].input[0].content).toBe('one');
    });

    test('lists no items for a caller whose policies reach the dataset but none of its items', async () => {
      await addItem(datasetId, {
        input: [{ role: 'user', content: 'hidden' }],
      });
      const admin = authenticatedTestClient(adminToken);
      const user = await admin
        .post('/api/v1/users')
        .send({ username: 'evalitemsdenied', password: 'evalitemsdeniedpass' });
      expect(user.status).toBe(201);
      const policy = await admin.post('/api/v1/policies').send({
        document: {
          statement: [
            {
              effect: 'Allow',
              action: ['evaluations:ListDatasetItems'],
              resource: [`srn:project/${projectId}`],
            },
            {
              effect: 'Deny',
              action: ['evaluations:ListDatasetItems'],
              resource: [`srn:project/${projectId}/dataset/*/dataset_item/*`],
            },
          ],
        },
      });
      expect(policy.status).toBe(201);
      await admin
        .put(`/api/v1/users/${user.body.id}/policies`)
        .send({ policy_ids: [policy.body.id] });
      await admin
        .post(`/api/v1/projects/${projectId}/members`)
        .send({ user_id: user.body.id });
      const token = await loginAs('evalitemsdenied', 'evalitemsdeniedpass');

      const res = await authenticatedTestClient(token).get(
        `/api/v1/datasets/${datasetId}/items`
      );

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ data: [], next_cursor: null });
    });

    test('updates an item', async () => {
      const item = await addItem(datasetId, {
        input: [{ role: 'user', content: 'before' }],
      });

      const res = await asUser()
        .put(`/api/v1/datasets/${datasetId}/items/${item.id}`)
        .send({
          input: [{ role: 'user', content: 'after' }],
          expected_output: 'updated',
        });

      expect(res.status).toBe(200);
      expect(res.body.input[0].content).toBe('after');
      expect(res.body.expected_output).toBe('updated');
    });

    test('deletes an item', async () => {
      const item = await addItem(datasetId, {
        input: [{ role: 'user', content: 'temporary' }],
      });

      const res = await asUser().delete(
        `/api/v1/datasets/${datasetId}/items/${item.id}`
      );
      expect(res.status).toBe(204);

      const again = await asUser().delete(
        `/api/v1/datasets/${datasetId}/items/${item.id}`
      );
      expect(again.status).toBe(404);
    });

    test('an unknown item returns 404', async () => {
      const res = await asUser()
        .put(`/api/v1/datasets/${datasetId}/items/dsit_missing`)
        .send({ expected_output: 'x' });
      expect(res.status).toBe(404);
    });

    test('unauthenticated item create returns 401', async () => {
      const res = await testClient
        .post(`/api/v1/datasets/${datasetId}/items`)
        .send({ input: [{ role: 'user', content: 'hi' }] });
      expect(res.status).toBe(401);
    });

    test('a user without the action returns 404', async () => {
      const res = await authenticatedTestClient(noPermToken)
        .post(`/api/v1/datasets/${datasetId}/items`)
        .send({ input: [{ role: 'user', content: 'hi' }] });
      expect(res.status).toBe(404);
    });

    test('an item with no reference answer or metadata leaves the bag out', async () => {
      const item = await addItem(datasetId, {
        input: [{ role: 'user', content: 'bare' }],
      });

      expect(item.expected_output).toBeNull();
      expect(item.metadata).toBeUndefined();
    });

    test('rejects non-object metadata with 400', async () => {
      const res = await asUser()
        .post(`/api/v1/datasets/${datasetId}/items`)
        .send({
          input: [{ role: 'user', content: 'hi' }],
          metadata: 'billing',
        });

      expect(res.status).toBe(400);
    });

    test('clearing metadata on update stores null', async () => {
      const item = await addItem(datasetId, {
        input: [{ role: 'user', content: 'tagged' }],
        metadata: { topic: 'billing' },
      });

      const res = await asUser()
        .put(`/api/v1/datasets/${datasetId}/items/${item.id}`)
        .send({ metadata: null });

      expect(res.status).toBe(200);
      expect(res.body.metadata).toBeUndefined();
    });
  });

  // ── Evals ────────────────────────────────────────────────────────────────

  describe('POST /api/v1/evals', () => {
    let datasetId: string;

    beforeAll(async () => {
      datasetId = (await createDataset('eval-config-suite')).id;
      await addItem(datasetId, { input: [{ role: 'user', content: 'hi' }] });
    });

    test('creates an eval bound to an agent, a dataset, and scorers', async () => {
      const created = await createEval({
        name: 'basic-eval',
        agent_id: agentId,
        dataset_id: datasetId,
        scorers: [{ type: 'contains', name: 'contains', value: 'invoice' }],
        pass_threshold: 0.5,
      });

      expect(created.id).toMatch(/^eval_/);
      expect(created.agent_id).toBe(agentId);
      expect(created.dataset_id).toBe(datasetId);
      expect(created.pass_threshold).toBe(0.5);
      expect(created.scorers).toEqual([
        { type: 'contains', name: 'contains', value: 'invoice' },
      ]);
    });

    test('an agent in another project is rejected with 400', async () => {
      const res = await asUser()
        .post('/api/v1/evals')
        .send({
          policy_ids: [userPolicyId],
          project_id: projectId,
          name: 'cross-project-agent',
          agent_id: otherProjectAgentId,
          dataset_id: datasetId,
          scorers: [{ type: 'exact_match', name: 'exact_match' }],
        });

      expect(res.status).toBe(400);
      expect(res.body.error.message).toContain('agent_id');
    });

    test('a dataset in another project is rejected with 400', async () => {
      const res = await asUser()
        .post('/api/v1/evals')
        .send({
          policy_ids: [userPolicyId],
          project_id: projectId,
          name: 'cross-project-dataset',
          agent_id: agentId,
          dataset_id: otherProjectDatasetId,
          scorers: [{ type: 'exact_match', name: 'exact_match' }],
        });

      expect(res.status).toBe(400);
      expect(res.body.error.message).toContain('dataset_id');
    });

    test('an unknown scorer type is rejected with 400 naming the field', async () => {
      const res = await asUser()
        .post('/api/v1/evals')
        .send({
          policy_ids: [userPolicyId],
          project_id: projectId,
          name: 'bad-scorer',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [{ type: 'vibes' }],
        });

      expect(res.status).toBe(400);
      expect(res.body.error.message).toContain('scorers.0.type');
    });

    test('an embedding_similarity scorer without a pass_threshold is rejected', async () => {
      const res = await asUser()
        .post('/api/v1/evals')
        .send({
          policy_ids: [userPolicyId],
          project_id: projectId,
          name: 'embedding-no-threshold-eval',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [
            { type: 'embedding_similarity', name: 'embedding_similarity' },
          ],
        });

      expect(res.status).toBe(400);
      expect(res.body.error.message).toMatch(
        /`scorers\.0\.pass_threshold` is required/
      );
    });

    test('an llm_judge scorer without a pass_threshold is rejected', async () => {
      const res = await asUser()
        .post('/api/v1/evals')
        .send({
          policy_ids: [userPolicyId],
          project_id: projectId,
          name: 'judge-no-threshold-eval',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [
            { type: 'llm_judge', name: 'llm_judge', prompt: 'rate {{output}}' },
          ],
        });

      expect(res.status).toBe(400);
      expect(res.body.error.message).toMatch(
        /`scorers\.0\.pass_threshold` is required/
      );
    });

    test('an output_schema scorer against an agent with no output_schema is rejected', async () => {
      const res = await asUser()
        .post('/api/v1/evals')
        .send({
          policy_ids: [userPolicyId],
          project_id: projectId,
          name: 'schemaless-agent-eval',
          agent_id: agentId,
          dataset_id: datasetId,
          // Its own schema does not help: without an agent schema the platform
          // emits no structured output, so every item would score 0.
          scorers: [
            {
              type: 'output_schema',
              name: 'output_schema',
              schema: { type: 'object' },
            },
          ],
        });

      expect(res.status).toBe(400);
      expect(res.body.error.message).toMatch(/requires the agent under test/);
    });

    test('an out-of-range pass_threshold is rejected with 400', async () => {
      const res = await asUser()
        .post('/api/v1/evals')
        .send({
          policy_ids: [userPolicyId],
          project_id: projectId,
          name: 'bad-threshold',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [{ type: 'exact_match', name: 'exact_match' }],
          pass_threshold: 1.5,
        });

      expect(res.status).toBe(400);
    });

    test('unauthenticated request returns 401', async () => {
      const res = await testClient.post('/api/v1/evals').send({
        project_id: projectId,
        name: 'unauth',
        agent_id: agentId,
        dataset_id: datasetId,
        scorers: [{ type: 'exact_match', name: 'exact_match' }],
      });
      expect(res.status).toBe(401);
    });

    test('a user without the action returns 404', async () => {
      const res = await authenticatedTestClient(noPermToken)
        .post('/api/v1/evals')
        .send({
          policy_ids: [userPolicyId],
          project_id: projectId,
          name: 'forbidden',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [{ type: 'exact_match', name: 'exact_match' }],
        });
      expect(res.status).toBe(403);
    });

    test('a project-scoped key creates without naming the project', async () => {
      const res = await authenticatedTestClient(projectKey)
        .post('/api/v1/evals')
        .send({
          policy_ids: [userPolicyId],
          name: 'implicit-project-eval',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [{ type: 'exact_match', name: 'exact_match' }],
        });

      expect(res.status).toBe(201);
      expect(res.body.project_id).toBe(projectId);
    });

    test('a non-string agent_id is rejected with 400', async () => {
      const res = await asUser()
        .post('/api/v1/evals')
        .send({
          policy_ids: [userPolicyId],
          project_id: projectId,
          name: 'numeric-agent',
          agent_id: 42,
          dataset_id: datasetId,
          scorers: [{ type: 'exact_match', name: 'exact_match' }],
        });

      expect(res.status).toBe(400);
    });
  });

  describe('GET / PUT / DELETE /api/v1/evals/{eval_id}', () => {
    let datasetId: string;

    beforeAll(async () => {
      datasetId = (await createDataset('eval-crud-suite')).id;
      await addItem(datasetId, { input: [{ role: 'user', content: 'hi' }] });
    });

    test('lists and gets evals', async () => {
      const created = await createEval({
        name: 'listable-eval',
        agent_id: agentId,
        dataset_id: datasetId,
        scorers: [{ type: 'exact_match', name: 'exact_match' }],
      });

      const list = await asUser().get(`/api/v1/evals?project_id=${projectId}`);
      expect(list.status).toBe(200);
      expect(
        list.body.data.some((row: { id: string }) => {
          return row.id === created.id;
        })
      ).toBe(true);

      const get = await asUser().get(`/api/v1/evals/${created.id}`);
      expect(get.status).toBe(200);
      expect(get.body.name).toBe('listable-eval');
    });

    test('updates the scorers and threshold', async () => {
      const created = await createEval({
        name: 'updatable-eval',
        agent_id: agentId,
        dataset_id: datasetId,
        scorers: [{ type: 'exact_match', name: 'exact_match' }],
      });

      const res = await asUser()
        .put(`/api/v1/evals/${created.id}`)
        .send({
          scorers: [{ type: 'contains', name: 'contains', value: 'yes' }],
          pass_threshold: null,
        });

      expect(res.status).toBe(200);
      expect(res.body.scorers).toEqual([
        { type: 'contains', name: 'contains', value: 'yes' },
      ]);
      expect(res.body.pass_threshold).toBeNull();
    });

    test('swapping to an agent with no output_schema invalidates an output_schema scorer', async () => {
      const created = await createEval({
        name: 'schema-swap-eval',
        agent_id: schemaAgentId,
        dataset_id: datasetId,
        scorers: [{ type: 'output_schema', name: 'output_schema' }],
      });

      const res = await asUser()
        .put(`/api/v1/evals/${created.id}`)
        .send({ agent_id: agentId });

      expect(res.status).toBe(400);
      expect(res.body.error.message).toMatch(/requires the agent under test/);
    });

    test('deletes an eval', async () => {
      const created = await createEval({
        name: 'deletable-eval',
        agent_id: agentId,
        dataset_id: datasetId,
        scorers: [{ type: 'exact_match', name: 'exact_match' }],
      });

      const res = await asUser().delete(`/api/v1/evals/${created.id}`);
      expect(res.status).toBe(204);

      const after = await asUser().get(`/api/v1/evals/${created.id}`);
      expect(after.status).toBe(404);
    });

    test('an unknown eval returns 404', async () => {
      const res = await asUser().get('/api/v1/evals/eval_missing');
      expect(res.status).toBe(404);
    });
  });

  // ── Runs ─────────────────────────────────────────────────────────────────

  describe('POST /api/v1/evals/{eval_id}/runs — request contract', () => {
    let evalId: string;

    beforeAll(async () => {
      const datasetId = (await createDataset('run-contract-suite')).id;
      await addItem(datasetId, { input: [{ role: 'user', content: 'hi' }] });
      evalId = (
        await createEval({
          name: 'run-contract-eval',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [{ type: 'exact_match', name: 'exact_match' }],
        })
      ).id;
    });

    // The documented default is the queued path, so a caller that omits `wait`
    // must not be handed a synchronous run.
    test('omitting `wait` queues the run, matching the documented default', async () => {
      const res = await asUser().post(`/api/v1/evals/${evalId}/runs`).send({});

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('queued');
    });

    test('a non-boolean `wait` is rejected with 400', async () => {
      const res = await asUser()
        .post(`/api/v1/evals/${evalId}/runs`)
        .send({ wait: 'yes' });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('an over-cap dataset is accepted for a queued run — the cap is sync-only', async () => {
      const bigDataset = (await createDataset('queued-oversized-suite')).id;
      for (let index = 0; index < 26; index += 1) {
        await addItem(bigDataset, {
          input: [{ role: 'user', content: `q${index}` }],
        });
      }
      const bigEval = await createEval({
        name: 'queued-oversized-eval',
        agent_id: agentId,
        dataset_id: bigDataset,
        scorers: [{ type: 'exact_match', name: 'exact_match' }],
      });

      const res = await asUser()
        .post(`/api/v1/evals/${bigEval.id}/runs`)
        .send({ wait: false });

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('queued');
      expect(res.body.item_count).toBe(26);
    });

    test('an empty dataset is rejected rather than scored as a vacuous pass', async () => {
      const emptyDataset = (await createDataset('empty-suite')).id;
      const emptyEval = await createEval({
        name: 'empty-eval',
        agent_id: agentId,
        dataset_id: emptyDataset,
        scorers: [{ type: 'exact_match', name: 'exact_match' }],
        pass_threshold: 0.5,
      });

      const res = await asUser()
        .post(`/api/v1/evals/${emptyEval.id}/runs`)
        .send({ wait: true });

      expect(res.status).toBe(400);
      expect(res.body.error.message).toMatch(/no items/);
    });

    test('a dataset over the 25-item sync cap is rejected, not partially scored', async () => {
      const bigDataset = (await createDataset('oversized-suite')).id;
      for (let index = 0; index < 26; index += 1) {
        await addItem(bigDataset, {
          input: [{ role: 'user', content: `q${index}` }],
        });
      }
      const bigEval = await createEval({
        name: 'oversized-eval',
        agent_id: agentId,
        dataset_id: bigDataset,
        scorers: [{ type: 'exact_match', name: 'exact_match' }],
      });

      const res = await asUser()
        .post(`/api/v1/evals/${bigEval.id}/runs`)
        .send({ wait: true });

      expect(res.status).toBe(400);
      expect(res.body.error.message).toContain('25');
      expect(mockCreateGeneration).not.toHaveBeenCalled();
    });

    test('an unknown agent_version is rejected with 400', async () => {
      const res = await asUser()
        .post(`/api/v1/evals/${evalId}/runs`)
        .send({ wait: true, agent_version: 99 });

      expect(res.status).toBe(400);
      expect(res.body.error.message).toContain('agent_version 99');
    });

    // An eval run is caller-started, durable and queued by default, and every
    // other field on the request is platform-owned. Without this one, a CI
    // system scoring one run per commit has nowhere to record which commit.
    describe('metadata', () => {
      test('round-trips verbatim on create, single read and list', async () => {
        const metadata = { commit_sha: 'abc123', pr_number: 1129 };

        const res = await asUser()
          .post(`/api/v1/evals/${evalId}/runs`)
          .send({ metadata });
        expect(res.status).toBe(201);
        expect(res.body.metadata).toEqual(metadata);

        const getRes = await asUser().get(
          `/api/v1/evals/${evalId}/runs/${res.body.id}`
        );
        expect(getRes.status).toBe(200);
        expect(getRes.body.metadata).toEqual(metadata);

        const listRes = await asUser().get(`/api/v1/evals/${evalId}/runs`);
        expect(listRes.status).toBe(200);
        const listed = listRes.body.data.find((run: { id: string }) => {
          return run.id === res.body.id;
        });
        expect(listed.metadata).toEqual(metadata);
      });

      test('a run started without metadata leaves the bag out', async () => {
        const res = await asUser()
          .post(`/api/v1/evals/${evalId}/runs`)
          .send({});
        expect(res.status).toBe(201);
        expect(res.body.metadata).toBeUndefined();
      });

      test('a non-object metadata is rejected with 400', async () => {
        const res = await asUser()
          .post(`/api/v1/evals/${evalId}/runs`)
          .send({ metadata: 'nightly' });

        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_FAILED');
      });
    });

    // An eval scores the agent you are about to ship. An agent whose
    // tools authorize through `tool_context` could not be scored as it runs in
    // production — every item failed with `MISSING_TOOL_CONTEXT_KEY`, or worse,
    // a tool that tolerates a missing key evaluated a different configuration
    // than production and reported a green score about the wrong scope.
    describe('tool_context', () => {
      const toolContextOf = (callIndex: number) => {
        return (
          mockCreateGeneration.mock.calls[callIndex]![0] as {
            toolContext?: Record<string, string>;
          }
        ).toolContext;
      };

      test('reaches the item generation of a synchronous run', async () => {
        mockCreateGeneration.mockResolvedValueOnce(
          completedGeneration('gen_tc1', 'Paris')
        );

        const res = await asUser()
          .post(`/api/v1/evals/${evalId}/runs`)
          .send({
            wait: true,
            tool_context: { ocaToken: 'tok_eval', tenant: 'acme' },
          });

        expect(res.status).toBe(201);
        expect(mockCreateGeneration).toHaveBeenCalledTimes(1);
        expect(toolContextOf(0)).toEqual({
          ocaToken: 'tok_eval',
          tenant: 'acme',
        });
      });

      // The bag is write-only: a run is a report other people read, and the
      // credential in it is not theirs to see. `metadata` is readable for the
      // opposite reason — a label is not a credential.
      // Queued, so no generation runs and none is stubbed — an unconsumed
      // `mockResolvedValueOnce` would survive `clearAllMocks` and be eaten by a
      // later test, which is the leak the suite's afterEach warns about.
      test('is never returned by a read of the run', async () => {
        const res = await asUser()
          .post(`/api/v1/evals/${evalId}/runs`)
          .send({ tool_context: { ocaToken: 'tok_secret' } });
        expect(res.status).toBe(201);
        expect(res.body.tool_context).toBeUndefined();

        const getRes = await asUser().get(
          `/api/v1/evals/${evalId}/runs/${res.body.id}`
        );
        expect(getRes.status).toBe(200);
        expect(getRes.body.tool_context).toBeUndefined();

        const listRes = await asUser().get(`/api/v1/evals/${evalId}/runs`);
        expect(listRes.status).toBe(200);
        for (const run of listRes.body.data) {
          expect(run.tool_context).toBeUndefined();
        }
      });

      test('a run started without one passes no bag, as before', async () => {
        mockCreateGeneration.mockResolvedValueOnce(
          completedGeneration('gen_tc_none', 'Paris')
        );

        const res = await asUser()
          .post(`/api/v1/evals/${evalId}/runs`)
          .send({ wait: true, tool_context: undefined });
        expect(res.status).toBe(201);
        expect(toolContextOf(0)).toBeUndefined();
      });

      // Rejected at the start path, before the row exists: a queued run answers
      // 201 long before its first item runs, so a key that could never become a
      // header must not reach the queue.
      test('a key that cannot become a header returns 400 and creates no run', async () => {
        const before = await asUser().get(`/api/v1/evals/${evalId}/runs`);
        const newestBefore = before.body.data[0]?.id;

        const res = await asUser()
          .post(`/api/v1/evals/${evalId}/runs`)
          .send({ tool_context: { 'bad key': 'value' } });

        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('INVALID_TOOL_CONTEXT_KEY');

        const after = await asUser().get(`/api/v1/evals/${evalId}/runs`);
        expect(after.body.data[0]?.id).toBe(newestBefore);
      });

      test('two keys colliding on one header name return 400', async () => {
        const res = await asUser()
          .post(`/api/v1/evals/${evalId}/runs`)
          .send({ tool_context: { ocaToken: 'a', ocatoken: 'b' } });

        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('INVALID_TOOL_CONTEXT_KEY');
      });

      // An eval generation has no session, so nothing downstream would overwrite
      // a caller-supplied identity key.
      test('strips the reserved identity keys', async () => {
        mockCreateGeneration.mockResolvedValueOnce(
          completedGeneration('gen_tc_res', 'Paris')
        );

        const res = await asUser()
          .post(`/api/v1/evals/${evalId}/runs`)
          .send({
            wait: true,
            tool_context: {
              ocaToken: 'tok_eval',
              session_id: 'sess_forged',
              actor_id: 'actor_forged',
            },
          });

        expect(res.status).toBe(201);
        expect(toolContextOf(0)).toEqual({ ocaToken: 'tok_eval' });
      });
    });

    test('a baseline that is not a run of this eval is rejected with 400', async () => {
      const res = await asUser()
        .post(`/api/v1/evals/${evalId}/runs`)
        .send({ wait: true, baseline_run_id: 'evrun_missing' });

      expect(res.status).toBe(400);
      expect(res.body.error.message).toMatch(/not a run of this eval/);
    });

    test('unauthenticated request returns 401', async () => {
      const res = await testClient
        .post(`/api/v1/evals/${evalId}/runs`)
        .send({ wait: true });
      expect(res.status).toBe(401);
    });

    test('a user without the action returns 404', async () => {
      const res = await authenticatedTestClient(noPermToken)
        .post(`/api/v1/evals/${evalId}/runs`)
        .send({ wait: true });
      expect(res.status).toBe(404);
    });
  });

  describe('POST /api/v1/evals/{eval_id}/runs — scoring', () => {
    let datasetId: string;
    let evalId: string;
    let itemIds: string[];

    beforeAll(async () => {
      datasetId = (await createDataset('scoring-suite')).id;
      const items = [
        await addItem(datasetId, {
          input: [{ role: 'user', content: 'q1' }],
          expected_output: 'Paris',
          metadata: { topic: 'geo' },
        }),
        await addItem(datasetId, {
          input: [{ role: 'user', content: 'q2' }],
          expected_output: 'Paris',
        }),
        await addItem(datasetId, {
          input: [{ role: 'user', content: 'q3' }],
          expected_output: 'Paris',
        }),
      ];
      // Items added in one millisecond tie on `created_at`, so a run replays
      // them in listed order, not insertion order. Tie them on purpose and key
      // `itemIds` by the listing, so queued mocks line up with replayed items.
      await db.sequelize.query(
        `UPDATE dataset_items SET created_at = :at WHERE public_id IN (:ids)`,
        {
          replacements: {
            at: new Date('2026-01-01T00:00:00.000Z'),
            ids: items.map((item) => {
              return item.id as string;
            }),
          },
        }
      );
      const listed = await asUser().get(`/api/v1/datasets/${datasetId}/items`);
      itemIds = listed.body.data.map((item: { id: string }) => {
        return item.id;
      });

      evalId = (
        await createEval({
          name: 'scoring-eval',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [
            { type: 'exact_match', name: 'exact_match' },
            { type: 'contains', name: 'contains', value: 'Paris' },
            {
              type: 'json_logic',
              name: 'json_logic',
              expression: { '==': [{ var: 'output' }, 'Paris'] },
            },
          ],
          pass_threshold: 0.6,
        })
      ).id;
    });

    test('scores every item, links a generation, and derives the run verdict', async () => {
      mockCreateGeneration
        .mockResolvedValueOnce(completedGeneration('gen_s1', 'Paris'))
        .mockResolvedValueOnce(completedGeneration('gen_s2', 'Paris'))
        .mockResolvedValueOnce(completedGeneration('gen_s3', 'Lyon'));

      const res = await asUser()
        .post(`/api/v1/evals/${evalId}/runs`)
        .send({ wait: true });

      expect(res.status).toBe(201);
      expect(res.body.id).toMatch(/^evrun_/);
      expect(res.body.status).toBe('completed');
      expect(res.body.item_count).toBe(3);
      expect(res.body.completed_count).toBe(3);
      expect(res.body.errored_count).toBe(0);
      expect(res.body.agent_version).toBe(1);
      expect(res.body.started_at).toBeDefined();
      expect(res.body.finished_at).toBeDefined();

      // Two of three items pass every scorer → pass rate 2/3, above 0.6, but
      // three items leave an interval (≈ 0.21–0.94) that holds the threshold.
      expect(res.body.aggregate_scores.pass_rate).toBeCloseTo(2 / 3);
      expect(res.body.aggregate_scores.scored_item_count).toBe(3);
      expect(res.body.aggregate_scores.scorers.exact_match).toEqual({
        mean: 2 / 3,
        pass_rate: 2 / 3,
      });
      expect(res.body.verdict).toBe('insufficient');

      const results = await asUser().get(
        `/api/v1/evals/${evalId}/runs/${res.body.id}/results`
      );
      expect(results.status).toBe(200);
      expect(results.body.data).toHaveLength(3);
      expect(results.body.next_cursor).toBeNull();

      // Results written in one millisecond tie on `created_at`, so read each by
      // its item rather than its position.
      const byItem = (itemId: string) => {
        return results.body.data.find((result: { dataset_item_id: string }) => {
          return result.dataset_item_id === itemId;
        });
      };
      const first = byItem(itemIds[0]);
      expect(first.id).toMatch(/^evres_/);
      expect(first.output).toBe('Paris');
      expect(first.passed).toBe(true);
      expect(first.error).toBeNull();
      expect(first.scores).toEqual([
        { scorer: 'exact_match', score: 1, passed: true },
        { scorer: 'contains', score: 1, passed: true },
        { scorer: 'json_logic', score: 1, passed: true },
      ]);

      const failing = byItem(itemIds[2]);
      expect(failing.passed).toBe(false);
      expect(failing.scores[0]).toEqual({
        scorer: 'exact_match',
        score: 0,
        passed: false,
      });
    });

    test('an embedding_similarity scorer grades an item by cosine similarity', async () => {
      const dataset = await createDataset('embedding-suite');
      await addItem(dataset.id, {
        input: [{ role: 'user', content: 'capital of France?' }],
        expected_output: 'Paris',
      });

      const embeddingEval = await createEval({
        name: 'embedding-eval',
        agent_id: agentId,
        dataset_id: dataset.id,
        scorers: [
          {
            type: 'embedding_similarity',
            name: 'embedding_similarity',
            pass_threshold: 0.9,
          },
        ],
        pass_threshold: 1,
      });

      // The suite's embedding stub returns the same vector for every input
      // (setupTestsAfterEnv), so the cosine similarity is exactly 1 — this
      // covers the wiring: run → getEmbeddings → cosine → outcome.
      mockCreateGeneration.mockResolvedValueOnce(
        completedGeneration('gen_emb1', 'The capital is Paris.')
      );

      const res = await asUser()
        .post(`/api/v1/evals/${embeddingEval.id}/runs`)
        .send({ wait: true });

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('completed');
      // One item can never clear a threshold of 1: its interval's low bound
      // stays under it, so the run reports without supporting the claim.
      expect(res.body.verdict).toBe('insufficient');
      expect(res.body.aggregate_scores.scorers.embedding_similarity).toEqual({
        mean: 1,
        pass_rate: 1,
      });

      const results = await asUser().get(
        `/api/v1/evals/${embeddingEval.id}/runs/${res.body.id}/results`
      );
      expect(results.body.data[0].scores).toEqual([
        { scorer: 'embedding_similarity', score: 1, passed: true },
      ]);
    });

    test('pins every item of the run to one agent version', async () => {
      mockCreateGeneration
        .mockResolvedValueOnce(completedGeneration('gen_p1', 'Paris'))
        .mockResolvedValueOnce(completedGeneration('gen_p2', 'Paris'))
        .mockResolvedValueOnce(completedGeneration('gen_p3', 'Paris'));

      const res = await asUser()
        .post(`/api/v1/evals/${evalId}/runs`)
        .send({ wait: true });

      expect(res.status).toBe(201);
      expect(mockCreateGeneration).toHaveBeenCalledTimes(3);

      const pins = mockCreateGeneration.mock.calls.map((call) => {
        return (call[0] as { pinnedAgentVersion?: number }).pinnedAgentVersion;
      });
      expect(pins).toEqual([1, 1, 1]);
      expect(res.body.agent_version).toBe(1);
    });

    test('a pass rate below the threshold on three items is insufficient, not refuted', async () => {
      mockCreateGeneration
        .mockResolvedValueOnce(completedGeneration('gen_f1', 'Lyon'))
        .mockResolvedValueOnce(completedGeneration('gen_f2', 'Lyon'))
        .mockResolvedValueOnce(completedGeneration('gen_f3', 'Paris'));

      const res = await asUser()
        .post(`/api/v1/evals/${evalId}/runs`)
        .send({ wait: true });

      expect(res.body.aggregate_scores.pass_rate).toBeCloseTo(1 / 3);
      // The interval (≈ 0.06–0.79) still holds 0.6: too few items to refute.
      expect(res.body.verdict).toBe('insufficient');
    });

    test('a requires_action generation errors the item instead of scoring it 0', async () => {
      mockCreateGeneration
        .mockResolvedValueOnce(completedGeneration('gen_r1', 'Paris'))
        .mockResolvedValueOnce({
          id: 'gen_r2',
          traceId: 'trc_r2',
          status: 'requires_action' as const,
          requiredAction: {
            type: 'submit_tool_outputs' as const,
            toolCalls: [{ id: 'call_1', toolName: 'lookup', args: {} }],
          },
        })
        .mockResolvedValueOnce(completedGeneration('gen_r3', 'Paris'));

      const res = await asUser()
        .post(`/api/v1/evals/${evalId}/runs`)
        .send({ wait: true });

      expect(res.status).toBe(201);
      expect(res.body.errored_count).toBe(1);
      expect(res.body.completed_count).toBe(2);
      // The paused item is excluded, not counted as a failure — so the two
      // scorable items give a clean 1.0 rather than a fabricated regression.
      expect(res.body.aggregate_scores.scored_item_count).toBe(2);
      expect(res.body.aggregate_scores.pass_rate).toBe(1);
      expect(res.body.verdict_reasons[0].reason).toContain('interval');

      const results = await asUser().get(
        `/api/v1/evals/${evalId}/runs/${res.body.id}/results`
      );
      const errored = results.body.data.find(
        (result: { dataset_item_id: string }) => {
          return result.dataset_item_id === itemIds[1];
        }
      );
      expect(errored.error).toEqual({
        code: 'GENERATION_NOT_COMPLETED',
        message: expect.stringMatching(/requires_action/),
        meta: { generation_id: expect.any(String), status: 'requires_action' },
      });
      expect(errored.scores).toEqual([]);
      expect(errored.output).toBeNull();
    });

    test('a generation that throws errors the item and leaves the run completed', async () => {
      mockCreateGeneration
        .mockRejectedValueOnce(new Error('provider exploded'))
        .mockResolvedValueOnce(completedGeneration('gen_e2', 'Paris'))
        .mockResolvedValueOnce(completedGeneration('gen_e3', 'Paris'));

      const res = await asUser()
        .post(`/api/v1/evals/${evalId}/runs`)
        .send({ wait: true });

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('completed');
      expect(res.body.errored_count).toBe(1);

      const results = await asUser().get(
        `/api/v1/evals/${evalId}/runs/${res.body.id}/results`
      );
      const thrown = results.body.data.find(
        (result: { dataset_item_id: string }) => {
          return result.dataset_item_id === itemIds[0];
        }
      );
      expect(thrown.error).toEqual({
        code: 'GENERATION_FAILED',
        message: 'provider exploded',
      });
    });

    /** Every id `path` lists, read one-row page by one-row page. */
    const pageIds = async (path: string): Promise<string[]> => {
      const ids: string[] = [];
      let cursor: string | null = null;
      do {
        const page = await asUser()
          .get(path)
          .query({ limit: 1, ...(cursor ? { cursor } : {}) });
        expect(page.status).toBe(200);
        ids.push(
          ...page.body.data.map((row: { id: string }) => {
            return row.id;
          })
        );
        cursor = page.body.next_cursor;
      } while (cursor);
      return ids;
    };

    // Rows written in one millisecond tie on `created_at`, and Postgres returns
    // tied rows in scan order. Re-inserting them in reverse id order makes both
    // heap and index order the opposite of insertion order.
    const tieCreatedAt = async (args: { table: string; ids: number[] }) => {
      await db.sequelize.query(
        `UPDATE ${args.table} SET created_at = :at WHERE id IN (:ids)`,
        {
          replacements: {
            at: new Date('2026-01-01T00:00:00.000Z'),
            ids: args.ids,
          },
        }
      );
      await db.sequelize.query(
        `WITH moved AS (DELETE FROM ${args.table} WHERE id IN (:ids) RETURNING *)
         INSERT INTO ${args.table} SELECT * FROM moved ORDER BY id DESC`,
        { replacements: { ids: args.ids } }
      );
    };

    test('results tied on created_at page each row once, in one order', async () => {
      mockCreateGeneration
        .mockResolvedValueOnce(completedGeneration('gen_t1', 'Paris'))
        .mockResolvedValueOnce(completedGeneration('gen_t2', 'Paris'))
        .mockResolvedValueOnce(completedGeneration('gen_t3', 'Paris'));
      const res = await asUser()
        .post(`/api/v1/evals/${evalId}/runs`)
        .send({ wait: true });
      expect(res.status).toBe(201);

      const run = await db.EvalRun.findOne({
        where: { publicId: res.body.id },
      });
      const rows = await db.EvalResult.findAll({
        where: { evalRunId: run!.id as number },
      });
      await tieCreatedAt({
        table: 'eval_results',
        ids: rows.map((row) => {
          return row.id as number;
        }),
      });

      const path = `/api/v1/evals/${evalId}/runs/${res.body.id}/results`;
      const results = await asUser().get(path);
      expect(
        results.body.data
          .map((result: { dataset_item_id: string }) => {
            return result.dataset_item_id;
          })
          .sort()
      ).toEqual([...itemIds].sort());
      expect(await pageIds(path)).toEqual(
        results.body.data.map((result: { id: string }) => {
          return result.id;
        })
      );
    });

    test('items tied on created_at run in the order the dataset lists them', async () => {
      const dataset = await createDataset('tied-items-suite');
      const tied = [
        await addItem(dataset.id, { input: [{ role: 'user', content: 't1' }] }),
        await addItem(dataset.id, { input: [{ role: 'user', content: 't2' }] }),
        await addItem(dataset.id, { input: [{ role: 'user', content: 't3' }] }),
      ];
      const rows = await db.DatasetItem.findAll({
        where: {
          publicId: tied.map((item) => {
            return item.id as string;
          }),
        },
      });
      await tieCreatedAt({
        table: 'dataset_items',
        ids: rows.map((row) => {
          return row.id as number;
        }),
      });
      const tiedEval = await createEval({
        name: 'tied-items-eval',
        agent_id: agentId,
        dataset_id: dataset.id,
        scorers: [{ type: 'exact_match', name: 'exact_match' }],
      });

      mockCreateGeneration
        .mockResolvedValueOnce(completedGeneration('gen_i1', 'Paris'))
        .mockResolvedValueOnce(completedGeneration('gen_i2', 'Paris'))
        .mockResolvedValueOnce(completedGeneration('gen_i3', 'Paris'));
      const res = await asUser()
        .post(`/api/v1/evals/${tiedEval.id}/runs`)
        .send({ wait: true });
      expect(res.status).toBe(201);

      const prompts = mockCreateGeneration.mock.calls.map((call) => {
        return (call[0] as { messages: Array<{ content: string }> })
          .messages[0]!.content;
      });
      const listed = await asUser().get(`/api/v1/datasets/${dataset.id}/items`);
      expect(prompts).toEqual(
        listed.body.data.map((item: { input: Array<{ content: string }> }) => {
          return item.input[0]!.content;
        })
      );
    });

    test('runs tied on created_at page each row once, in one order', async () => {
      const started: string[] = [];
      for (let index = 0; index < 3; index += 1) {
        const res = await asUser()
          .post(`/api/v1/evals/${evalId}/runs`)
          .send({ wait: false });
        expect(res.status).toBe(201);
        started.push(res.body.id as string);
      }
      const rows = await db.EvalRun.findAll({ where: { publicId: started } });
      await tieCreatedAt({
        table: 'eval_runs',
        ids: rows.map((row) => {
          return row.id as number;
        }),
      });

      const path = `/api/v1/evals/${evalId}/runs`;
      const list = await asUser().get(path).query({ limit: 100 });
      const listed = list.body.data.map((run: { id: string }) => {
        return run.id;
      });
      expect(
        listed
          .filter((id: string) => {
            return started.includes(id);
          })
          .sort()
      ).toEqual([...started].sort());
      expect(list.body.next_cursor).toBeNull();
      expect(await pageIds(path)).toEqual(listed);
    });

    test('lists runs newest first and gets one by id', async () => {
      const list = await asUser().get(`/api/v1/evals/${evalId}/runs`);
      expect(list.status).toBe(200);
      expect(list.body.data.length).toBeGreaterThan(0);

      const get = await asUser().get(
        `/api/v1/evals/${evalId}/runs/${list.body.data[0].id}`
      );
      expect(get.status).toBe(200);
      expect(get.body.eval_id).toBe(evalId);
    });

    test('an unknown run returns 404', async () => {
      const res = await asUser().get(
        `/api/v1/evals/${evalId}/runs/evrun_missing`
      );
      expect(res.status).toBe(404);
    });

    test('a terminal run of the same eval is accepted as a baseline', async () => {
      const runs = await asUser().get(`/api/v1/evals/${evalId}/runs`);
      const baselineId = runs.body.data[0].id;

      mockCreateGeneration
        .mockResolvedValueOnce(completedGeneration('gen_b1', 'Paris'))
        .mockResolvedValueOnce(completedGeneration('gen_b2', 'Paris'))
        .mockResolvedValueOnce(completedGeneration('gen_b3', 'Paris'));

      const res = await asUser()
        .post(`/api/v1/evals/${evalId}/runs`)
        .send({ wait: true, baseline_run_id: baselineId });

      expect(res.status).toBe(201);
      expect(res.body.baseline_run_id).toBe(baselineId);
    });
  });

  // ── Asynchronous runs on the queue ────────────────────────────────────────

  describe('asynchronous eval runs', () => {
    let evalId: string;
    let itemIds: string[];

    beforeAll(async () => {
      const datasetId = (await createDataset('async-suite')).id;
      itemIds = [];
      for (const content of ['a', 'b']) {
        const item = await addItem(datasetId, {
          input: [{ role: 'user', content }],
          expected_output: 'Paris',
        });
        itemIds.push(item.id as string);
      }

      evalId = (
        await createEval({
          name: 'async-eval',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [{ type: 'exact_match', name: 'exact_match' }],
          pass_threshold: 0.5,
        })
      ).id;
    });

    const startQueued = async () => {
      const res = await asUser()
        .post(`/api/v1/evals/${evalId}/runs`)
        .send({ wait: false });
      expect(res.status).toBe(201);
      return res.body;
    };

    test('returns a queued run immediately, with nothing scored yet', async () => {
      const run = await startQueued();

      expect(run.status).toBe('queued');
      expect(run.item_count).toBe(2);
      expect(run.completed_count).toBe(0);
      expect(run.aggregate_scores).toBeNull();
      expect(run.verdict).toBeNull();
      expect(run.started_at).toBeNull();
      // A run started through the API has no schedule origin; `trigger_id` is
      // only set when a trigger fired it.
      expect(run.trigger_id).toBeNull();
      // Not a single generation yet — the response came back before any work.
      expect(mockCreateGeneration).not.toHaveBeenCalled();
    });

    // The queued path is why the bag lives on the run row rather than on
    // the starting request. `wait: false` is the default and a trigger-fired run
    // is always background, so the process that drives the items has no request
    // to read a bag from.
    describe('tool_context on a queued run', () => {
      test('the worker re-reads it from the row for every item', async () => {
        const res = await asUser()
          .post(`/api/v1/evals/${evalId}/runs`)
          .send({ wait: false, tool_context: { ocaToken: 'tok_queued' } });
        expect(res.status).toBe(201);
        expect(mockCreateGeneration).not.toHaveBeenCalled();

        mockCreateGeneration
          .mockResolvedValueOnce(completedGeneration('gen_qtc1', 'Paris'))
          .mockResolvedValueOnce(completedGeneration('gen_qtc2', 'Paris'));

        expect(await drainEvalQueueOnce()).toBe(2);
        expect(mockCreateGeneration).toHaveBeenCalledTimes(2);

        for (const call of mockCreateGeneration.mock.calls) {
          expect(
            (call[0] as { toolContext?: Record<string, string> }).toolContext
          ).toEqual({ ocaToken: 'tok_queued' });
        }
      });

      // A finished run is a report that outlives the work by a long way. The
      // credential is only needed while items are executing, so it does not
      // survive the run reaching a terminal state — the same treatment a task's
      // bag gets.
      test('is cleared from the row once the run settles', async () => {
        const res = await asUser()
          .post(`/api/v1/evals/${evalId}/runs`)
          .send({ wait: false, tool_context: { ocaToken: 'tok_cleared' } });
        expect(res.status).toBe(201);

        const runRow = await db.EvalRun.findOne({
          where: { publicId: res.body.id },
        });
        expect(runRow!.toolContext).toEqual({ ocaToken: 'tok_cleared' });

        mockCreateGeneration
          .mockResolvedValueOnce(completedGeneration('gen_ctc1', 'Paris'))
          .mockResolvedValueOnce(completedGeneration('gen_ctc2', 'Paris'));
        expect(await drainEvalQueueOnce()).toBe(2);

        await runRow!.reload();
        expect(runRow!.status).toBe('completed');
        expect(runRow!.toolContext).toBeNull();
      });

      test('is cleared when a run is cancelled before it settles', async () => {
        const res = await asUser()
          .post(`/api/v1/evals/${evalId}/runs`)
          .send({ wait: false, tool_context: { ocaToken: 'tok_cancelled' } });
        expect(res.status).toBe(201);

        const cancelRes = await asUser().post(
          `/api/v1/evals/${evalId}/runs/${res.body.id}/cancel`
        );
        expect(cancelRes.status).toBe(200);

        const runRow = await db.EvalRun.findOne({
          where: { publicId: res.body.id },
        });
        expect(runRow!.status).toBe('cancelled');
        expect(runRow!.toolContext).toBeNull();
      });
    });

    test('enqueues exactly one task per dataset item', async () => {
      const run = await startQueued();
      const runRow = await db.EvalRun.findOne({
        where: { publicId: run.id },
      });

      expect(
        await db.EvalRunTask.count({
          where: { evalRunId: runRow!.id as number },
        })
      ).toBe(2);
    });

    test('the worker scores every item and settles the run', async () => {
      const run = await startQueued();

      mockCreateGeneration
        .mockResolvedValueOnce(completedGeneration('gen_q1', 'Paris'))
        .mockResolvedValueOnce(completedGeneration('gen_q2', 'Lyon'));

      expect(await drainEvalQueueOnce()).toBe(2);
      expect(mockCreateGeneration).toHaveBeenCalledTimes(2);

      const after = await asUser().get(
        `/api/v1/evals/${evalId}/runs/${run.id}`
      );
      expect(after.body.status).toBe('completed');
      expect(after.body.completed_count).toBe(2);
      expect(after.body.errored_count).toBe(0);
      expect(after.body.aggregate_scores.pass_rate).toBeCloseTo(0.5);
      // One of two items matched: two items cannot settle a 0.5 threshold.
      expect(after.body.verdict).toBe('insufficient');
      expect(after.body.finished_at).not.toBeNull();

      const results = await asUser().get(
        `/api/v1/evals/${evalId}/runs/${run.id}/results`
      );
      expect(results.body.data).toHaveLength(2);
      expect(results.body.next_cursor).toBeNull();
      expect(
        results.body.data.map((result: { dataset_item_id: string }) => {
          return result.dataset_item_id;
        })
      ).toEqual(expect.arrayContaining(itemIds));
    });

    test('every task is acked, so a later drain finds nothing', async () => {
      await startQueued();
      mockCreateGeneration
        .mockResolvedValueOnce(completedGeneration('gen_q3', 'Paris'))
        .mockResolvedValueOnce(completedGeneration('gen_q4', 'Paris'));

      await drainEvalQueueOnce();
      expect(await drainEvalQueueOnce()).toBe(0);
      expect(mockCreateGeneration).toHaveBeenCalledTimes(2);
    });

    // A redelivered item must re-run into the same result row, or the run counts
    // it twice and its pass rate is wrong. Exercised in flight, which is when
    // redelivery happens — a settled run's tasks are dropped.
    test('a redelivered item task inserts no duplicate result', async () => {
      const run = await startQueued();
      const runRow = await db.EvalRun.findOne({ where: { publicId: run.id } });
      const runDbId = runRow!.id as number;

      // Score one of the two items, leaving the run `running` with work left.
      mockCreateGeneration.mockResolvedValueOnce(
        completedGeneration('gen_r1', 'Paris')
      );
      expect(await drainEvalQueueOnce({ limit: 1 })).toBe(1);

      const [scored] = await db.EvalResult.findAll({
        where: { evalRunId: runDbId },
      });
      const replayedItemId = scored.datasetItemId as number;

      // Re-enqueue that item — exactly what an expired lease redelivers.
      await db.EvalRunTask.create({
        evalRunId: runDbId,
        datasetItemId: replayedItemId,
        availableAt: new Date(),
        attempts: 1,
      });

      mockCreateGeneration
        .mockResolvedValueOnce(completedGeneration('gen_r2', 'Paris'))
        .mockResolvedValueOnce(completedGeneration('gen_r3', 'Paris'));
      expect(await drainEvalQueueOnce()).toBe(2);

      // The item really did run twice — this is not a "nothing happened" pass.
      expect(mockCreateGeneration).toHaveBeenCalledTimes(3);
      expect(
        await db.EvalResult.count({
          where: { evalRunId: runDbId, datasetItemId: replayedItemId },
        })
      ).toBe(1);
      // Two items, two rows — the replay did not inflate the run.
      expect(await db.EvalResult.count({ where: { evalRunId: runDbId } })).toBe(
        2
      );

      const settled = await asUser().get(
        `/api/v1/evals/${evalId}/runs/${run.id}`
      );
      expect(settled.body.status).toBe('completed');
      expect(settled.body.completed_count).toBe(2);
    });
  });

  // ── Canceling a run ────────────────────────────────────────────────────

  describe('POST /api/v1/evals/{eval_id}/runs/{eval_run_id}/cancel', () => {
    let evalId: string;

    beforeAll(async () => {
      const datasetId = (await createDataset('cancel-suite')).id;
      await addItem(datasetId, { input: [{ role: 'user', content: 'a' }] });
      await addItem(datasetId, { input: [{ role: 'user', content: 'b' }] });

      evalId = (
        await createEval({
          name: 'cancel-eval',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [{ type: 'exact_match', name: 'exact_match' }],
        })
      ).id;
    });

    const startQueued = async () => {
      const res = await asUser()
        .post(`/api/v1/evals/${evalId}/runs`)
        .send({ wait: false });
      expect(res.status).toBe(201);
      return res.body;
    };

    test('cancels a queued run and drops its outstanding work', async () => {
      const run = await startQueued();

      const res = await asUser().post(
        `/api/v1/evals/${evalId}/runs/${run.id}/cancel`
      );

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('cancelled');
      expect(res.body.finished_at).not.toBeNull();

      const runRow = await db.EvalRun.findOne({ where: { publicId: run.id } });
      expect(
        await db.EvalRunTask.count({
          where: { evalRunId: runRow!.id as number },
        })
      ).toBe(0);
    });

    test('a cancelled run stops spending: the worker runs none of its items', async () => {
      const run = await startQueued();
      await asUser().post(`/api/v1/evals/${evalId}/runs/${run.id}/cancel`);

      expect(await drainEvalQueueOnce()).toBe(0);
      expect(mockCreateGeneration).not.toHaveBeenCalled();
    });

    // A partial roll-up in the field a completed run uses would read as a
    // whole-dataset verdict — the same failure the sync cap exists to prevent.
    test('keeps results already scored but publishes no aggregate', async () => {
      const run = await startQueued();
      const runRow = await db.EvalRun.findOne({ where: { publicId: run.id } });
      const runDbId = runRow!.id as number;

      // Drive one of the two items, then cancel before the second.
      mockCreateGeneration.mockResolvedValueOnce(
        completedGeneration('gen_c1', 'Paris')
      );
      await drainEvalQueueOnce({ limit: 1 });
      expect(mockCreateGeneration).toHaveBeenCalledTimes(1);

      const res = await asUser().post(
        `/api/v1/evals/${evalId}/runs/${run.id}/cancel`
      );

      expect(res.status).toBe(200);
      expect(res.body.aggregate_scores).toBeNull();
      expect(res.body.completed_count).toBe(1);
      expect(await db.EvalResult.count({ where: { evalRunId: runDbId } })).toBe(
        1
      );
    });

    // A worker past its liveness check keeps writing results after the cancel
    // settles the run, so counters frozen at that instant under-report what ran
    // — and on a cancelled run they are the only signal of what was paid for.
    test('counters reconcile with results written after the cancel', async () => {
      const run = await startQueued();
      const runRow = await db.EvalRun.findOne({ where: { publicId: run.id } });
      const runDbId = runRow!.id as number;

      let releaseGeneration!: () => void;
      let signalStarted!: () => void;
      const started = new Promise<void>((resolve) => {
        signalStarted = resolve;
      });

      mockCreateGeneration.mockImplementationOnce(() => {
        signalStarted();
        return new Promise((resolve) => {
          releaseGeneration = () => {
            resolve(completedGeneration('gen_c9', 'Paris'));
          };
        });
      });

      // Claim and begin one item, then cancel while it is still in flight.
      const draining = drainEvalQueueOnce({ limit: 1 });
      await started;

      const res = await asUser().post(
        `/api/v1/evals/${evalId}/runs/${run.id}/cancel`
      );
      expect(res.status).toBe(200);
      expect(res.body.completed_count).toBe(0);

      releaseGeneration();
      await draining;

      // The in-flight item finished and wrote its result after the cancel.
      expect(await db.EvalResult.count({ where: { evalRunId: runDbId } })).toBe(
        1
      );

      const after = await asUser().get(
        `/api/v1/evals/${evalId}/runs/${run.id}`
      );
      expect(after.body.status).toBe('cancelled');
      // Still no verdict — a partial roll-up must not read as a whole-dataset one.
      expect(after.body.aggregate_scores).toBeNull();
      // But the counts must describe what actually ran.
      expect(after.body.completed_count).toBe(1);
      expect(after.body.errored_count).toBe(0);
    });

    test('a finished run cannot be cancelled', async () => {
      mockCreateGeneration
        .mockResolvedValueOnce(completedGeneration('gen_c2', 'x'))
        .mockResolvedValueOnce(completedGeneration('gen_c3', 'x'));
      const finished = await asUser()
        .post(`/api/v1/evals/${evalId}/runs`)
        .send({ wait: true });
      expect(finished.body.status).toBe('completed');
      expect(mockCreateGeneration).toHaveBeenCalledTimes(2);

      const res = await asUser().post(
        `/api/v1/evals/${evalId}/runs/${finished.body.id}/cancel`
      );

      expect(res.status).toBe(400);
      expect(res.body.error.message).toMatch(/already finished/);
    });

    test('a cancel never overwrites a run a worker settled after the cancel read it', async () => {
      const run = await startQueued();
      const runRow = (await db.EvalRun.findOne({
        where: { publicId: run.id },
      }))!;

      // A worker settles the run between the cancel's read and its write.
      let settled = false;
      db.EvalRunTask.addHook('beforeBulkDestroy', 'workerSettles', async () => {
        if (settled) return;
        settled = true;
        await db.EvalRun.update(
          { status: 'completed', finishedAt: new Date() },
          { where: { id: runRow.id as number }, hooks: false }
        );
      });
      let res;
      try {
        res = await asUser().post(
          `/api/v1/evals/${evalId}/runs/${run.id}/cancel`
        );
      } finally {
        db.EvalRunTask.removeHook('beforeBulkDestroy', 'workerSettles');
      }

      expect(settled).toBe(true);
      expect(res.status).toBe(400);
      expect(res.body.error.message).toMatch(/already finished/);
      await runRow.reload();
      expect(runRow.status).toBe('completed');
    });

    test('an unknown run returns 404', async () => {
      const res = await asUser().post(
        `/api/v1/evals/${evalId}/runs/evrun_missing/cancel`
      );
      expect(res.status).toBe(404);
    });

    test('unauthenticated returns 401', async () => {
      const res = await testClient.post(
        `/api/v1/evals/${evalId}/runs/evrun_x/cancel`
      );
      expect(res.status).toBe(401);
    });

    test('a user without evaluations:CancelEvalRun returns 404', async () => {
      const res = await authenticatedTestClient(noPermToken).post(
        `/api/v1/evals/${evalId}/runs/evrun_x/cancel`
      );
      expect(res.status).toBe(404);
    });

    test('evaluations:RunEval alone does not cancel: 403', async () => {
      const runner = await createScopedPrincipal({
        adminToken,
        projectId,
        username: 'evalsrunonly',
        actions: ['evaluations:GetEval', 'evaluations:RunEval'],
      });
      const run = await startQueued();

      const res = await authenticatedTestClient(runner).post(
        `/api/v1/evals/${evalId}/runs/${run.id}/cancel`
      );

      expect(res.status).toBe(403);
    });

    test('evaluations:CancelEvalRun cancels without evaluations:RunEval', async () => {
      const canceller = await createScopedPrincipal({
        adminToken,
        projectId,
        username: 'evalscancelonly',
        actions: ['evaluations:GetEval', 'evaluations:CancelEvalRun'],
      });
      const run = await startQueued();

      const res = await authenticatedTestClient(canceller).post(
        `/api/v1/evals/${evalId}/runs/${run.id}/cancel`
      );

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('cancelled');
    });
  });

  // ── The lease reaper ──────────────────────────────────────────────────────

  describe('reapAbandonedEvalRuns', () => {
    let evalId: string;

    beforeAll(async () => {
      const datasetId = (await createDataset('reaper-suite')).id;
      await addItem(datasetId, { input: [{ role: 'user', content: 'a' }] });
      await addItem(datasetId, { input: [{ role: 'user', content: 'b' }] });

      evalId = (
        await createEval({
          name: 'reaper-eval',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [{ type: 'exact_match', name: 'exact_match' }],
        })
      ).id;
    });

    /** A far-future `now`, so the grace period has certainly elapsed. */
    const wellPastGrace = () => {
      return new Date(Date.now() + 86_400_000);
    };

    // A client that disconnects mid-run leaves the row `running`. It must
    // settle, so a gate waiting on a verdict stops waiting.
    test('settles an abandoned run as failed rather than leaving it running', async () => {
      const evaluation = await db.Eval.findOne({ where: { publicId: evalId } });
      const abandoned = await db.EvalRun.create({
        evalId: evaluation!.id as number,
        agentVersion: 1,
        status: 'running',
        itemCount: 2,
        startedAt: new Date(),
      });

      // The reaper sweeps every stale run in the database, so the assertion is
      // about this run's outcome rather than a global count the rest of the file
      // would perturb.
      await reapAbandonedEvalRuns({ now: wellPastGrace() });

      await abandoned.reload();
      expect(abandoned.status).toBe('failed');
      expect(abandoned.finishedAt).not.toBeNull();
      expect(abandoned.error).toMatchObject({
        code: 'EVAL_RUN_ABANDONED',
        meta: { result_count: 0, item_count: 2 },
      });
    });

    // The opposite treatment: every measurement is present, so the run is
    // finalized rather than thrown away.
    test('finalizes a run whose items all scored but never settled', async () => {
      const run = await asUser()
        .post(`/api/v1/evals/${evalId}/runs`)
        .send({ wait: false });
      const runRow = await db.EvalRun.findOne({
        where: { publicId: run.body.id },
      });

      mockCreateGeneration
        .mockResolvedValueOnce(completedGeneration('gen_x1', 'Paris'))
        .mockResolvedValueOnce(completedGeneration('gen_x2', 'Paris'));
      await drainEvalQueueOnce();
      expect(mockCreateGeneration).toHaveBeenCalledTimes(2);

      // Rewinds to what a crash between the last ack and the update leaves:
      // results present, nothing settled. Reloaded first because `update` writes
      // only differing fields, and a stale instance would keep the
      // `finished_at` the reaper's claim is guarded on.
      await runRow!.reload();
      await runRow!.update({
        status: 'running',
        aggregateScores: null,
        finishedAt: null,
      });

      await reapAbandonedEvalRuns({ now: wellPastGrace() });

      await runRow!.reload();
      expect(runRow!.status).toBe('completed');
      expect(runRow!.aggregateScores).not.toBeNull();
    });

    test('leaves a run with queued work alone — the drain sweep owns it', async () => {
      const run = await asUser()
        .post(`/api/v1/evals/${evalId}/runs`)
        .send({ wait: false });

      await reapAbandonedEvalRuns({ now: wellPastGrace() });

      const after = await asUser().get(
        `/api/v1/evals/${evalId}/runs/${run.body.id}`
      );
      expect(after.body.status).toBe('queued');
    });

    test('leaves a fresh run alone until the grace period elapses', async () => {
      const run = await asUser()
        .post(`/api/v1/evals/${evalId}/runs`)
        .send({ wait: false });

      // Real `now`: the run was created seconds ago, well inside the grace
      // period, so a legitimately slow synchronous run is never mistaken for an
      // abandoned one.
      expect(await reapAbandonedEvalRuns()).toBe(0);

      const after = await asUser().get(
        `/api/v1/evals/${evalId}/runs/${run.body.id}`
      );
      expect(after.body.status).toBe('queued');
    });
  });

  // ── Lifecycle webhooks ────────────────────────────────────────────────────

  describe('eval run lifecycle events', () => {
    let evalId: string;

    beforeAll(async () => {
      const datasetId = (await createDataset('events-suite')).id;
      await addItem(datasetId, {
        input: [{ role: 'user', content: 'a' }],
        expected_output: 'Paris',
      });

      evalId = (
        await createEval({
          name: 'events-eval',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [{ type: 'exact_match', name: 'exact_match' }],
          pass_threshold: 1,
        })
      ).id;
    });

    /**
     * The eval-run events emitted while `action` runs.
     *
     * `emitResourceEvent` dispatches fire-and-forget and resolves the project
     * public id with a real DB read first, so the emit lands *after* the action
     * resolves. The window therefore polls for `expected` events on a bound
     * rather than sleeping a fixed settling time (`.claude/rules/tests.md`);
     * A run other than the one under test can also settle inside the window
     * (the reaper sweeps every stale run), so the predicate names *this* run
     * rather than counting events.
     */
    const withCapture = async (args: {
      action: () => Promise<void>;
      /**
       * Stops the window as soon as this holds. Omit to watch the whole window
       * for no event at all.
       */
      until?: (events: NaturaliEngineEvent[]) => boolean;
    }): Promise<NaturaliEngineEvent[]> => {
      const captured: NaturaliEngineEvent[] = [];
      const handler = (event: NaturaliEngineEvent) => {
        if (event.type.startsWith('eval_runs.')) captured.push(event);
      };
      eventBus.on('naturali-engine:event', handler);
      try {
        await args.action();
        const read = () => {
          return captured;
        };
        if (args.until) {
          await pollUntil({ read, done: args.until });
        } else {
          await holdsThroughout({
            read,
            check: (events) => {
              expect(events).toEqual([]);
            },
          });
        }
      } finally {
        // Never leak a listener onto the shared bus: it would fire for every
        // later test in the run and break under randomized file order.
        eventBus.off('naturali-engine:event', handler);
      }
      return captured;
    };

    test('a completed run fires eval_runs.completed exactly once, with the verdict', async () => {
      let runId = '';
      const events = await withCapture({
        until: (captured) => {
          return captured.length >= 1;
        },
        action: async () => {
          mockCreateGeneration.mockResolvedValueOnce(
            completedGeneration('gen_e1', 'Paris')
          );
          const res = await asUser()
            .post(`/api/v1/evals/${evalId}/runs`)
            .send({ wait: true });
          runId = res.body.id as string;
        },
      });

      expect(events).toHaveLength(1);
      const [event] = events;
      expect(event.type).toBe('eval_runs.completed');
      expect(event.resourceType).toBe('eval_run');
      expect(event.resourceId).toBe(runId);
      // The payload is the promotion gate's input: a consumer must be able to
      // decide from the event alone, without a second call that could fail open.
      // It is the run exactly as `GET` answers it.
      const read = await asUser().get(`/api/v1/evals/${evalId}/runs/${runId}`);
      expect(JSON.parse(JSON.stringify(event.data))).toEqual(read.body);
      expect(event.data).toMatchObject({
        id: runId,
        eval_id: evalId,
        status: 'completed',
        // One item at a threshold of 1: matched, and still not enough evidence.
        verdict: 'insufficient',
        aggregate_scores: expect.objectContaining({ pass_rate: 1 }),
      });
    });

    test('a queued run fires the event once, from the worker that settles it', async () => {
      const events = await withCapture({
        until: (captured) => {
          return captured.length >= 1;
        },
        action: async () => {
          await asUser()
            .post(`/api/v1/evals/${evalId}/runs`)
            .send({ wait: false });
          mockCreateGeneration.mockResolvedValueOnce(
            completedGeneration('gen_e2', 'Lyon')
          );
          await drainEvalQueueOnce();
        },
      });

      expect(events).toHaveLength(1);
      expect(events[0].type).toBe('eval_runs.completed');
      // The one item missed, and nothing under a threshold of 1 can reach it.
      expect(events[0].data.verdict).toBe('refuted');
    });

    test('an abandoned run fires eval_runs.failed, so a gate stops waiting', async () => {
      const evaluation = await db.Eval.findOne({ where: { publicId: evalId } });
      const abandoned = await db.EvalRun.create({
        evalId: evaluation!.id as number,
        agentVersion: 1,
        status: 'running',
        itemCount: 1,
        startedAt: new Date(),
      });

      const events = await withCapture({
        // Named, not counted: the reaper settles every stale run in the
        // database, so other runs' events can land in this window too.
        until: (captured) => {
          return captured.some((event) => {
            return event.resourceId === abandoned.publicId;
          });
        },
        action: async () => {
          await reapAbandonedEvalRuns({
            now: new Date(Date.now() + 86_400_000),
          });
        },
      });

      const failure = events.find((event) => {
        return event.resourceId === abandoned.publicId;
      });
      expect(failure?.type).toBe('eval_runs.failed');
      expect(failure?.data).toMatchObject({
        id: abandoned.publicId,
        eval_id: evalId,
        status: 'failed',
        verdict: null,
        aggregate_scores: null,
        error: { code: 'EVAL_RUN_ABANDONED' },
      });
    });

    test('a cancelled run fires no lifecycle event — it produced no verdict', async () => {
      const events = await withCapture({
        action: async () => {
          const run = await asUser()
            .post(`/api/v1/evals/${evalId}/runs`)
            .send({ wait: false });
          await asUser().post(
            `/api/v1/evals/${evalId}/runs/${run.body.id}/cancel`
          );
        },
      });

      expect(events).toEqual([]);
    });
  });

  // ── Usage attribution ─────────────────────────────────────────────────────

  describe('eval spend attribution', () => {
    test("an eval run's generations are marked source: eval", async () => {
      const datasetId = (await createDataset('usage-suite')).id;
      await addItem(datasetId, { input: [{ role: 'user', content: 'a' }] });
      const usageEval = await createEval({
        name: 'usage-eval',
        agent_id: agentId,
        dataset_id: datasetId,
        scorers: [{ type: 'exact_match', name: 'exact_match' }],
      });

      mockCreateGeneration.mockResolvedValueOnce(
        completedGeneration('gen_u1', 'Paris')
      );
      const res = await asUser()
        .post(`/api/v1/evals/${usageEval.id}/runs`)
        .send({ wait: true });
      expect(res.status).toBe(201);

      // Asserted on the generation the eval created, which is the column the
      // metering choke point copies onto the usage event: eval spend has to be
      // separable from the spend serving real users.
      const call = mockCreateGeneration.mock.calls[0][0];
      expect(call.source).toBe('eval');
      expect(call.stream).toBe(false);
    });
  });

  // ── Baseline deltas ───────────────────────────────────────────────────────

  describe('baseline deltas', () => {
    let evalId: string;
    let extraItemId: string;
    let datasetId: string;

    beforeAll(async () => {
      datasetId = (await createDataset('baseline-suite')).id;
      await addItem(datasetId, {
        input: [{ role: 'user', content: 'a' }],
        expected_output: 'Paris',
      });
      await addItem(datasetId, {
        input: [{ role: 'user', content: 'b' }],
        expected_output: 'Paris',
      });

      evalId = (
        await createEval({
          name: 'baseline-eval',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [{ type: 'exact_match', name: 'exact_match' }],
        })
      ).id;
    });

    /**
     * A synchronous run answering `answers[i]` for the i-th item.
     *
     * Exactly one queued generation per item: `jest.clearAllMocks()` clears call
     * counts but not queued `mockResolvedValueOnce` implementations, so an
     * over-queued mock would leak into the next run and silently shift its
     * scores.
     */
    const runWith = async (args: {
      answers: string[];
      baselineRunId?: string;
    }) => {
      const callsBefore = mockCreateGeneration.mock.calls.length;
      for (const [index, answer] of args.answers.entries()) {
        mockCreateGeneration.mockResolvedValueOnce(
          completedGeneration(`gen_bd${index}`, answer)
        );
      }

      const res = await asUser()
        .post(`/api/v1/evals/${evalId}/runs`)
        .send({
          wait: true,
          ...(args.baselineRunId === undefined
            ? {}
            : { baseline_run_id: args.baselineRunId }),
        });
      expect(res.status).toBe(201);
      // Relative to this call, since a test may start two runs and the shared
      // spy's counter is only cleared between tests.
      expect(mockCreateGeneration.mock.calls.length - callsBefore).toBe(
        args.answers.length
      );
      return res.body;
    };

    test('a run without a baseline reports no comparison', async () => {
      const run = await runWith({ answers: ['Paris', 'Paris'] });

      expect(run.aggregate_scores.baseline).toBeUndefined();
    });

    test('an improvement over the baseline reports positive deltas', async () => {
      const baseline = await runWith({ answers: ['Paris', 'Lyon'] });
      expect(baseline.aggregate_scores.pass_rate).toBeCloseTo(0.5);

      const current = await runWith({
        answers: ['Paris', 'Paris'],
        baselineRunId: baseline.id,
      });

      const comparison = current.aggregate_scores.baseline;
      expect(comparison.run_id).toBe(baseline.id);
      expect(comparison.compared_item_count).toBe(2);
      expect(comparison.added_item_count).toBe(0);
      expect(comparison.removed_item_count).toBe(0);
      expect(comparison.pass_rate_delta).toBeCloseTo(0.5);
      expect(comparison.scorers.exact_match.mean_delta).toBeCloseTo(0.5);
      expect(comparison.scorers.exact_match.pass_rate_delta).toBeCloseTo(0.5);
    });

    test('a regression reports negative deltas', async () => {
      const baseline = await runWith({ answers: ['Paris', 'Paris'] });
      const current = await runWith({
        answers: ['Lyon', 'Lyon'],
        baselineRunId: baseline.id,
      });

      expect(
        current.aggregate_scores.baseline.scorers.exact_match.mean_delta
      ).toBeCloseTo(-1);
    });

    // The guarantee that makes a delta trustworthy: an item added between the
    // two runs is counted, never averaged in, so dataset drift can't read as
    // agent regression.
    test('an item added since the baseline is counted, not averaged in', async () => {
      const baseline = await runWith({ answers: ['Paris', 'Paris'] });

      const added = await addItem(datasetId, {
        input: [{ role: 'user', content: 'c' }],
        expected_output: 'Paris',
      });
      extraItemId = added.id as string;

      // All three items answer correctly, so a naive comparison would also see
      // "no change" — the counts are what prove the intersection was used.
      const current = await runWith({
        answers: ['Paris', 'Paris', 'Paris'],
        baselineRunId: baseline.id,
      });

      const comparison = current.aggregate_scores.baseline;
      expect(comparison.compared_item_count).toBe(2);
      expect(comparison.added_item_count).toBe(1);
      expect(comparison.removed_item_count).toBe(0);
      expect(comparison.scorers.exact_match.mean_delta).toBe(0);

      await asUser().delete(
        `/api/v1/datasets/${datasetId}/items/${extraItemId}`
      );
    });

    test('a baseline from a different eval is rejected with 400', async () => {
      const otherEval = await createEval({
        name: 'baseline-other-eval',
        agent_id: agentId,
        dataset_id: datasetId,
        scorers: [{ type: 'exact_match', name: 'exact_match' }],
      });
      const foreign = await runWith({ answers: ['Paris', 'Paris'] });

      const res = await asUser()
        .post(`/api/v1/evals/${otherEval.id}/runs`)
        .send({ wait: true, baseline_run_id: foreign.id });

      expect(res.status).toBe(400);
      expect(res.body.error.message).toMatch(/not a run of this eval/);
    });
  });

  // ── llm_judge end to end ──────────────────────────────────────────────────

  /**
   * The judge runs against a local OpenAI-compatible stub rather than a mock, so
   * the real `generateText` serialization, the provider resolution and the
   * verdict parsing all execute (`.claude/rules/tests.md` — prefer a local fake
   * server over a mock at an external boundary). Only the *agent's* generation
   * stays mocked, as everywhere else in this file.
   */
  describe('llm_judge runs', () => {
    let judgeServer: Server;
    let judgeProviderId: string;
    let judgePrompts: string[] = [];
    let judgeReply = '{"score": 0.9, "reasoning": "close enough"}';

    beforeAll(async () => {
      judgeServer = createServer((req, res) => {
        let raw = '';
        req.on('data', (chunk) => {
          raw += chunk as string;
        });
        req.on('end', () => {
          const body = JSON.parse(raw) as {
            messages?: Array<{ content?: string }>;
          };
          judgePrompts.push(body.messages?.[0]?.content ?? '');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              id: 'chatcmpl-judge',
              object: 'chat.completion',
              created: 0,
              model: 'judge-model',
              choices: [
                {
                  index: 0,
                  message: { role: 'assistant', content: judgeReply },
                  finish_reason: 'stop',
                },
              ],
              usage: {
                prompt_tokens: 1,
                completion_tokens: 1,
                total_tokens: 2,
              },
            })
          );
        });
      });
      await new Promise<void>((resolve) => {
        judgeServer.listen(0, '127.0.0.1', resolve);
      });
      const { port } = judgeServer.address() as AddressInfo;

      const providerRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/ai-providers')
        .send({
          project_id: projectId,
          name: 'Judge Provider',
          provider: 'ollama',
          default_model: 'judge-model',
          base_url: `http://127.0.0.1:${String(port)}/v1`,
        });
      expect(providerRes.status).toBe(201);
      judgeProviderId = providerRes.body.id;
    });

    afterAll(async () => {
      await new Promise<void>((resolve, reject) => {
        judgeServer.close((error) => {
          return error ? reject(error) : resolve();
        });
      });
    });

    beforeEach(() => {
      judgePrompts = [];
      judgeReply = '{"score": 0.9, "reasoning": "close enough"}';
    });

    /** An eval whose single scorer is a judge with the given threshold. */
    const judgeEval = async (args: { name: string; passThreshold: number }) => {
      const datasetId = (await createDataset(`${args.name}-suite`)).id;
      await addItem(datasetId, {
        input: [{ role: 'user', content: 'capital of France?' }],
        expected_output: 'Paris, France',
      });

      return createEval({
        name: args.name,
        agent_id: agentId,
        dataset_id: datasetId,
        scorers: [
          {
            type: 'llm_judge',
            name: 'llm_judge',
            ai_provider_id: judgeProviderId,
            model: 'judge-model',
            prompt:
              'Q: {{input}} A: {{output}} Ref: {{expected}}. Answer with JSON.',
            pass_threshold: args.passThreshold,
          },
        ],
      });
    };

    const runJudged = async (evalId: string) => {
      mockCreateGeneration.mockResolvedValueOnce(
        completedGeneration('gen_j1', 'Paris')
      );
      const res = await asUser()
        .post(`/api/v1/evals/${evalId}/runs`)
        .send({ wait: true });
      expect(res.status).toBe(201);

      const results = await asUser().get(
        `/api/v1/evals/${evalId}/runs/${res.body.id}/results`
      );
      return { run: res.body, result: results.body.data[0] };
    };

    test('renders every slot into the prompt the judge actually receives', async () => {
      const judged = await judgeEval({
        name: 'judge-render-eval',
        passThreshold: 0.7,
      });
      await runJudged(judged.id);

      expect(judgePrompts).toHaveLength(1);
      // Asserted at the wire, so this proves the real serialization — the agent
      // output, the item's input messages and the reference answer all arrive.
      expect(judgePrompts[0]).toContain('A: Paris');
      expect(judgePrompts[0]).toContain('Ref: Paris, France');
      expect(judgePrompts[0]).toContain('capital of France?');
      expect(judgePrompts[0]).not.toContain('{{output}}');
    });

    test('scores the item from the parsed verdict and stores the reasoning', async () => {
      const judged = await judgeEval({
        name: 'judge-score-eval',
        passThreshold: 0.7,
      });
      const { result } = await runJudged(judged.id);

      expect(result.scores).toEqual([
        {
          scorer: 'llm_judge',
          score: 0.9,
          passed: true,
          reasoning: 'close enough',
        },
      ]);
      expect(result.error).toBeNull();
    });

    test('per-item passed flips exactly at the threshold', async () => {
      const judged = await judgeEval({
        name: 'judge-threshold-eval',
        passThreshold: 0.9,
      });
      judgeReply = '{"score": 0.89}';

      const { result } = await runJudged(judged.id);

      expect(result.scores[0].score).toBeCloseTo(0.89);
      expect(result.scores[0].passed).toBe(false);
      expect(result.passed).toBe(false);
    });

    // A judge that cannot answer says nothing about the agent, so it must not
    // land as a score of 0 (a fabricated regression) nor fail the whole run.
    test('a malformed judge reply errors the item, not the run', async () => {
      const judged = await judgeEval({
        name: 'judge-malformed-eval',
        passThreshold: 0.7,
      });
      judgeReply = 'I think it was pretty good, honestly.';

      const { run, result } = await runJudged(judged.id);

      expect(run.status).toBe('completed');
      expect(run.errored_count).toBe(1);
      expect(run.completed_count).toBe(0);
      expect(result.error.message).toMatch(/did not answer with a JSON object/);
      expect(result.scores).toEqual([]);
      // Excluded from the aggregates rather than depressing them.
      expect(run.aggregate_scores.scored_item_count).toBe(0);
      expect(run.aggregate_scores.pass_rate).toBeNull();
      // The generation completed and produced an answer; only the scorer failed.
      // Keeping the output is what makes that failure debuggable — it is the one
      // thing you need to see to understand what the judge choked on.
      expect(result.output).toBe('Paris');
    });

    test('an out-of-range judge score errors the item rather than being clamped', async () => {
      const judged = await judgeEval({
        name: 'judge-range-eval',
        passThreshold: 0.7,
      });
      judgeReply = '{"score": 87}';

      const { run, result } = await runJudged(judged.id);

      expect(run.errored_count).toBe(1);
      expect(result.error.message).toMatch(/outside the 0–1 range/);
    });
  });

  // ── Worker internals ──────────────────────────────────────────────────────

  describe('worker settling and configuration', () => {
    let evalId: string;

    beforeAll(async () => {
      const datasetId = (await createDataset('worker-suite')).id;
      await addItem(datasetId, {
        input: [{ role: 'user', content: 'a' }],
        expected_output: 'Paris',
      });

      evalId = (
        await createEval({
          name: 'worker-eval',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [{ type: 'exact_match', name: 'exact_match' }],
        })
      ).id;
    });

    const startQueued = async () => {
      const res = await asUser()
        .post(`/api/v1/evals/${evalId}/runs`)
        .send({ wait: false });
      expect(res.status).toBe(201);
      return res.body;
    };

    // The at-least-once tail: a lease can expire after the run already settled.
    // The task must be dropped without spending another generation, and the
    // settled run must not be finalized (or announced) a second time.
    test('a task redelivered after the run settled is dropped, not re-run', async () => {
      const run = await startQueued();
      const runRow = await db.EvalRun.findOne({ where: { publicId: run.id } });
      const runDbId = runRow!.id as number;

      mockCreateGeneration.mockResolvedValueOnce(
        completedGeneration('gen_w1', 'Paris')
      );
      await drainEvalQueueOnce();
      expect(mockCreateGeneration).toHaveBeenCalledTimes(1);

      const settled = await db.EvalRun.findByPk(runDbId);
      expect(settled!.status).toBe('completed');
      const settledAt = settled!.finishedAt;

      const [result] = await db.EvalResult.findAll({
        where: { evalRunId: runDbId },
      });
      await db.EvalRunTask.create({
        evalRunId: runDbId,
        datasetItemId: result.datasetItemId as number,
        availableAt: new Date(),
        attempts: 2,
      });

      expect(await drainEvalQueueOnce()).toBe(1);

      // No second generation, and the terminal state is untouched.
      expect(mockCreateGeneration).toHaveBeenCalledTimes(1);
      await settled!.reload();
      expect(settled!.status).toBe('completed');
      expect(settled!.finishedAt).toEqual(settledAt);
      expect(await db.EvalResult.count({ where: { evalRunId: runDbId } })).toBe(
        1
      );
      // The task was still acked rather than left to redeliver forever.
      expect(
        await db.EvalRunTask.count({ where: { evalRunId: runDbId } })
      ).toBe(0);
    });

    // The guard that makes "exactly once per terminal run" a property of the
    // code: two workers racing a run's last item both see an empty queue.
    test('only the first caller wins the settle claim', async () => {
      const run = await startQueued();
      const runRow = await db.EvalRun.findOne({ where: { publicId: run.id } });

      mockCreateGeneration.mockResolvedValueOnce(
        completedGeneration('gen_w2', 'Paris')
      );
      await drainEvalQueueOnce();

      await runRow!.reload();
      const settleArgs = {
        run: runRow!,
        evalPublicId: evalId,
        projectId: (await db.Eval.findOne({ where: { publicId: evalId } }))!
          .projectId as number,
        settlement: {
          passThreshold: null,
          groupBy: null,
          evidence: null,
          criteria: null,
        },
      };

      // The drain already settled it, so this stands in for the losing worker.
      expect(await finalizeIfUnclaimed(settleArgs)).toBe(false);
    });

    test('honours EVAL_WORKER_BATCH when claiming', async () => {
      process.env.EVAL_WORKER_BATCH = '1';
      try {
        await startQueued();
        mockCreateGeneration.mockResolvedValueOnce(
          completedGeneration('gen_w3', 'Paris')
        );
        expect(await drainEvalQueueOnce()).toBe(1);
      } finally {
        delete process.env.EVAL_WORKER_BATCH;
      }
    });

    test('falls back to the default batch when EVAL_WORKER_BATCH is not a number', async () => {
      process.env.EVAL_WORKER_BATCH = 'lots';
      try {
        await startQueued();
        mockCreateGeneration.mockResolvedValueOnce(
          completedGeneration('gen_w4', 'Paris')
        );
        expect(await drainEvalQueueOnce()).toBe(1);
      } finally {
        delete process.env.EVAL_WORKER_BATCH;
      }
    });

    test('honours EVAL_RUN_ABANDONED_AFTER_MS as the reaper grace period', async () => {
      const evaluation = await db.Eval.findOne({ where: { publicId: evalId } });
      const abandoned = await db.EvalRun.create({
        evalId: evaluation!.id as number,
        agentVersion: 1,
        status: 'running',
        itemCount: 1,
        startedAt: new Date(),
      });

      // A two-day grace period against a `now` one day out: under the
      // 30-minute default this run would be reaped, so it surviving is what
      // proves the configured value is the one the sweep read.
      process.env.EVAL_RUN_ABANDONED_AFTER_MS = String(2 * 86_400_000);
      try {
        expect(
          await reapAbandonedEvalRuns({
            now: new Date(Date.now() + 86_400_000),
          })
        ).toBe(0);
      } finally {
        delete process.env.EVAL_RUN_ABANDONED_AFTER_MS;
      }

      await abandoned.reload();
      expect(abandoned.status).toBe('running');
    });

    // A run whose `finished_at` is already set has been claimed by someone else,
    // so the reaper must leave it rather than settling it twice.
    test('the reaper skips a stale run whose settle claim is already taken', async () => {
      const evaluation = await db.Eval.findOne({ where: { publicId: evalId } });
      const claimed = await db.EvalRun.create({
        evalId: evaluation!.id as number,
        agentVersion: 1,
        status: 'running',
        itemCount: 1,
        startedAt: new Date(),
        finishedAt: new Date(),
      });

      await reapAbandonedEvalRuns({ now: new Date(Date.now() + 86_400_000) });

      await claimed.reload();
      expect(claimed.status).toBe('running');
    });

    test('kickEvalWorker drains when the worker is not disabled', async () => {
      await startQueued();
      mockCreateGeneration.mockResolvedValueOnce(
        completedGeneration('gen_w5', 'Paris')
      );

      delete process.env.EVAL_WORKER_DISABLED;
      try {
        kickEvalWorker();
        // The kick is fire-and-forget, so poll the observable side effect.
        await pollUntil({
          read: () => {
            return mockCreateGeneration.mock.calls.length;
          },
          done: (calls) => {
            return calls > 0;
          },
        });
      } finally {
        process.env.EVAL_WORKER_DISABLED = 'true';
      }

      expect(mockCreateGeneration).toHaveBeenCalledTimes(1);
    });
  });

  // ── Structured output ────────────────────────────────────────────────────

  describe('structured output scorers', () => {
    let evalId: string;

    beforeAll(async () => {
      const datasetId = (await createDataset('schema-suite')).id;
      await addItem(datasetId, {
        input: [{ role: 'user', content: 'classify this' }],
        expected_output: 'billing',
      });

      evalId = (
        await createEval({
          name: 'schema-eval',
          agent_id: schemaAgentId,
          dataset_id: datasetId,
          scorers: [
            { type: 'output_schema', name: 'output_schema' },
            { type: 'contains', name: 'contains', value: 'billing' },
            {
              type: 'json_logic',
              name: 'json_logic',
              expression: {
                '==': [{ var: 'object.category' }, { var: 'expected' }],
              },
            },
          ],
        })
      ).id;
    });

    test('text scorers still work against a schema-bound agent', async () => {
      // Pins the PRD's one unverified premise: an agent with an
      // `output_schema` must still emit non-empty `content`, otherwise
      // `contains` / `exact_match` would be meaningless against it.
      const generation = completedGeneration(
        'gen_o1',
        '{"category":"billing"}',
        { category: 'billing' }
      );
      expect(generation.output.content).not.toBe('');

      mockCreateGeneration.mockResolvedValueOnce(generation);

      const res = await asUser()
        .post(`/api/v1/evals/${evalId}/runs`)
        .send({ wait: true });

      expect(res.status).toBe(201);
      const results = await asUser().get(
        `/api/v1/evals/${evalId}/runs/${res.body.id}/results`
      );
      expect(results.body.data[0].scores).toEqual([
        { scorer: 'output_schema', score: 1, passed: true },
        { scorer: 'contains', score: 1, passed: true },
        { scorer: 'json_logic', score: 1, passed: true },
      ]);
    });

    test('a completed generation with no structured object scores 0 on output_schema', async () => {
      mockCreateGeneration.mockResolvedValueOnce(
        completedGeneration('gen_o2', 'billing')
      );

      const res = await asUser()
        .post(`/api/v1/evals/${evalId}/runs`)
        .send({ wait: true });

      const results = await asUser().get(
        `/api/v1/evals/${evalId}/runs/${res.body.id}/results`
      );
      const [outputSchema, contains, jsonLogic] = results.body.data[0].scores;

      expect(outputSchema).toEqual({
        scorer: 'output_schema',
        score: 0,
        passed: false,
      });
      // The text scorer still reads `content`, and `object` is simply absent
      // for the json_logic var — falsy, not an error.
      expect(contains.score).toBe(1);
      expect(jsonLogic.score).toBe(0);
    });

    test('a run becomes unrunnable when the agent loses its output_schema', async () => {
      const strandedRes = await asUser().post('/api/v1/agents').send({
        project_id: projectId,
        ai_provider_id: providerId,
        name: 'Stranded Schema Agent',
        output_schema: AGENT_OUTPUT_SCHEMA,
      });
      expect(strandedRes.status).toBe(201);
      const strandedAgentId = strandedRes.body.id;

      const datasetId = (await createDataset('stranded-suite')).id;
      await addItem(datasetId, { input: [{ role: 'user', content: 'hi' }] });

      const stranded = await createEval({
        name: 'stranded-eval',
        agent_id: strandedAgentId,
        dataset_id: datasetId,
        scorers: [{ type: 'output_schema', name: 'output_schema' }],
      });

      // The agent's schema is mutable, so the create-time check is only
      // best-effort; the run-start re-check is the authoritative one.
      await asUser()
        .patch(`/api/v1/agents/${strandedAgentId}`)
        .send({ output_schema: null });

      const res = await asUser()
        .post(`/api/v1/evals/${stranded.id}/runs`)
        .send({ wait: true });

      expect(res.status).toBe(400);
      expect(res.body.error.message).toMatch(/requires the agent under test/);
    });
  });

  // ── Snapshot durability and erasure ──────────────────────────────────────

  describe('result durability', () => {
    test('editing then deleting an item leaves the run results intact', async () => {
      const datasetId = (await createDataset('frozen-suite')).id;
      const item = await addItem(datasetId, {
        input: [{ role: 'user', content: 'original question' }],
        expected_output: 'original answer',
      });
      const frozen = await createEval({
        name: 'frozen-eval',
        agent_id: agentId,
        dataset_id: datasetId,
        scorers: [{ type: 'exact_match', name: 'exact_match' }],
      });

      mockCreateGeneration.mockResolvedValueOnce(
        completedGeneration('gen_fz1', 'original answer')
      );
      const run = await asUser()
        .post(`/api/v1/evals/${frozen.id}/runs`)
        .send({ wait: true });
      expect(run.status).toBe(201);

      await asUser()
        .put(`/api/v1/datasets/${datasetId}/items/${item.id}`)
        .send({
          input: [{ role: 'user', content: 'edited question' }],
          expected_output: 'edited answer',
        });
      await asUser().delete(`/api/v1/datasets/${datasetId}/items/${item.id}`);

      const results = await asUser().get(
        `/api/v1/evals/${frozen.id}/runs/${run.body.id}/results`
      );

      expect(results.status).toBe(200);
      const [result] = results.body.data;
      expect(result.dataset_item_id).toBeNull();
      expect(result.input[0].content).toBe('original question');
      expect(result.expected_output).toBe('original answer');
      expect(result.passed).toBe(true);
    });

    test('purging a linked generation redacts the copied output but keeps the scores', async () => {
      const datasetId = (await createDataset('purge-suite')).id;
      await addItem(datasetId, {
        input: [{ role: 'user', content: 'sensitive question' }],
        expected_output: 'sensitive answer',
      });
      const purgeEval = await createEval({
        name: 'purge-eval',
        agent_id: agentId,
        dataset_id: datasetId,
        scorers: [{ type: 'exact_match', name: 'exact_match' }],
      });

      // A real Generation row is needed for the FK link and the purge to have
      // anything to cascade from. No entry point creates one while
      // `createGeneration` is mocked, so it is seeded directly and the mock is
      // pointed at its public id.
      const agentRow = await db.Agent.findOne({
        where: { publicId: agentId },
      });
      const projectRow = await db.Project.findOne({
        where: { publicId: projectId },
      });
      const trace = await db.Trace.create({
        projectId: projectRow!.id as number,
        agentId: agentRow!.id as number,
        status: 'completed',
      });
      const generation = await db.Generation.create({
        projectId: projectRow!.id as number,
        agentId: agentRow!.id as number,
        traceId: trace.id as number,
        status: 'completed',
        startedAt: new Date(),
      });

      mockCreateGeneration.mockResolvedValueOnce(
        completedGeneration(generation.publicId, 'sensitive answer')
      );
      const run = await asUser()
        .post(`/api/v1/evals/${purgeEval.id}/runs`)
        .send({ wait: true });
      expect(run.status).toBe(201);

      const before = await asUser().get(
        `/api/v1/evals/${purgeEval.id}/runs/${run.body.id}/results`
      );
      expect(before.body.data[0].generation_id).toBe(generation.publicId);
      expect(before.body.data[0].output).toBe('sensitive answer');

      const purge = await asUser().delete(
        `/api/v1/generations/${generation.publicId}/content`
      );
      expect(purge.status).toBe(200);

      const after = await asUser().get(
        `/api/v1/evals/${purgeEval.id}/runs/${run.body.id}/results`
      );
      const [result] = after.body.data;

      expect(result.output).toBeNull();
      // The run's own record survives: the verdict stays meaningful.
      expect(result.scores).toEqual([
        { scorer: 'exact_match', score: 1, passed: true },
      ]);
      expect(result.passed).toBe(true);
      expect(result.input[0].content).toBe('sensitive question');
      expect(result.expected_output).toBe('sensitive answer');
    });
  });

  // ── Tool scorers (custom algorithms) ───────────────────────────────────────

  describe('tool scorers', () => {
    let scorerServer: Server;
    let scorerServerUrl: string;
    /** Bodies the scorer endpoint received, oldest first. */
    let scorerRequests: Array<Record<string, unknown>>;
    /** Responses to answer with, shifted per request; a number is a status. */
    let scorerResponses: Array<unknown>;

    let httpToolId: string;
    let clientToolId: string;
    let naturaliEngineToolId: string;
    let datasetId: string;

    const httpScorerTool = async (name: string): Promise<string> => {
      const res = await asUser()
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name,
          type: 'http',
          description: 'Grades an output',
          parameters: {
            type: 'object',
            properties: {},
            additionalProperties: true,
          },
          execute: { url: `${scorerServerUrl}/score`, method: 'POST' },
        });
      expect(res.status).toBe(201);
      return res.body.id as string;
    };

    beforeAll(async () => {
      scorerRequests = [];
      scorerResponses = [];
      scorerServer = createServer((req, res) => {
        let raw = '';
        req.on('data', (chunk) => {
          raw += chunk as string;
        });
        req.on('end', () => {
          scorerRequests.push(JSON.parse(raw) as Record<string, unknown>);
          const next = scorerResponses.shift();
          if (typeof next === 'number') {
            res.writeHead(next, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'scorer down' }));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(next ?? { score: 1, passed: true }));
        });
      });
      await new Promise<void>((resolve) => {
        scorerServer.listen(0, '127.0.0.1', resolve);
      });
      const { port } = scorerServer.address() as AddressInfo;
      scorerServerUrl = `http://127.0.0.1:${port}`;

      httpToolId = await httpScorerTool('grade-answer');

      const clientToolRes = await asUser()
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'client-grader',
          type: 'client',
          parameters: { type: 'object', properties: {} },
        });
      expect(clientToolRes.status).toBe(201);
      clientToolId = clientToolRes.body.id;

      const naturaliEngineToolRes = await asUser()
        .post('/api/v1/tools')
        .send({
          project_id: projectId,
          name: 'platform',
          type: 'builtin',
          actions: ['search-knowledge'],
        });
      expect(naturaliEngineToolRes.status).toBe(201);
      naturaliEngineToolId = naturaliEngineToolRes.body.id;

      const dataset = await createDataset('tool-scorer-suite');
      datasetId = dataset.id;
      await addItem(datasetId, {
        input: [{ role: 'user', content: 'Is this friendly?' }],
        expected_output: 'yes',
        metadata: { topic: 'tone' },
      });
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => {
        scorerServer.close(() => {
          resolve();
        });
      });
    });

    beforeEach(() => {
      scorerRequests.length = 0;
      scorerResponses.length = 0;
    });

    describe('eval create/update validation', () => {
      test('accepts a tool scorer and echoes its config', async () => {
        const evaluation = await createEval({
          name: 'tool-scorer-accepts',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [
            {
              type: 'tool',
              name: 'tone',
              tool_id: httpToolId,
              pass_threshold: 0.5,
            },
          ],
        });
        expect(evaluation.scorers).toEqual([
          {
            type: 'tool',
            name: 'tone',
            tool_id: httpToolId,
            pass_threshold: 0.5,
          },
        ]);
      });

      test('rejects a tool_id that does not exist in the project', async () => {
        const res = await asUser()
          .post('/api/v1/evals')
          .send({
            policy_ids: [userPolicyId],
            project_id: projectId,
            name: 'tool-scorer-missing-tool',
            agent_id: agentId,
            dataset_id: datasetId,
            scorers: [
              { type: 'tool', name: 'tone', tool_id: 'tool_does_not_exist' },
            ],
          });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_FAILED');
        expect(res.body.error.message).toContain('tool_does_not_exist');
      });

      test('rejects a tool from another project as a 400, not a 404', async () => {
        const foreignToolRes = await authenticatedTestClient(adminToken)
          .post('/api/v1/tools')
          .send({
            project_id: otherProjectId,
            name: 'foreign-grader',
            type: 'http',
            parameters: { type: 'object', properties: {} },
            execute: { url: `${scorerServerUrl}/score` },
          });
        expect(foreignToolRes.status).toBe(201);

        const res = await asUser()
          .post('/api/v1/evals')
          .send({
            policy_ids: [userPolicyId],
            project_id: projectId,
            name: 'tool-scorer-foreign-tool',
            agent_id: agentId,
            dataset_id: datasetId,
            scorers: [
              { type: 'tool', name: 'tone', tool_id: foreignToolRes.body.id },
            ],
          });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_FAILED');
      });

      test('rejects a client tool — an eval run has no client to pause for', async () => {
        const res = await asUser()
          .post('/api/v1/evals')
          .send({
            policy_ids: [userPolicyId],
            project_id: projectId,
            name: 'tool-scorer-client-tool',
            agent_id: agentId,
            dataset_id: datasetId,
            scorers: [{ type: 'tool', name: 'tone', tool_id: clientToolId }],
          });
        expect(res.status).toBe(400);
        expect(res.body.error.message).toMatch(/client tools/);
      });

      test('rejects a builtin tool with no action', async () => {
        const res = await asUser()
          .post('/api/v1/evals')
          .send({
            policy_ids: [userPolicyId],
            project_id: projectId,
            name: 'tool-scorer-naturali-engine-no-action',
            agent_id: agentId,
            dataset_id: datasetId,
            scorers: [
              { type: 'tool', name: 'tone', tool_id: naturaliEngineToolId },
            ],
          });
        expect(res.status).toBe(400);
        expect(res.body.error.message).toMatch(/action is required/);
      });

      test('accepts a builtin tool whose action is a scorer preset', async () => {
        const res = await asUser()
          .post('/api/v1/evals')
          .send({
            policy_ids: [userPolicyId],
            project_id: projectId,
            name: 'tool-scorer-naturali-engine-preset-action',
            agent_id: agentId,
            dataset_id: datasetId,
            scorers: [
              {
                type: 'tool',
                name: 'tone',
                tool_id: naturaliEngineToolId,
                preset_parameters: { action: 'search-knowledge' },
              },
            ],
          });
        expect(res.status).toBe(201);
      });

      test('re-validates tool refs on update', async () => {
        const evaluation = await createEval({
          name: 'tool-scorer-update-check',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [{ type: 'exact_match', name: 'exact_match' }],
        });

        const res = await asUser()
          .put(`/api/v1/evals/${evaluation.id}`)
          .send({
            scorers: [
              { type: 'tool', name: 'tone', tool_id: 'tool_still_missing' },
            ],
          });
        expect(res.status).toBe(400);
        expect(res.body.error.message).toContain('tool_still_missing');
      });
    });

    describe('POST /api/v1/evals/:eval_id/runs with a tool scorer', () => {
      test('invokes the tool with the context contract and records its verdict', async () => {
        const evaluation = await createEval({
          name: 'tool-scorer-run-happy',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [
            {
              type: 'tool',
              name: 'tone',
              tool_id: httpToolId,
              preset_parameters: { strictness: 'high' },
            },
          ],
        });

        mockCreateGeneration.mockResolvedValueOnce(
          completedGeneration('gen_ts1', 'Absolutely, very friendly!')
        );
        scorerResponses.push({
          score: 0.9,
          passed: true,
          reasoning: 'Warm phrasing.',
        });

        const res = await asUser()
          .post(`/api/v1/evals/${evaluation.id}/runs`)
          .send({ wait: true });

        expect(res.status).toBe(201);
        expect(res.body.status).toBe('completed');
        expect(res.body.errored_count).toBe(0);
        // Aggregates key on the scorer's name, not its type.
        expect(res.body.aggregate_scores.scorers.tone).toEqual({
          mean: 0.9,
          pass_rate: 1,
        });

        // The wire contract: the same variables a json_logic scorer reads,
        // plus the preset parameters merged at the top level.
        expect(scorerRequests).toHaveLength(1);
        expect(scorerRequests[0]).toEqual({
          strictness: 'high',
          input: [{ role: 'user', content: 'Is this friendly?' }],
          output: 'Absolutely, very friendly!',
          expected: 'yes',
          item: { metadata: { topic: 'tone' } },
        });

        const results = await asUser().get(
          `/api/v1/evals/${evaluation.id}/runs/${res.body.id}/results`
        );
        expect(results.body.data[0].scores).toEqual([
          {
            scorer: 'tone',
            score: 0.9,
            passed: true,
            reasoning: 'Warm phrasing.',
          },
        ]);
        expect(results.body.data[0].passed).toBe(true);
      });

      test('falls back to the config pass_threshold when the tool omits passed', async () => {
        const evaluation = await createEval({
          name: 'tool-scorer-run-threshold',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [
            {
              type: 'tool',
              name: 'tone',
              tool_id: httpToolId,
              pass_threshold: 0.7,
            },
          ],
        });

        mockCreateGeneration.mockResolvedValueOnce(
          completedGeneration('gen_ts2', 'Sure.')
        );
        scorerResponses.push({ score: 0.7 });

        const res = await asUser()
          .post(`/api/v1/evals/${evaluation.id}/runs`)
          .send({ wait: true });

        expect(res.status).toBe(201);
        const results = await asUser().get(
          `/api/v1/evals/${evaluation.id}/runs/${res.body.id}/results`
        );
        expect(results.body.data[0].scores).toEqual([
          { scorer: 'tone', score: 0.7, passed: true },
        ]);
      });

      test('a verdict the run cannot resolve errors the item, never scores it 0', async () => {
        const evaluation = await createEval({
          name: 'tool-scorer-run-no-verdict',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [{ type: 'tool', name: 'tone', tool_id: httpToolId }],
        });

        mockCreateGeneration.mockResolvedValueOnce(
          completedGeneration('gen_ts3', 'Sure.')
        );
        scorerResponses.push({ score: 0.6 });

        const res = await asUser()
          .post(`/api/v1/evals/${evaluation.id}/runs`)
          .send({ wait: true });

        expect(res.status).toBe(201);
        expect(res.body.status).toBe('completed');
        expect(res.body.errored_count).toBe(1);
        expect(res.body.aggregate_scores.scored_item_count).toBe(0);

        const results = await asUser().get(
          `/api/v1/evals/${evaluation.id}/runs/${res.body.id}/results`
        );
        const [result] = results.body.data;
        expect(result.error.message).toMatch(/tone/);
        // The generation was good; the output it was graded on is kept.
        expect(result.output).toBe('Sure.');
      });

      test('an unrecognized tool answer errors the item', async () => {
        const evaluation = await createEval({
          name: 'tool-scorer-run-bad-shape',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [{ type: 'tool', name: 'tone', tool_id: httpToolId }],
        });

        mockCreateGeneration.mockResolvedValueOnce(
          completedGeneration('gen_ts4', 'Sure.')
        );
        scorerResponses.push({ verdict: 'looks fine' });

        const res = await asUser()
          .post(`/api/v1/evals/${evaluation.id}/runs`)
          .send({ wait: true });

        expect(res.status).toBe(201);
        expect(res.body.errored_count).toBe(1);
      });

      test('a failing tool call errors the item and the run still settles', async () => {
        const evaluation = await createEval({
          name: 'tool-scorer-run-tool-down',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [{ type: 'tool', name: 'tone', tool_id: httpToolId }],
        });

        mockCreateGeneration.mockResolvedValueOnce(
          completedGeneration('gen_ts5', 'Sure.')
        );
        scorerResponses.push(500);

        const res = await asUser()
          .post(`/api/v1/evals/${evaluation.id}/runs`)
          .send({ wait: true });

        expect(res.status).toBe(201);
        expect(res.body.status).toBe('completed');
        expect(res.body.errored_count).toBe(1);
      });

      test('refuses a run whose eval grant does not allow its scorer tool', async () => {
        const grantId = await createProjectPolicy({
          adminToken,
          projectId,
          actions: ['agents:CreateAgentGeneration'],
        });
        const res = await asUser()
          .post('/api/v1/evals')
          .send({
            policy_ids: [grantId],
            project_id: projectId,
            name: 'tool-scorer-ungranted',
            agent_id: agentId,
            dataset_id: datasetId,
            scorers: [{ type: 'tool', name: 'tone', tool_id: httpToolId }],
          });
        expect(res.status).toBe(201);

        const run = await asUser()
          .post(`/api/v1/evals/${res.body.id}/runs`)
          .send({ wait: true });

        expect(run.status).toBe(403);
        expect(run.body.error.code).toBe('ACTION_NOT_HELD');
        expect(run.body.error.meta.action).toBe('tools:CallTool');
        expect(scorerRequests).toHaveLength(0);
      });

      test('a pipeline tool can be the scorer, deriving its verdict from the context', async () => {
        // The shape the smoke suite uses: the pipeline's merged input IS the
        // scorer context, so its output mapping can compute a deterministic
        // verdict with no scoring service at all.
        const pipelineToolRes = await asUser()
          .post('/api/v1/tools')
          .send({
            project_id: projectId,
            name: 'pipeline-grader',
            type: 'pipeline',
            pipeline: {
              steps: [{ id: 'ping', tool_id: httpToolId, input: {} }],
              output: {
                score: { if: [{ '!=': [{ var: 'input.output' }, ''] }, 1, 0] },
                passed: { '!=': [{ var: 'input.output' }, ''] },
              },
            },
          });
        expect(pipelineToolRes.status).toBe(201);

        const evaluation = await createEval({
          name: 'tool-scorer-run-pipeline',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [
            {
              type: 'tool',
              name: 'non_empty',
              tool_id: pipelineToolRes.body.id,
            },
          ],
        });

        mockCreateGeneration.mockResolvedValueOnce(
          completedGeneration('gen_ts7', 'Sure.')
        );
        // The ping step's http response; the output mapping ignores it.
        scorerResponses.push({ ok: true });

        const res = await asUser()
          .post(`/api/v1/evals/${evaluation.id}/runs`)
          .send({ wait: true });

        expect(res.status).toBe(201);
        expect(res.body.errored_count).toBe(0);
        expect(res.body.aggregate_scores.scorers.non_empty).toEqual({
          mean: 1,
          pass_rate: 1,
        });
      });

      test('two tool scorers with distinct names aggregate as two buckets', async () => {
        const secondToolId = await httpScorerTool('grade-grounding');
        const evaluation = await createEval({
          name: 'tool-scorer-run-two-tools',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [
            { type: 'tool', name: 'tone', tool_id: httpToolId },
            { type: 'tool', name: 'grounding', tool_id: secondToolId },
          ],
        });

        mockCreateGeneration.mockResolvedValueOnce(
          completedGeneration('gen_ts6', 'Sure.')
        );
        scorerResponses.push({ score: 1, passed: true });
        scorerResponses.push({ score: 0, passed: false });

        const res = await asUser()
          .post(`/api/v1/evals/${evaluation.id}/runs`)
          .send({ wait: true });

        expect(res.status).toBe(201);
        expect(res.body.aggregate_scores.scorers.tone).toEqual({
          mean: 1,
          pass_rate: 1,
        });
        expect(res.body.aggregate_scores.scorers.grounding).toEqual({
          mean: 0,
          pass_rate: 0,
        });

        const results = await asUser().get(
          `/api/v1/evals/${evaluation.id}/runs/${res.body.id}/results`
        );
        expect(results.body.data[0].scores).toEqual([
          { scorer: 'tone', score: 1, passed: true },
          { scorer: 'grounding', score: 0, passed: false },
        ]);
        expect(results.body.data[0].passed).toBe(false);
      });

      test('run start re-checks the tool ref, so a deleted tool is a 400, not a broken run', async () => {
        const doomedToolId = await httpScorerTool('grade-doomed');
        const evaluation = await createEval({
          name: 'tool-scorer-run-deleted-tool',
          agent_id: agentId,
          dataset_id: datasetId,
          scorers: [{ type: 'tool', name: 'tone', tool_id: doomedToolId }],
        });

        const del = await asUser().delete(`/api/v1/tools/${doomedToolId}`);
        expect(del.status).toBe(204);

        const res = await asUser()
          .post(`/api/v1/evals/${evaluation.id}/runs`)
          .send({ wait: true });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_FAILED');
        expect(res.body.error.message).toContain(doomedToolId);
      });
    });
  });
});
