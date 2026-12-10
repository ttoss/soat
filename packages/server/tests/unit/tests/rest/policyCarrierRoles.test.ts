import crypto from 'node:crypto';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { authenticatedTestClient } from '../../testClient';

/**
 * A carrier's role says what naming no policy means: a grant naming none
 * allows nothing; a cap naming none, absent or empty, narrows nothing, so the
 * request answers as its grant alone.
 */
describe('policy carrier roles', () => {
  let userToken: string;
  let noPermToken: string;
  let projectId: string;

  const mintKey = async (args: {
    token: string;
    body: Record<string, unknown>;
  }): Promise<string> => {
    const res = await authenticatedTestClient(args.token)
      .post('/api/v1/api-keys')
      .send({ name: 'carrier role key', project_id: projectId, ...args.body });
    expect(res.status).toBe(201);
    return res.body.key;
  };

  const createSecret = (credential: string) => {
    return authenticatedTestClient(credential)
      .post('/api/v1/secrets')
      .send({
        project_id: projectId,
        name: `carrier-role-${crypto.randomUUID()}`,
        value: 'x',
      });
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'carrierroles',
      policyActions: ['secrets:CreateSecret', 'api-keys:CreateApiKey'],
    });
    userToken = setup.userToken;
    noPermToken = setup.noPermToken as string;
    projectId = setup.projectId;
  });

  describe('a grant naming no policy', () => {
    test("a user's empty policy_ids are refused with 403", async () => {
      const res = await createSecret(noPermToken);

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });
  });

  describe('a cap naming no policy', () => {
    test('an absent policy_ids answers as the owner grant alone', async () => {
      const key = await mintKey({ token: userToken, body: {} });

      const res = await createSecret(key);

      expect(res.status).toBe(201);
      expect(res.body.id).toBeDefined();
    });

    test('an empty policy_ids answers as the owner grant alone', async () => {
      const key = await mintKey({ token: userToken, body: { policy_ids: [] } });

      const res = await createSecret(key);

      expect(res.status).toBe(201);
      expect(res.body.id).toBeDefined();
    });

    test('an empty policy_ids widens nothing beyond the owner grant', async () => {
      const key = await mintKey({ token: userToken, body: { policy_ids: [] } });
      const created = await createSecret(key);

      const res = await authenticatedTestClient(key).delete(
        `/api/v1/secrets/${created.body.id}`
      );

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });
  });
});
