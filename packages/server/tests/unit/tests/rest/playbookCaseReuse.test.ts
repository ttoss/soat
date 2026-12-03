import { setupProjectWithUsers, testGrant } from '../../fixtures/bootstrap';
import { createPlaybookCase } from '../../fixtures/playbookCase';
import { authenticatedTestClient, testClient } from '../../testClient';

const DEFINITION = {
  nodes: [
    {
      id: 'revenue',
      title: 'Annual revenue',
      kind: 'collect',
      final: true,
      inputs: [
        {
          name: 'annual_revenue',
          schema: { type: 'number', minimum: 0 },
          required: true,
          source: 'manual',
        },
      ],
    },
  ],
};

describe('Playbook case reuse_existing', () => {
  let adminToken: string;
  let noPermToken: string;
  let projectId: string;
  let playbookId: string;
  let actorA: string;
  let actorB: string;

  const reuse = (body: Record<string, unknown>) => {
    return createPlaybookCase({
      client: authenticatedTestClient(adminToken),
      playbookId,
      body: { reuse_existing: true, ...body },
    });
  };

  beforeAll(() => {
    process.env.PLAYBOOK_WORKER_DISABLED = 'true';
  });

  afterAll(() => {
    delete process.env.PLAYBOOK_WORKER_DISABLED;
  });

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'playbookcasereuse',
      policyActions: [],
    });
    adminToken = setup.adminToken;
    noPermToken = setup.noPermToken!;
    projectId = setup.projectId;

    const playbook = await authenticatedTestClient(adminToken)
      .post('/api/v1/playbooks')
      .send({
        policy_ids: await testGrant({ token: adminToken }),
        project_id: projectId,
        name: 'reuse-cases',
        definition: DEFINITION,
      });
    expect(playbook.status).toBe(201);
    playbookId = playbook.body.id;

    const actor = async (name: string) => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/actors')
        .send({ project_id: projectId, name });
      expect(res.status).toBe(201);
      return res.body.id as string;
    };
    actorA = await actor('Actor A');
    actorB = await actor('Actor B');
  });

  test('creates the case first (201), then returns it (200)', async () => {
    const first = await reuse({ subject: 'onboarding', actor_id: actorA });
    expect(first.status).toBe(201);
    const second = await reuse({ subject: 'onboarding', actor_id: actorA });
    expect(second.status).toBe(200);
    expect(second.body.id).toBe(first.body.id);
    expect(second.body.actor_id).toBe(actorA);
  });

  test('returns an existing case created without reuse_existing', async () => {
    const plain = await createPlaybookCase({
      client: authenticatedTestClient(adminToken),
      playbookId,
      body: { subject: 'plain', actor_id: actorA },
    });
    expect(plain.status).toBe(201);
    const res = await reuse({ subject: 'plain', actor_id: actorA });
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(plain.body.id);
  });

  test('another subject or another actor gets its own case', async () => {
    const mine = await reuse({ subject: 'tax', actor_id: actorA });
    const otherSubject = await reuse({ subject: 'payroll', actor_id: actorA });
    const otherActor = await reuse({ subject: 'tax', actor_id: actorB });
    expect([mine.status, otherSubject.status, otherActor.status]).toEqual([
      201, 201, 201,
    ]);
    expect(
      new Set([mine.body.id, otherSubject.body.id, otherActor.body.id]).size
    ).toBe(3);
  });

  test('concurrent calls make exactly one case', async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, () => {
        return reuse({ subject: 'race', actor_id: actorB });
      })
    );
    const statuses = results.map((res) => {
      return res.status;
    });
    expect(
      statuses.filter((s) => {
        return s === 201;
      })
    ).toHaveLength(1);
    expect(
      statuses.filter((s) => {
        return s === 200;
      })
    ).toHaveLength(7);
    expect(
      new Set(
        results.map((res) => {
          return res.body.id;
        })
      ).size
    ).toBe(1);

    const list = await authenticatedTestClient(adminToken)
      .get('/api/v1/playbook-cases')
      .query({ project_id: projectId, actor_id: actorB, subject: 'race' });
    expect(list.body.data).toHaveLength(1);
  });

  test('without actor_id is 400', async () => {
    const res = await reuse({ subject: 'nobody' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  test('a non-boolean reuse_existing is 400', async () => {
    const res = await reuse({
      subject: 'bad',
      actor_id: actorA,
      reuse_existing: 'yes',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  test('401 without credentials', async () => {
    const res = await createPlaybookCase({
      client: testClient,
      playbookId,
      body: { subject: 'x', actor_id: actorA, reuse_existing: true },
    });
    expect(res.status).toBe(401);
  });

  test('404 to a caller without permission', async () => {
    const res = await createPlaybookCase({
      client: authenticatedTestClient(noPermToken),
      playbookId,
      body: { subject: 'x', actor_id: actorA, reuse_existing: true },
    });
    expect(res.status).toBe(404);
  });
});
