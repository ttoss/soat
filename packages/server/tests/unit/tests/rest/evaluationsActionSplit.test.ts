import {
  createProjectPolicy,
  createScopedPrincipal,
  setupProjectWithUsers,
} from '../../fixtures/bootstrap';
import { authenticatedTestClient } from '../../testClient';

/**
 * Each evaluations operation on a dataset item or an eval run, and each update,
 * is checked with an action of its own: a principal holding only that action
 * passes, one holding only the action of the parent's read or create is
 * refused.
 */
describe('evaluations operations check their own action', () => {
  let adminToken: string;
  let projectId: string;
  let datasetId: string;
  let itemId: string;
  let evalId: string;
  let runId: string;
  const tokens = new Map<string, string>();
  const EVAL_GRANT = ['agents:CreateAgentGeneration'];

  const asAdmin = () => {
    return authenticatedTestClient(adminToken);
  };

  const addItem = async (): Promise<string> => {
    const response = await asAdmin()
      .post(`/api/v1/datasets/${datasetId}/items`)
      .send({
        input: [{ role: 'user', content: 'Hi' }],
        expected_output: 'hi',
      });
    expect(response.status).toBe(201);
    return response.body.id;
  };

  const tokenFor = async (action: string): Promise<string> => {
    const cached = tokens.get(action);
    if (cached) return cached;
    const token = await createScopedPrincipal({
      adminToken,
      projectId,
      username: `split${action.split(':')[1].toLowerCase()}`,
      // The eval's grant and the generation `from-generation` names.
      actions: [action, ...EVAL_GRANT, 'generations:GetGeneration'],
    });
    tokens.set(action, token);
    return token;
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'evalsplit',
      policyActions: [],
    });
    adminToken = setup.adminToken;
    projectId = setup.projectId;

    const provider = await asAdmin().post('/api/v1/ai-providers').send({
      project_id: projectId,
      name: 'Split Provider',
      provider: 'ollama',
      default_model: 'llama3.2',
    });
    const agent = await asAdmin().post('/api/v1/agents').send({
      project_id: projectId,
      name: 'Split Agent',
      ai_provider_id: provider.body.id,
    });
    const dataset = await asAdmin()
      .post('/api/v1/datasets')
      .send({ project_id: projectId, name: 'Split Dataset' });
    datasetId = dataset.body.id;
    itemId = await addItem();
    const evaluation = await asAdmin()
      .post('/api/v1/evals')
      .send({
        policy_ids: [
          await createProjectPolicy({
            adminToken,
            projectId,
            actions: EVAL_GRANT,
          }),
        ],
        project_id: projectId,
        name: 'split-eval',
        agent_id: agent.body.id,
        dataset_id: datasetId,
        scorers: [{ type: 'contains', name: 'contains', value: 'hi' }],
      });
    evalId = evaluation.body.id;
    const run = await asAdmin().post(`/api/v1/evals/${evalId}/runs`).send({});
    expect(run.status).toBe(201);
    runId = run.body.id;
  });

  type Case = {
    route: string;
    action: string;
    old: string;
    status: number;
    send: (token: string) => Promise<{ status: number }>;
  };

  const CASES: Case[] = [
    {
      route: 'GET /evals/{eval_id}/runs',
      action: 'evaluations:ListEvalRuns',
      old: 'evaluations:ListEvals',
      status: 200,
      send: (token) => {
        return authenticatedTestClient(token).get(
          `/api/v1/evals/${evalId}/runs`
        );
      },
    },
    {
      route: 'GET /evals/{eval_id}/runs/{eval_run_id}',
      action: 'evaluations:GetEvalRun',
      old: 'evaluations:GetEval',
      status: 200,
      send: (token) => {
        return authenticatedTestClient(token).get(
          `/api/v1/evals/${evalId}/runs/${runId}`
        );
      },
    },
    {
      route: 'GET /evals/{eval_id}/runs/{eval_run_id}/calibration',
      action: 'evaluations:GetEvalRun',
      old: 'evaluations:GetEval',
      status: 200,
      send: (token) => {
        return authenticatedTestClient(token).get(
          `/api/v1/evals/${evalId}/runs/${runId}/calibration`
        );
      },
    },
    {
      route: 'GET /evals/{eval_id}/runs/{eval_run_id}/results',
      action: 'evaluations:ListEvalResults',
      old: 'evaluations:ListEvals',
      status: 200,
      send: (token) => {
        return authenticatedTestClient(token).get(
          `/api/v1/evals/${evalId}/runs/${runId}/results`
        );
      },
    },
    {
      route: 'PUT /evals/{eval_id}',
      action: 'evaluations:UpdateEval',
      old: 'evaluations:CreateEval',
      status: 200,
      send: (token) => {
        return authenticatedTestClient(token)
          .put(`/api/v1/evals/${evalId}`)
          .send({ name: 'split-eval-renamed' });
      },
    },
    {
      route: 'PUT /datasets/{dataset_id}',
      action: 'evaluations:UpdateDataset',
      old: 'evaluations:CreateDataset',
      status: 200,
      send: (token) => {
        return authenticatedTestClient(token)
          .put(`/api/v1/datasets/${datasetId}`)
          .send({ description: 'Updated.' });
      },
    },
    {
      route: 'GET /datasets/{dataset_id}/items',
      action: 'evaluations:ListDatasetItems',
      old: 'evaluations:ListDatasets',
      status: 200,
      send: (token) => {
        return authenticatedTestClient(token).get(
          `/api/v1/datasets/${datasetId}/items`
        );
      },
    },
    {
      route: 'POST /datasets/{dataset_id}/items',
      action: 'evaluations:CreateDatasetItem',
      old: 'evaluations:CreateDataset',
      status: 201,
      send: (token) => {
        return authenticatedTestClient(token)
          .post(`/api/v1/datasets/${datasetId}/items`)
          .send({ input: [{ role: 'user', content: 'Hey' }] });
      },
    },
    {
      route: 'POST /datasets/{dataset_id}/items/from-generation',
      action: 'evaluations:CreateDatasetItem',
      old: 'evaluations:CreateDataset',
      // Past the check, the generation it names does not exist.
      status: 404,
      send: (token) => {
        return authenticatedTestClient(token)
          .post(`/api/v1/datasets/${datasetId}/items/from-generation`)
          .send({ generation_id: 'gen_missing' });
      },
    },
    {
      route: 'PUT /datasets/{dataset_id}/items/{item_id}',
      action: 'evaluations:UpdateDatasetItem',
      old: 'evaluations:CreateDataset',
      status: 200,
      send: (token) => {
        return authenticatedTestClient(token)
          .put(`/api/v1/datasets/${datasetId}/items/${itemId}`)
          .send({ expected_output: 'hello' });
      },
    },
    {
      route: 'DELETE /datasets/{dataset_id}/items/{item_id}',
      action: 'evaluations:DeleteDatasetItem',
      old: 'evaluations:CreateDataset',
      status: 204,
      send: async (token) => {
        return authenticatedTestClient(token).delete(
          `/api/v1/datasets/${datasetId}/items/${await addItem()}`
        );
      },
    },
  ];

  describe.each(CASES)('$route', ({ action, old, status, send }) => {
    test(`passes holding only ${action}`, async () => {
      const response = await send(await tokenFor(action));
      expect(response.status).toBe(status);
    });

    test(`is 403 holding only ${old}`, async () => {
      const response = await send(await tokenFor(old));
      expect(response.status).toBe(403);
    });
  });
});
