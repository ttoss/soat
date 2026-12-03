import { authenticatedTestClient, loginAs, testClient } from '../../testClient';

/**
 * A caller outside an agent turn has no actor, so `${iam:ActorId}` stays
 * unbound in its policies: a Deny naming it denies, an Allow grants nothing.
 */
describe('a condition naming an unbound policy variable', () => {
  let adminToken: string;
  let deniedToken: string;
  let allowOnlyToken: string;
  let actorId: string;

  const ownedByActor = {
    StringEquals: { 'iam:ResourceTag/owner': '${iam:ActorId}' },
  };

  const userWithPolicy = async (args: {
    username: string;
    statement: unknown[];
  }): Promise<string> => {
    const user = await authenticatedTestClient(adminToken)
      .post('/api/v1/users')
      .send({ username: args.username, password: 'unboundpass' });
    const policy = await authenticatedTestClient(adminToken)
      .post('/api/v1/policies')
      .send({ document: { statement: args.statement } });
    await authenticatedTestClient(adminToken)
      .put(`/api/v1/users/${user.body.id}/policies`)
      .send({ policy_ids: [policy.body.id] });
    return loginAs(args.username, 'unboundpass');
  };

  beforeAll(async () => {
    await testClient
      .post('/api/v1/users/bootstrap')
      .send({ username: 'admin', password: 'supersecret' });
    adminToken = await loginAs('admin', 'supersecret');

    const project = await authenticatedTestClient(adminToken)
      .post('/api/v1/projects')
      .send({ name: 'Unbound Variable Project' });
    const actor = await authenticatedTestClient(adminToken)
      .post('/api/v1/actors')
      .send({ project_id: project.body.id, name: 'Owned Actor' });
    actorId = actor.body.id;
    await authenticatedTestClient(adminToken)
      .put(`/api/v1/actors/${actorId}/tags`)
      .send({ owner: 'someone' });

    deniedToken = await userWithPolicy({
      username: 'unbounddenied',
      statement: [
        { effect: 'Allow', action: ['actors:GetActor', 'actors:ListActors'] },
        {
          effect: 'Deny',
          action: ['actors:GetActor', 'actors:ListActors'],
          condition: ownedByActor,
        },
      ],
    });
    allowOnlyToken = await userWithPolicy({
      username: 'unboundallowonly',
      statement: [
        {
          effect: 'Allow',
          action: ['actors:GetActor', 'actors:ListActors'],
          condition: ownedByActor,
        },
      ],
    });
  });

  test('a Deny denies the check', async () => {
    const response = await authenticatedTestClient(deniedToken).get(
      `/api/v1/actors/${actorId}`
    );

    expect(response.status).toBe(403);
  });

  test('a Deny removes every row from the list', async () => {
    const response =
      await authenticatedTestClient(deniedToken).get('/api/v1/actors');

    const ids = (response.body.data ?? []).map((a: { id: string }) => {
      return a.id;
    });
    expect(ids).not.toContain(actorId);
  });

  test('an Allow grants nothing', async () => {
    const response = await authenticatedTestClient(allowOnlyToken).get(
      `/api/v1/actors/${actorId}`
    );

    expect(response.status).toBe(403);
  });
});
