import { setupProjectWithUsers, testGrant } from '../../fixtures/bootstrap';
import { createPlaybookCase } from '../../fixtures/playbookCase';
import { authenticatedTestClient, testClient } from '../../testClient';

const MONTH = { type: 'string', pattern: '^[0-9]{4}-(0[1-9]|1[0-2])$' };

const REVENUE_NODE = {
  id: 'revenue',
  title: 'Revenue',
  kind: 'collect',
  final: true,
  inputs: [
    {
      name: 'revenue',
      schema: { type: 'number' },
      required: true,
      source: 'manual',
    },
  ],
};

const MONTHLY = {
  subject: { schema: MONTH, description: 'The month, as YYYY-MM' },
  nodes: [
    {
      id: 'period',
      title: 'Period',
      kind: 'collect',
      final: false,
      inputs: [
        {
          name: 'month',
          schema: { type: 'string' },
          required: true,
          source: { case: 'subject' },
        },
      ],
    },
    REVENUE_NODE,
  ],
};

const PER_ACTOR = { subject: { per: 'actor' }, nodes: [REVENUE_NODE] };

const UNDECLARED = { nodes: [REVENUE_NODE] };

describe('Playbook case subject', () => {
  let adminToken: string;
  let noPermToken: string;
  let projectId: string;
  let monthlyId: string;
  let perActorId: string;
  let undeclaredId: string;
  let actorA: string;
  let actorB: string;

  const admin = () => {
    return authenticatedTestClient(adminToken);
  };

  const create = (playbookId: string, body: Record<string, unknown>) => {
    return createPlaybookCase({ client: admin(), playbookId, body });
  };

  const validate = (definition: unknown) => {
    return admin()
      .post('/api/v1/playbooks/validate')
      .send({ project_id: projectId, definition });
  };

  beforeAll(() => {
    process.env.PLAYBOOK_WORKER_DISABLED = 'true';
  });

  afterAll(() => {
    delete process.env.PLAYBOOK_WORKER_DISABLED;
  });

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'playbookcasesubject',
      policyActions: [],
    });
    adminToken = setup.adminToken;
    noPermToken = setup.noPermToken!;
    projectId = setup.projectId;
    const policyIds = await testGrant({ token: adminToken });

    const playbook = async (name: string, definition: unknown) => {
      const res = await admin().post('/api/v1/playbooks').send({
        policy_ids: policyIds,
        project_id: projectId,
        name,
        definition,
      });
      expect(res.status).toBe(201);
      return res.body.id as string;
    };
    monthlyId = await playbook('monthly', MONTHLY);
    perActorId = await playbook('per-actor', PER_ACTOR);
    undeclaredId = await playbook('undeclared', UNDECLARED);

    const actor = async (name: string) => {
      const res = await admin()
        .post('/api/v1/actors')
        .send({ project_id: projectId, name });
      expect(res.status).toBe(201);
      return res.body.id as string;
    };
    actorA = await actor('Actor A');
    actorB = await actor('Actor B');
  });

  describe('definition.subject', () => {
    test('is stored and read back with the definition', async () => {
      const res = await admin().get(`/api/v1/playbooks/${monthlyId}`);
      expect(res.status).toBe(200);
      expect(res.body.definition.subject).toEqual(MONTHLY.subject);
    });

    test.each([
      ['both per and schema', { per: 'actor', schema: MONTH }],
      ['neither per nor schema', {}],
      ['an unknown per', { per: 'project' }],
      ['a schema that is not an object', { schema: 'string' }],
    ])('refuses %s (400)', async (_label, subject) => {
      const res = await validate({ subject, nodes: [REVENUE_NODE] });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('an input reading the subject needs a declared subject', async () => {
      const res = await validate({ nodes: MONTHLY.nodes });
      expect(res.status).toBe(200);
      expect(res.body.valid).toBe(false);
      expect(res.body.problems).toEqual([
        expect.objectContaining({
          code: 'UNDECLARED_SUBJECT',
          path: 'definition.nodes[0].inputs[0].source',
        }),
      ]);
    });

    test('a playbook reading an undeclared subject is not created (400)', async () => {
      const res = await admin()
        .post('/api/v1/playbooks')
        .send({
          policy_ids: await testGrant({ token: adminToken }),
          project_id: projectId,
          name: 'undeclared-read',
          definition: { nodes: MONTHLY.nodes },
        });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PLAYBOOK_VALIDATION_FAILED');
    });
  });

  describe('POST /api/v1/playbooks/{playbook_id}/cases', () => {
    test('a playbook without a subject still requires one', async () => {
      const res = await create(undeclaredId, { actor_id: actorA });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('per actor: the subject is the actor, and create is idempotent', async () => {
      const first = await create(perActorId, { actor_id: actorA });
      expect(first.status).toBe(201);
      expect(first.body.subject).toBe(actorA);
      const again = await create(perActorId, { actor_id: actorA });
      expect(again.status).toBe(200);
      expect(again.body.id).toBe(first.body.id);
      const named = await create(perActorId, {
        actor_id: actorA,
        subject: actorA,
      });
      expect(named.status).toBe(200);
      expect(named.body.id).toBe(first.body.id);
    });

    test('per actor: another subject is refused (400)', async () => {
      const res = await create(perActorId, {
        actor_id: actorB,
        subject: 'other',
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test.each([
      [
        'per actor',
        () => {
          return perActorId;
        },
        {},
      ],
      [
        'a schema',
        () => {
          return monthlyId;
        },
        { subject: '2026-01' },
      ],
    ])('%s: a case without actor_id is refused (400)', async (_l, id, body) => {
      const res = await create(id(), body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.message).toContain('actor_id');
    });

    test('schema: a subject outside it is refused (400)', async () => {
      const res = await create(monthlyId, {
        actor_id: actorA,
        subject: '2026-13',
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.message).toContain('subject');
    });

    test('schema: one case per actor and subject, reused without asking', async () => {
      const january = await create(monthlyId, {
        actor_id: actorA,
        subject: '2026-01',
      });
      const again = await create(monthlyId, {
        actor_id: actorA,
        subject: '2026-01',
      });
      const february = await create(monthlyId, {
        actor_id: actorA,
        subject: '2026-02',
      });
      const otherActor = await create(monthlyId, {
        actor_id: actorB,
        subject: '2026-01',
      });
      expect([january.status, again.status]).toEqual([201, 200]);
      expect(again.body.id).toBe(january.body.id);
      expect([february.status, otherActor.status]).toEqual([201, 201]);
      expect(
        new Set([january.body.id, february.body.id, otherActor.body.id]).size
      ).toBe(3);
    });

    test('concurrent creates make one case', async () => {
      const results = await Promise.all(
        Array.from({ length: 6 }, () => {
          return create(monthlyId, { actor_id: actorB, subject: '2026-05' });
        })
      );
      const ids = new Set(
        results.map((res) => {
          return res.body.id;
        })
      );
      expect(ids.size).toBe(1);
      expect(
        results
          .map((res) => {
            return res.status;
          })
          .sort()
      ).toEqual([200, 200, 200, 200, 200, 201]);
    });

    test('an input with source { case: subject } reads the subject', async () => {
      const res = await create(monthlyId, {
        actor_id: actorA,
        subject: '2026-03',
      });
      expect(res.status).toBe(201);
      const period = res.body.nodes.find((node: { id: string }) => {
        return node.id === 'period';
      });
      expect(period.inputs).toEqual([
        expect.objectContaining({ name: 'month', value: '2026-03' }),
      ]);
      expect(period.missing).toEqual([]);
    });

    test('401 without a credential', async () => {
      const res = await createPlaybookCase({
        client: testClient,
        playbookId: perActorId,
        body: { actor_id: actorA },
      });
      expect(res.status).toBe(401);
    });

    test('404 without the create permission', async () => {
      const res = await createPlaybookCase({
        client: authenticatedTestClient(noPermToken),
        playbookId: perActorId,
        body: { actor_id: actorA },
      });
      expect(res.status).toBe(404);
    });
  });
});
