import { signToken } from 'src/lib/signedTokens';
import { flushTaskAutomations } from 'src/lib/tasks';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { decodeJwtClaims } from '../../fixtures/jwtClaims';
import { authenticatedTestClient } from '../../testClient';

/**
 * A token minted with a `principal` and no bound names the caller without
 * narrowing it: it holds its key's grant, and is still a token, so it writes
 * no key and issues no token.
 */
describe('an IAM token with a principal and no bound', () => {
  let adminToken: string;
  let projectId: string;
  let workflowId: string;
  let key: string;
  let keyId: string;
  const principal = { type: 'naturali_user', id: 'usr_1' };

  const mint = (body: Record<string, unknown>) => {
    return authenticatedTestClient(key).post('/api/v1/iam/tokens').send(body);
  };

  const mintToken = async () => {
    const res = await mint({ principal });
    expect(res.status).toBe(201);
    return res.body.token as string;
  };

  const createTask = async (credential: string): Promise<string> => {
    const res = await authenticatedTestClient(credential)
      .post('/api/v1/tasks')
      .send({ project_id: projectId, workflow_id: workflowId, title: 't' });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'iamtokprn',
      policyActions: [],
      createNoPermUser: false,
    });
    adminToken = setup.adminToken;
    projectId = setup.projectId;

    const keyRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/api-keys')
      .send({ name: 'project key', project_id: projectId });
    expect(keyRes.status).toBe(201);
    key = keyRes.body.key;
    keyId = keyRes.body.id;

    const workflow = await authenticatedTestClient(adminToken)
      .post('/api/v1/workflows')
      .send({
        project_id: projectId,
        name: 'prn-only',
        states: [{ name: 'a', initial: true }, { name: 'b' }],
        transitions: [{ name: 'flip', from: ['a'], to: 'b' }],
      });
    expect(workflow.status).toBe(201);
    workflowId = workflow.body.id;
  });

  afterEach(async () => {
    await flushTaskAutomations();
  });

  test('moves a task with the key’s authority and its history reads the principal back', async () => {
    const token = await mintToken();
    const taskId = await createTask(token);
    const moved = await authenticatedTestClient(token)
      .post(`/api/v1/tasks/${taskId}/transitions`)
      .send({ transition: 'flip' });
    expect(moved.status).toBe(200);

    const history = await authenticatedTestClient(adminToken).get(
      `/api/v1/tasks/${taskId}/history`
    );
    expect(history.status).toBe(200);
    expect(history.body.data.at(-1)).toMatchObject({
      transition: 'flip',
      principal_type: 'api_key',
      principal_id: keyId,
      acts_for: principal,
    });
  });

  test('400 VALIDATION_FAILED with neither a bound nor a principal', async () => {
    const res = await mint({ ttl_seconds: 60 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  test('403 CREDENTIAL_NARROWED: it creates no API key', async () => {
    const res = await authenticatedTestClient(await mintToken())
      .post('/api/v1/api-keys')
      .send({ name: 'from token', project_id: projectId });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CREDENTIAL_NARROWED');
  });

  test('403 IAM_TOKEN_ISSUER_NOT_ALLOWED: it issues no token', async () => {
    const res = await authenticatedTestClient(await mintToken())
      .post('/api/v1/iam/tokens')
      .send({ principal });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('IAM_TOKEN_ISSUER_NOT_ALLOWED');
  });

  test('401 for a token whose bound claim is absent', async () => {
    const claims = decodeJwtClaims(await mintToken());
    const { bnd: _bnd, exp: _exp, ...rest } = claims;
    const token = signToken({ typ: 'iam', claims: rest, expiresInSeconds: 60 });
    const res = await authenticatedTestClient(token).get(
      `/api/v1/tasks?project_id=${projectId}`
    );
    expect(res.status).toBe(401);
  });
});
