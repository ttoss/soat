import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { authenticatedTestClient } from '../../testClient';

/**
 * A plan decides each action against the last-applied properties, as the
 * deploy does, and flags a live resource that moved away from them as
 * `drifted`. An omitted `use_previous_value` parameter reuses the
 * last-applied value.
 */
describe('A formation resource changed out of band', () => {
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
      prefix: 'fdrift',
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

  const planFor = async (args: {
    formationId: string;
    template: Record<string, unknown>;
  }) => {
    const plan = await authenticatedTestClient(userToken)
      .post('/api/v1/formations/plan')
      .send({
        project_id: projectId,
        formation_id: args.formationId,
        template: args.template,
      });
    expect(plan.status).toBe(200);
    return plan.body.changes[0];
  };

  test('an unchanged template plans a no-op and flags the drift', async () => {
    const { formationId } = await deployDrifted('plan');

    const change = await planFor({ formationId, template });

    expect(change).toMatchObject({
      action: 'no-op',
      drifted: true,
      diff: {
        desired: { name: 'deployed-plan' },
        current: { name: 'edited-plan' },
      },
    });
  });

  test('a deploy of an unchanged template keeps the out-of-band edit', async () => {
    const { formationId, storeId } = await deployDrifted('keep');
    const client = authenticatedTestClient(userToken);

    const updated = await client
      .put(`/api/v1/formations/${formationId}`)
      .send({ template });
    expect(updated.status).toBe(200);

    const store = await client.get(`/api/v1/memory-stores/${storeId}`);
    expect(store.body.name).toBe('edited-keep');
  });

  test('a resource matching its last deploy is not drifted', async () => {
    const created = await authenticatedTestClient(userToken)
      .post('/api/v1/formations')
      .send({
        project_id: projectId,
        name: 'kept-drift-clean',
        template,
        parameters: { StoreName: 'deployed-clean' },
      });
    expect(created.status).toBe(201);

    const change = await planFor({ formationId: created.body.id, template });

    expect(change).toMatchObject({ action: 'no-op', drifted: false });
  });

  /** Another field's change makes the deploy write the resource, sending the kept field too. */
  test('a deploy that writes the resource sends the value the plan previewed', async () => {
    const { formationId, storeId } = await deployDrifted('apply');
    const client = authenticatedTestClient(userToken);
    const changed = templateWith('second');

    const change = await planFor({ formationId, template: changed });
    expect(change).toMatchObject({
      action: 'update',
      drifted: true,
      diff: { desired: { name: 'deployed-apply' } },
    });

    const updated = await client
      .put(`/api/v1/formations/${formationId}`)
      .send({ template: changed });
    expect(updated.status).toBe(200);
    expect(updated.body.status).toBe('active');

    const store = await client.get(`/api/v1/memory-stores/${storeId}`);
    expect(store.body.name).toBe('deployed-apply');
  });
});
