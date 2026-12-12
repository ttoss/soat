import { db } from 'src/db';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { captureEvents } from '../../fixtures/eventCapture';
import { authenticatedTestClient, testClient } from '../../testClient';

const ACTIONS = [
  'deciders:CreateDecider',
  'deciders:UpdateDecider',
  'deciders:DeleteDecider',
  'deciders:CreateDecision',
  'deciders:CreateInlineDecision',
  'deciders:ListDecisions',
  'deciders:GetDecision',
  'deciders:AnswerDecision',
];

const ROUTE = {
  type: 'choice',
  name: 'route',
  instructions: 'Which team owns this ticket?',
  choices: [
    { value: 'billing', description: 'Charges, refunds and invoices.' },
    { value: 'technical', description: 'Errors and outages.' },
  ],
};

const NEEDS_HUMAN = {
  type: 'predicate',
  name: 'needs_human',
  instructions: 'Must a person read this before any automated reply?',
};

const SEVERITY = {
  type: 'score',
  name: 'severity',
  instructions: 'How urgent is it?',
  levels: [
    { label: 'Low', description: 'Can wait.' },
    { label: 'High', description: 'Blocks the customer.' },
  ],
};

const VALID_ANSWERS = [
  { name: 'route', choice: 'billing' },
  { name: 'needs_human', probability: 1 },
];

describe('Decisions answered by a person', () => {
  let adminToken: string;
  let userToken: string;
  let projectId: string;
  let noPermToken: string;
  let deciderId: string;
  let seq = 0;

  const unique = (base: string): string => {
    seq += 1;
    return `${base}-${seq}`;
  };

  const createDecider = async (body: Record<string, unknown> = {}) => {
    const res = await authenticatedTestClient(userToken)
      .post('/api/v1/deciders')
      .send({
        project_id: projectId,
        name: unique('review'),
        answerer: { type: 'person' },
        questions: [ROUTE, NEEDS_HUMAN],
        ...body,
      });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const ask = (body: Record<string, unknown> = {}, decider = deciderId) => {
    return authenticatedTestClient(userToken)
      .post(`/api/v1/deciders/${decider}/decisions`)
      .send({ input: 'I was charged twice for the same order.', ...body });
  };

  const askPending = async (body: Record<string, unknown> = {}) => {
    const res = await ask(body);
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const answer = (decisionId: string, answers: unknown, token = userToken) => {
    return authenticatedTestClient(token)
      .post(`/api/v1/decisions/${decisionId}/answer`)
      .send({ answers });
  };

  const keyWithout = async (excluded: string): Promise<string> => {
    const policy = await authenticatedTestClient(adminToken)
      .post('/api/v1/policies')
      .send({
        document: {
          statement: [
            {
              effect: 'Allow',
              action: ACTIONS.filter((action) => {
                return action !== excluded;
              }),
            },
          ],
        },
      });
    const key = await authenticatedTestClient(userToken)
      .post('/api/v1/api-keys')
      .send({
        name: unique('key'),
        project_id: projectId,
        policy_ids: [policy.body.id],
      });
    expect(key.status).toBe(201);
    return key.body.key as string;
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'decisionsperson',
      policyActions: ACTIONS,
      createNoPermUser: true,
    });
    adminToken = setup.adminToken;
    userToken = setup.userToken;
    projectId = setup.projectId;
    noPermToken = setup.noPermToken!;
    deciderId = await createDecider();
  });

  describe('POST /api/v1/deciders', () => {
    test('a person answerer needs no policy_ids and reads back as such', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/deciders')
        .send({
          project_id: projectId,
          name: unique('person'),
          answerer: { type: 'person' },
          questions: [ROUTE],
        });

      expect(res.status).toBe(201);
      expect(res.body.answerer).toEqual({ type: 'person' });
      expect(res.body.escalation).toBeNull();
      expect(res.body.agent_id).toBeUndefined();
      expect(res.body.policy_ids).toEqual([]);
    });

    test('a person answerer with an id is refused with 400', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/deciders')
        .send({
          project_id: projectId,
          name: unique('person'),
          answerer: { type: 'person', id: 'user_x' },
          questions: [ROUTE],
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('the old agent_id field is refused with 400', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/deciders')
        .send({
          project_id: projectId,
          name: unique('person'),
          agent_id: 'agent_V1StGXR8Z5jdHi6B',
          questions: [ROUTE],
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('escalation on a person answerer is refused with 400', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/deciders')
        .send({
          project_id: projectId,
          name: unique('person'),
          answerer: { type: 'person' },
          questions: [NEEDS_HUMAN],
          escalation: { when: { '==': [1, 1] } },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('POST /api/v1/deciders/{decider_id}/decisions', () => {
    test('writes the decision pending with its input and expiry, and announces it', async () => {
      let created: { body: Record<string, unknown> } = { body: {} };
      const events = await captureEvents({
        type: 'decisions.pending',
        where: () => {
          return true;
        },
        action: async () => {
          created = await ask({
            expires_in: 3600,
            metadata: { ticket: 'ZD-1' },
          });
        },
      });

      const body = created.body;
      expect(body.status).toBe('pending');
      expect(body.answerer).toEqual({ type: 'person' });
      expect(body.input).toBe('I was charged twice for the same order.');
      expect(body.answers).toBeNull();
      expect(body.answers_by_name).toBeNull();
      expect(body.answered_by).toBeNull();
      expect(body.escalated_from).toBeNull();
      expect(body.decider_id).toBe(deciderId);
      const expiresIn =
        new Date(String(body.expires_at)).getTime() -
        new Date(String(body.created_at)).getTime();
      expect(Math.round(expiresIn / 1000)).toBe(3600);
      expect(
        events.map((event) => {
          return event.resourceId;
        })
      ).toEqual([body.id]);
    });

    test('wait: true answers pending too, and expires_in defaults to a day', async () => {
      const res = await ask({ wait: true });

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('pending');
      const expiresIn =
        new Date(res.body.expires_at).getTime() -
        new Date(res.body.created_at).getTime();
      expect(Math.round(expiresIn / 1000)).toBe(86400);
    });

    test.each([59, 2592001, 1.5])(
      'expires_in %s is refused with 400 and nothing is written',
      async (expiresIn) => {
        const decider = await createDecider();

        const res = await ask({ expires_in: expiresIn }, decider);

        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_FAILED');
        expect(await db.Decision.count({ where: { deciderId: decider } })).toBe(
          0
        );
      }
    );
  });

  describe('POST /api/v1/decisions', () => {
    const inline = (body: Record<string, unknown>) => {
      return authenticatedTestClient(userToken)
        .post('/api/v1/decisions')
        .send({
          project_id: projectId,
          answerer: { type: 'person' },
          questions: [ROUTE],
          input: 'Refund my order.',
          ...body,
        });
    };

    test('a person answerer writes the inline decision pending', async () => {
      const res = await inline({ expires_in: 600 });

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('pending');
      expect(res.body.questions).toEqual([ROUTE]);
      expect(res.body.input).toBe('Refund my order.');
    });

    test('escalation on an inline decision is refused with 400', async () => {
      const res = await inline({
        escalation: { when: { '==': [1, 1] } },
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('POST /api/v1/decisions/{decision_id}/answer', () => {
    test('a valid answer completes the decision, names who answered, and announces it', async () => {
      const decisionId = await askPending();

      let res: { status: number; body: Record<string, unknown> } = {
        status: 0,
        body: {},
      };
      const events = await captureEvents({
        type: 'decisions.completed',
        where: (event) => {
          return event.resourceId === decisionId;
        },
        action: async () => {
          res = await answer(decisionId, [
            { name: 'needs_human', probability: 0 },
            { name: 'route', choice: 'billing' },
          ]);
        },
      });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id: decisionId,
        status: 'completed',
        answers: [
          { type: 'choice', name: 'route', choice: 'billing' },
          { type: 'predicate', name: 'needs_human', probability: 0 },
        ],
        answers_by_name: {
          route: { choice: 'billing' },
          needs_human: { probability: 0 },
        },
        answered_by: { type: 'user', acts_for: null },
      });
      expect(String((res.body.answered_by as { id: string }).id)).toMatch(
        /^user_/
      );
      expect(events).toHaveLength(1);
    });

    test('an API key answers as itself', async () => {
      const decisionId = await askPending();
      const key = await keyWithout('deciders:DeleteDecider');

      const res = await answer(decisionId, VALID_ANSWERS, key);

      expect(res.status).toBe(200);
      expect(res.body.answered_by.type).toBe('api_key');
      expect(res.body.answered_by.id).toMatch(/^key_/);
    });

    test('a score is answered with a level index', async () => {
      const decider = await createDecider({ questions: [SEVERITY] });
      const created = await ask({}, decider);

      const res = await answer(created.body.id, [
        { name: 'severity', score: 1 },
      ]);

      expect(res.status).toBe(200);
      expect(res.body.answers_by_name.severity.score).toBe(1);
    });

    test('answering again is 409 DECISION_NOT_PENDING', async () => {
      const decisionId = await askPending();
      expect((await answer(decisionId, VALID_ANSWERS)).status).toBe(200);

      const res = await answer(decisionId, VALID_ANSWERS);

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('DECISION_NOT_PENDING');
    });

    test.each([
      [
        'an undeclared choice',
        [
          { name: 'route', choice: 'shipping' },
          { name: 'needs_human', probability: 1 },
        ],
        'answers[0].choice',
      ],
      [
        'a predicate probability other than 0 or 1',
        [
          { name: 'route', choice: 'billing' },
          { name: 'needs_human', probability: 0.5 },
        ],
        // The request schema refuses it first, naming the path its own way.
        'answers.1.probability',
      ],
      ['a missing answer', [{ name: 'route', choice: 'billing' }], 'answers'],
      [
        'an answer naming no question',
        [...VALID_ANSWERS, { name: 'mood', choice: 'calm' }],
        'answers[2].name',
      ],
      [
        'a field of another question type',
        [
          { name: 'route', choice: 'billing', score: 1 },
          { name: 'needs_human', probability: 1 },
        ],
        'answers[0].score',
      ],
    ])(
      '%s is 400 VALIDATION_FAILED naming the path, and the decision stays pending',
      async (_label, answers, path) => {
        const decisionId = await askPending();

        const res = await answer(decisionId, answers);

        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_FAILED');
        expect(res.body.error.message).toContain(path);
        const read = await authenticatedTestClient(userToken).get(
          `/api/v1/decisions/${decisionId}`
        );
        expect(read.body.status).toBe('pending');
        expect(read.body.answers).toBeNull();
      }
    );

    test('a decision past expires_at is 409 DECISION_EXPIRED and settles expired', async () => {
      const decisionId = await askPending({ expires_in: 60 });
      await db.Decision.update(
        { expiresAt: new Date(Date.now() - 1000) },
        { where: { publicId: decisionId } }
      );

      const res = await answer(decisionId, VALID_ANSWERS);

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('DECISION_EXPIRED');
      const read = await authenticatedTestClient(userToken).get(
        `/api/v1/decisions/${decisionId}`
      );
      expect(read.body.status).toBe('expired');
    });

    test('unauthenticated request returns 401', async () => {
      const decisionId = await askPending();

      const res = await testClient
        .post(`/api/v1/decisions/${decisionId}/answer`)
        .send({ answers: VALID_ANSWERS });

      expect(res.status).toBe(401);
    });

    test('a key without deciders:AnswerDecision is 403, and the decision stays pending', async () => {
      const decisionId = await askPending();
      const key = await keyWithout('deciders:AnswerDecision');

      const res = await answer(decisionId, VALID_ANSWERS, key);

      expect(res.status).toBe(403);
      const read = await authenticatedTestClient(userToken).get(
        `/api/v1/decisions/${decisionId}`
      );
      expect(read.body.status).toBe('pending');
    });

    test('a user without any permission is 404', async () => {
      const decisionId = await askPending();

      const res = await answer(decisionId, VALID_ANSWERS, noPermToken);

      expect(res.status).toBe(404);
    });
  });

  describe('GET /api/v1/decisions', () => {
    test('filters by status and answerer_type', async () => {
      const decisionId = await askPending();

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/decisions?project_id=${projectId}&status=pending&answerer_type=person&limit=100`
      );

      expect(res.status).toBe(200);
      const ids = res.body.data.map((decision: { id: string }) => {
        return decision.id;
      });
      expect(ids).toContain(decisionId);
      for (const decision of res.body.data) {
        expect(decision.status).toBe('pending');
        expect(decision.answerer.type).toBe('person');
      }
    });

    test('an unknown answerer_type is 400', async () => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/decisions?project_id=${projectId}&answerer_type=robot`
      );

      expect(res.status).toBe(400);
    });
  });

  describe('DELETE /api/v1/deciders/{decider_id}', () => {
    test('expires the decider’s pending decisions, which can no longer be answered', async () => {
      const decider = await createDecider();
      const created = await ask({}, decider);

      const events = await captureEvents({
        type: 'decisions.expired',
        where: (event) => {
          return event.resourceId === created.body.id;
        },
        action: async () => {
          const del = await authenticatedTestClient(userToken).delete(
            `/api/v1/deciders/${decider}`
          );
          expect(del.status).toBe(204);
        },
      });

      expect(events).toHaveLength(1);
      const res = await answer(created.body.id, VALID_ANSWERS);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('DECISION_EXPIRED');
    });
  });
});
