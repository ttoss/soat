import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { captureEvents } from '../../fixtures/eventCapture';
import { pollUntil } from '../../fixtures/poll';
import { authenticatedTestClient } from '../../testClient';

const ACTIONS = [
  'deciders:CreateDecider',
  'deciders:UpdateDecider',
  'deciders:GetDecider',
  'deciders:GetDeciderVersion',
  'deciders:RestoreDeciderVersion',
  'deciders:CreateDecision',
  'deciders:GetDecision',
  'deciders:AnswerDecision',
  'agents:CreateAgentGeneration',
];

const QUESTIONS = [
  {
    type: 'choice',
    name: 'route',
    instructions: 'Which team owns this ticket?',
    choices: [
      { value: 'billing', description: 'Charges, refunds and invoices.' },
      { value: 'technical', description: 'Errors and outages.' },
    ],
  },
  {
    type: 'predicate',
    name: 'needs_human',
    instructions: 'Must a person read this before any automated reply?',
  },
];

const NEEDS_HUMAN_SAYS_YES = {
  '>=': [{ var: 'answers_by_name.needs_human.probability' }, 1],
};

const INPUT = 'I was charged twice for the same order.';

describe('Decider escalation', () => {
  let stubServer: Server;
  let nextContent = '';
  let hold: Promise<void> | undefined;
  let userToken: string;
  let userPolicyId: string;
  let projectId: string;
  let agentId: string;
  let seq = 0;

  const unique = (base: string): string => {
    seq += 1;
    return `${base}-${seq}`;
  };

  const answerWith = (answer: Record<string, unknown> | string) => {
    nextContent = typeof answer === 'string' ? answer : JSON.stringify(answer);
  };

  const startStubServer = async (): Promise<string> => {
    stubServer = createServer((req, res) => {
      req.on('data', () => {});
      req.on('end', () => {
        const respond = () => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              id: 'chatcmpl-stub',
              object: 'chat.completion',
              created: 0,
              model: 'stub-model',
              choices: [
                {
                  index: 0,
                  message: { role: 'assistant', content: nextContent },
                  finish_reason: 'stop',
                },
              ],
              usage: {
                prompt_tokens: 1,
                completion_tokens: 1,
                total_tokens: 2,
              },
            })
          );
        };
        if (hold) {
          void hold.then(respond);
        } else {
          respond();
        }
      });
    });
    await new Promise<void>((resolve) => {
      stubServer.listen(0, '127.0.0.1', resolve);
    });
    const { port } = stubServer.address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  };

  const createDecider = (body: Record<string, unknown> = {}) => {
    return authenticatedTestClient(userToken)
      .post('/api/v1/deciders')
      .send({
        project_id: projectId,
        policy_ids: [userPolicyId],
        name: unique('triage'),
        answerer: { type: 'agent', id: agentId },
        questions: QUESTIONS,
        escalation: { when: NEEDS_HUMAN_SAYS_YES, expires_in: 3600 },
        ...body,
      });
  };

  const escalatingDecider = async (body: Record<string, unknown> = {}) => {
    const res = await createDecider(body);
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const decide = (decider: string, body: Record<string, unknown> = {}) => {
    return authenticatedTestClient(userToken)
      .post(`/api/v1/deciders/${decider}/decisions`)
      .send({ input: INPUT, wait: true, ...body });
  };

  beforeAll(async () => {
    const baseUrl = await startStubServer();
    const setup = await setupProjectWithUsers({
      prefix: 'decisionsescalation',
      policyActions: ACTIONS,
    });
    userToken = setup.userToken;
    userPolicyId = setup.policyId!;
    projectId = setup.projectId;

    const provider = await authenticatedTestClient(setup.adminToken)
      .post('/api/v1/ai-providers')
      .send({
        project_id: projectId,
        name: 'escalation-provider',
        provider: 'ollama',
        default_model: 'stub-model',
        base_url: baseUrl,
      });
    expect(provider.status).toBe(201);
    const agent = await authenticatedTestClient(setup.adminToken)
      .post('/api/v1/agents')
      .send({
        project_id: projectId,
        ai_provider_id: provider.body.id,
        name: 'escalation-judge',
      });
    expect(agent.status).toBe(201);
    agentId = agent.body.id;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      stubServer.close(() => {
        resolve();
      });
    });
  });

  afterEach(() => {
    hold = undefined;
  });

  describe('writing a decider', () => {
    test('stores the escalation, defaulting expires_in, and archives it in version 1', async () => {
      const res = await createDecider({
        escalation: { when: NEEDS_HUMAN_SAYS_YES },
      });

      expect(res.status).toBe(201);
      expect(res.body.escalation).toEqual({
        when: NEEDS_HUMAN_SAYS_YES,
        expires_in: 86400,
      });
      const version = await authenticatedTestClient(userToken).get(
        `/api/v1/deciders/${res.body.id}/versions/1`
      );
      expect(version.body.config.escalation).toEqual(res.body.escalation);
    });

    test.each([
      ['a when that is not an expression', { when: { route: 'billing' } }],
      ['a when naming an unknown operator', { when: { nope: [1] } }],
      [
        'an expires_in under a minute',
        { when: NEEDS_HUMAN_SAYS_YES, expires_in: 30 },
      ],
    ])('%s is refused with 400', async (_label, escalation) => {
      const res = await createDecider({ escalation });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('a changed escalation bumps the version, and restoring an earlier one brings it back', async () => {
      const decider = await escalatingDecider();

      const cleared = await authenticatedTestClient(userToken)
        .patch(`/api/v1/deciders/${decider}`)
        .send({ escalation: null });
      expect(cleared.status).toBe(200);
      expect(cleared.body.version).toBe(2);
      expect(cleared.body.escalation).toBeNull();

      const restored = await authenticatedTestClient(userToken)
        .post(`/api/v1/deciders/${decider}/versions/1/restore`)
        .send({});
      expect(restored.status).toBe(200);
      expect(restored.body.version).toBe(3);
      expect(restored.body.escalation).toEqual({
        when: NEEDS_HUMAN_SAYS_YES,
        expires_in: 3600,
      });
    });

    test('switching an escalating decider to a person answerer is refused with 400', async () => {
      const decider = await escalatingDecider();

      const res = await authenticatedTestClient(userToken)
        .patch(`/api/v1/deciders/${decider}`)
        .send({ answerer: { type: 'person' } });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('a decision of an escalating decider', () => {
    test('when holds, it waits on a person with the machine answer kept, and a person completes it', async () => {
      const decider = await escalatingDecider();
      answerWith({ route: 'billing', needs_human: true });

      let res: { status: number; body: Record<string, unknown> } = {
        status: 0,
        body: {},
      };
      const events = await captureEvents({
        type: 'decisions.pending',
        where: () => {
          return true;
        },
        action: async () => {
          res = await decide(decider);
        },
      });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        status: 'pending',
        answers: null,
        answered_by: null,
        input: INPUT,
        answerer: { type: 'agent', id: agentId },
        escalated_from: {
          answerer: { type: 'agent', id: agentId },
          answers: [
            { type: 'choice', name: 'route', choice: 'billing' },
            { type: 'predicate', name: 'needs_human', probability: 1 },
          ],
          error: null,
        },
      });
      const escalatedFrom = res.body.escalated_from as {
        generation_id: string;
      };
      expect(escalatedFrom.generation_id).toMatch(/^gen_/);
      expect(res.body.expires_at).not.toBeNull();
      expect(
        events.map((event) => {
          return event.resourceId;
        })
      ).toEqual([res.body.id]);

      const answered = await authenticatedTestClient(userToken)
        .post(`/api/v1/decisions/${String(res.body.id)}/answer`)
        .send({
          answers: [
            { name: 'route', choice: 'technical' },
            { name: 'needs_human', probability: 0 },
          ],
        });
      expect(answered.status).toBe(200);
      expect(answered.body.status).toBe('completed');
      expect(answered.body.answers_by_name.route.choice).toBe('technical');
      expect(answered.body.answered_by.type).toBe('user');
      expect(answered.body.escalated_from).toEqual(res.body.escalated_from);
    });

    test('when it does not hold, it completes with the machine answer', async () => {
      const decider = await escalatingDecider();
      answerWith({ route: 'billing', needs_human: false });

      const res = await decide(decider);

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('completed');
      expect(res.body.escalated_from).toBeNull();
      expect(res.body.answers_by_name.route.choice).toBe('billing');
      expect(res.body.answered_by).toEqual({
        type: 'agent',
        id: agentId,
        acts_for: null,
      });
    });

    test('when it cannot be evaluated, it escalates with the evaluation error', async () => {
      const decider = await escalatingDecider({
        escalation: { when: { throw: 'unreadable' } },
      });
      answerWith({ route: 'billing', needs_human: false });

      const res = await decide(decider);

      expect(res.body.status).toBe('pending');
      expect(res.body.escalated_from.error.code).toBe('EXPRESSION_FAILED');
      expect(res.body.escalated_from.answers).toHaveLength(2);
    });

    test('a failed machine escalates without announcing a failure', async () => {
      const decider = await escalatingDecider();
      answerWith('not an answer');

      let res: { body: Record<string, unknown> } = { body: {} };
      const failed = await captureEvents({
        type: 'decisions.failed',
        where: () => {
          return true;
        },
        count: 0,
        settle: true,
        action: async () => {
          res = await decide(decider);
        },
      });

      expect(res.body.status).toBe('pending');
      const escalatedFrom = res.body.escalated_from as {
        answers: unknown;
        error: { code: string };
      };
      expect(escalatedFrom.answers).toBeNull();
      expect(escalatedFrom.error.code).toBeDefined();
      expect(failed).toHaveLength(0);
    });

    test('an interrupted decision escalates', async () => {
      const decider = await escalatingDecider();
      let release = () => {};
      hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      const res = await decide(decider, { wait: false });
      expect(res.body.status).toBe('queued');
      expect(res.body.input).toBe(INPUT);

      const { sweepInterruptedDecisions } =
        await import('src/lib/decisionsScheduler');
      await sweepInterruptedDecisions({
        now: new Date(Date.now() + 24 * 60 * 60 * 1000),
      });
      release();

      const swept = await pollUntil({
        read: () => {
          return authenticatedTestClient(userToken).get(
            `/api/v1/decisions/${res.body.id}`
          );
        },
        done: (read) => {
          return (
            read.body.status !== 'queued' && read.body.status !== 'running'
          );
        },
      });
      expect(swept.body.status).toBe('pending');
      expect(swept.body.escalated_from.error.code).toBe('DECISION_INTERRUPTED');
    });

    test('expires_in is refused for a machine answerer', async () => {
      const decider = await escalatingDecider();

      const res = await decide(decider, { expires_in: 3600 });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });
  });
});
