import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { authenticatedTestClient, loginAs } from '../../testClient';

/**
 * A formation asks a create on the type's collection and a child on its name
 * under its parent, as the REST routes do: a dataset item on
 * `…/dataset/<id>/dataset_item`, asked again at apply when the dataset is
 * created in the same template.
 */
describe('Formation child writes - asked under the parent', () => {
  let adminToken: string;
  let projectId: string;
  let grantedDatasetId: string;
  let otherDatasetId: string;

  const userWith = async (args: {
    username: string;
    resource: string;
    deny?: string;
  }) => {
    const admin = authenticatedTestClient(adminToken);
    const user = await admin
      .post('/api/v1/users')
      .send({ username: args.username, password: 'childwritespass' });
    expect(user.status).toBe(201);
    const policy = await admin.post('/api/v1/policies').send({
      document: {
        statement: [
          {
            effect: 'Allow',
            action: [
              'evaluations:CreateDataset',
              'evaluations:CreateDatasetItem',
              'evaluations:GetDataset',
            ],
            resource: [args.resource],
          },
          ...(args.deny
            ? [
                {
                  effect: 'Deny',
                  action: ['evaluations:CreateDatasetItem'],
                  resource: [args.deny],
                },
              ]
            : []),
          {
            effect: 'Allow',
            action: ['formations:CreateFormation', 'formations:GetFormation'],
            resource: ['*'],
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
    return loginAs(args.username, 'childwritespass');
  };

  const createDataset = async (name: string) => {
    const res = await authenticatedTestClient(adminToken)
      .post('/api/v1/datasets')
      .send({ project_id: projectId, name });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const deploy = (args: {
    token: string;
    resources: Record<string, unknown>;
  }) => {
    return authenticatedTestClient(args.token)
      .post('/api/v1/formations')
      .send({
        project_id: projectId,
        name: `child-${Math.random()}`.replace('.', ''),
        template: { resources: args.resources },
      });
  };

  const item = (datasetId: unknown) => {
    return {
      type: 'dataset_item',
      properties: {
        dataset_id: datasetId,
        input: [{ role: 'user', content: 'capital of France?' }],
      },
    };
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'formchildwrites',
      policyActions: [],
    });
    adminToken = setup.adminToken;
    projectId = setup.projectId;
    grantedDatasetId = await createDataset('granted');
    otherDatasetId = await createDataset('other');
  });

  test('a dataset and its item apply for a caller granted the datasets', async () => {
    const token = await userWith({
      username: 'formchildcollection',
      resource: `srn:project/${projectId}/dataset`,
    });
    const res = await deploy({
      token,
      resources: {
        Suite: { type: 'dataset', properties: { name: 'suite' } },
        Case: item({ ref: 'Suite' }),
      },
    });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('active');
  });

  test('an item under a dataset the template creates is refused at apply on its name under it', async () => {
    const token = await userWith({
      username: 'formchilddeniedatapply',
      resource: `srn:project/${projectId}/dataset`,
      deny: `srn:project/${projectId}/dataset/*/dataset_item`,
    });
    const res = await deploy({
      token,
      resources: {
        Suite: { type: 'dataset', properties: { name: 'denied-suite' } },
        Case: item({ ref: 'Suite' }),
      },
    });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('failed');
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect(res.body.error.message).toMatch(
      new RegExp(
        `evaluations:CreateDatasetItem on srn:project/${projectId}/dataset/dset_\\w+/dataset_item`
      )
    );
  });

  test('an item in a granted dataset applies', async () => {
    const token = await userWith({
      username: 'formchildgranted',
      resource: `srn:project/${projectId}/dataset/${grantedDatasetId}`,
    });
    const res = await deploy({
      token,
      resources: { Case: item(grantedDatasetId) },
    });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('active');
  });

  test('an item in another dataset is refused on its name under it', async () => {
    const token = await userWith({
      username: 'formchildother',
      resource: `srn:project/${projectId}/dataset/${grantedDatasetId}`,
    });
    const res = await deploy({
      token,
      resources: { Case: item(otherDatasetId) },
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect(res.body.error.meta).toMatchObject({
      action: 'evaluations:CreateDatasetItem',
      resource: `srn:project/${projectId}/dataset/${otherDatasetId}/dataset_item`,
    });
  });

  test('a create of a top-level type is asked on its collection', async () => {
    const token = await userWith({
      username: 'formchildnocollection',
      resource: `srn:project/${projectId}/dataset/${grantedDatasetId}`,
    });
    const res = await deploy({
      token,
      resources: { Suite: { type: 'dataset', properties: { name: 'nope' } } },
    });
    expect(res.status).toBe(403);
    expect(res.body.error.meta).toMatchObject({
      action: 'evaluations:CreateDataset',
      resource: `srn:project/${projectId}/dataset`,
    });
  });
});
