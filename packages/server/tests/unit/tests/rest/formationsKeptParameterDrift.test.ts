import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { authenticatedTestClient } from '../../testClient';

/**
 * An omitted `use_previous_value` parameter reuses the field's last-applied
 * value. When the live resource has moved away from it, the plan previews
 * that same value, so a clean plan predicts what the deploy writes.
 */
describe('A kept parameter on a resource changed out of band', () => {
  let userToken: string;
  let projectId: string;

  const templateWith = (description: string) => {
    return {
      parameters: {
        StoreName: { type: 'string', use_previous_value: true },
      },
      resources: {
        Store: {
          type: 'memory_store',
          properties: { name: { param: 'StoreName' }, description },
        },
      },
    };
  };
  const template = templateWith('first');

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'fkeptdrift',
      policyActions: [
        'formations:PlanFormation',
        'formations:CreateFormation',
        'formations:GetFormation',
        'formations:UpdateFormation',
        'memories:CreateMemoryStore',
        'memories:GetMemoryStore',
        'memories:UpdateMemoryStore',
      ],
    });
    userToken = setup.userToken;
    projectId = setup.projectId;
  });

  const deployDrifted = async (suffix: string) => {
    const client = authenticatedTestClient(userToken);
    const created = await client.post('/api/v1/formations').send({
      project_id: projectId,
      name: `kept-drift-${suffix}`,
      template,
      parameters: { StoreName: `deployed-${suffix}` },
    });
    expect(created.status).toBe(201);
    const storeId = created.body.resources[0].physical_resource_id;
    const drifted = await client
      .put(`/api/v1/memory-stores/${storeId}`)
      .send({ name: `edited-${suffix}` });
    expect(drifted.status).toBe(200);
    return { formationId: created.body.id as string, storeId };
  };

  test('the plan previews the last-applied value', async () => {
    const { formationId } = await deployDrifted('plan');

    const plan = await authenticatedTestClient(userToken)
      .post('/api/v1/formations/plan')
      .send({ project_id: projectId, formation_id: formationId, template });

    expect(plan.status).toBe(200);
    expect(plan.body.changes[0]).toMatchObject({
      action: 'update',
      diff: {
        desired: { name: 'deployed-plan' },
        current: { name: 'edited-plan' },
      },
    });
  });

  /** Another field's change makes the deploy write the resource, sending the kept field too. */
  test('a deploy that writes the resource sends the value the plan previewed', async () => {
    const { formationId, storeId } = await deployDrifted('apply');
    const client = authenticatedTestClient(userToken);
    const changed = templateWith('second');

    const plan = await client.post('/api/v1/formations/plan').send({
      project_id: projectId,
      formation_id: formationId,
      template: changed,
    });
    expect(plan.body.changes[0].diff.desired.name).toBe('deployed-apply');

    const updated = await client
      .put(`/api/v1/formations/${formationId}`)
      .send({ template: changed });
    expect(updated.status).toBe(200);
    expect(updated.body.status).toBe('active');

    const store = await client.get(`/api/v1/memory-stores/${storeId}`);
    expect(store.body.name).toBe('deployed-apply');
  });
});
