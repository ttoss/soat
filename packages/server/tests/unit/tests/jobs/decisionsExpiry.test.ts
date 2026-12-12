import { sweepExpiredTraceContent } from 'src/lib/contentRetention';
import { sweepExpiredDecisions } from 'src/lib/decisionsScheduler';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { captureEvents } from '../../fixtures/eventCapture';
import { authenticatedTestClient } from '../../testClient';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The sweeps that settle what a person was asked, driven as the scheduler
 * tick (unit tests never import `server.ts`): a `pending` decision past
 * `expires_at` settles `expired`, and the retention sweep purges its input.
 */
describe('decisions waiting on a person', () => {
  let adminToken: string;
  let projectId: string;
  let deciderId: string;

  const read = (decisionId: string) => {
    return authenticatedTestClient(adminToken).get(
      `/api/v1/decisions/${decisionId}`
    );
  };

  const askPending = async (): Promise<string> => {
    const res = await authenticatedTestClient(adminToken)
      .post(`/api/v1/deciders/${deciderId}/decisions`)
      .send({ input: 'Approve this refund?', expires_in: 60 });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('pending');
    return res.body.id as string;
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'decisionsexpiry',
      policyActions: [],
    });
    adminToken = setup.adminToken;
    projectId = setup.projectId;
    const decider = await authenticatedTestClient(adminToken)
      .post('/api/v1/deciders')
      .send({
        project_id: projectId,
        name: 'refund-review',
        answerer: { type: 'person' },
        questions: [
          {
            type: 'predicate',
            name: 'approve',
            instructions: 'Approve the refund?',
          },
        ],
      });
    expect(decider.status).toBe(201);
    deciderId = decider.body.id;
  });

  test('a pending decision past expires_at settles expired, announced, and cannot be answered', async () => {
    const decisionId = await askPending();

    const events = await captureEvents({
      type: 'decisions.expired',
      where: (event) => {
        return event.resourceId === decisionId;
      },
      action: () => {
        return sweepExpiredDecisions({ now: new Date(Date.now() + DAY_MS) });
      },
    });

    expect(events).toHaveLength(1);
    expect((await read(decisionId)).body.status).toBe('expired');
    const answered = await authenticatedTestClient(adminToken)
      .post(`/api/v1/decisions/${decisionId}/answer`)
      .send({ answers: [{ name: 'approve', probability: 1 }] });
    expect(answered.status).toBe(409);
    expect(answered.body.error.code).toBe('DECISION_EXPIRED');
  });

  test('a decision inside its window is left pending', async () => {
    const decisionId = await askPending();

    await sweepExpiredDecisions({ now: new Date() });

    expect((await read(decisionId)).body.status).toBe('pending');
  });

  test('the retention sweep purges the stored input past the project window', async () => {
    const decisionId = await askPending();
    const patched = await authenticatedTestClient(adminToken)
      .patch(`/api/v1/projects/${projectId}`)
      .send({ trace_content_retention_days: 1 });
    expect(patched.status).toBe(200);

    await sweepExpiredTraceContent({ now: new Date(Date.now() + 2 * DAY_MS) });

    const after = await read(decisionId);
    expect(after.body.input).toBeNull();
    expect(after.body.status).toBe('pending');
  });
});
