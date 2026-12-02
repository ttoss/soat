import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { pollUntil } from '../../fixtures/poll';
import { authenticatedTestClient } from '../../testClient';

/**
 * A document event carries its path, and on a move the path it left: a trigger
 * on a folder's path alias fires when a document enters or leaves it, and is
 * delivered only while its policies read the document's current name or path.
 */

type Firing = {
  status: string;
  input: Record<string, unknown> | null;
};

describe('Event triggers on a path alias', () => {
  let adminToken: string;
  let userToken: string;
  let projectId: string;
  let userPolicyId: string;
  let readsReportsId: string;
  let orchestrationId: string;
  let seq = 0;

  const asUser = () => {
    return authenticatedTestClient(userToken);
  };

  const reports = () => {
    return `srn:project/${projectId}/path/reports/**/*`;
  };

  const createPolicy = async (
    statement: Record<string, unknown>[]
  ): Promise<string> => {
    const res = await authenticatedTestClient(adminToken)
      .post('/api/v1/policies')
      .send({ document: { statement } });
    expect(res.status).toBe(201);
    return res.body.id;
  };

  const createTrigger = async (args: {
    policyId?: string;
    eventResources?: string[];
  }): Promise<string> => {
    seq += 1;
    const res = await asUser()
      .post('/api/v1/triggers')
      .send({
        project_id: projectId,
        name: `evtpath-${seq}`,
        type: 'event',
        events: ['documents.updated'],
        target_type: 'orchestration',
        target_id: orchestrationId,
        policy_ids: [args.policyId ?? userPolicyId],
        ...(args.eventResources
          ? { event_resources: args.eventResources }
          : {}),
      });
    expect(res.status).toBe(201);
    return res.body.id;
  };

  const createDocument = async (path: string): Promise<string> => {
    const res = await asUser()
      .post('/api/v1/documents')
      .send({ project_id: projectId, content: 'Quarterly figures.', path });
    expect(res.status).toBe(201);
    return res.body.id;
  };

  const move = async (args: { id: string; path: string }) => {
    const res = await asUser()
      .patch(`/api/v1/documents/${args.id}`)
      .send({ path: args.path });
    expect(res.status).toBe(200);
  };

  const firingsFor = async (args: {
    triggerId: string;
    documentId: string;
  }): Promise<Firing[]> => {
    const res = await asUser().get(
      `/api/v1/trigger-firings?trigger_id=${args.triggerId}&limit=100`
    );
    expect(res.status).toBe(200);
    return (res.body.data as Firing[]).filter((firing) => {
      return firing.input?.resource_id === args.documentId;
    });
  };

  /** Dispatch is fire-and-forget off the bus, so poll the firings. */
  const waitForFirings = (args: {
    triggerId: string;
    documentId: string;
    count: number;
  }): Promise<Firing[]> => {
    return pollUntil({
      read: async () => {
        return (await firingsFor(args)).filter((firing) => {
          return firing.status === 'completed' || firing.status === 'failed';
        });
      },
      done: (settled) => {
        return settled.length >= args.count;
      },
    });
  };

  const folder = (name: string) => {
    seq += 1;
    return `/${name}-${seq}`;
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'evtpath',
      policyActions: [
        'triggers:*',
        'orchestrations:*',
        'documents:*',
        'files:*',
      ],
    });
    adminToken = setup.adminToken;
    userToken = setup.userToken;
    projectId = setup.projectId;
    userPolicyId = setup.policyId!;

    const orchestration = await asUser()
      .post('/api/v1/orchestrations')
      .send({
        project_id: projectId,
        name: 'evtpath-inert',
        nodes: [{ id: 'noop', type: 'transform', expression: 42 }],
        edges: [],
      });
    expect(orchestration.status).toBe(201);
    orchestrationId = orchestration.body.id;

    readsReportsId = await createPolicy([
      { effect: 'Allow', action: ['orchestrations:StartRun'] },
      {
        effect: 'Allow',
        action: ['documents:GetDocument'],
        resource: [`srn:project/${projectId}/path/reports/**/*`],
      },
    ]);
  }, 60_000);

  test('fires when a document enters /reports/', async () => {
    const triggerId = await createTrigger({ eventResources: [reports()] });
    const from = `${folder('drafts')}/enter.txt`;
    const to = `/reports${folder('q')}/enter.txt`;
    const documentId = await createDocument(from);

    await move({ id: documentId, path: to });

    const [firing] = await waitForFirings({ triggerId, documentId, count: 1 });
    expect(firing.status).toBe('completed');
    expect(firing.input).toMatchObject({
      event: 'documents.updated',
      srn: `srn:project/${projectId}/document/${documentId}`,
      path: to,
      previous_path: from,
    });
  });

  test('fires when a document leaves /reports/', async () => {
    const triggerId = await createTrigger({ eventResources: [reports()] });
    const from = `/reports${folder('q')}/leave.txt`;
    const to = `${folder('archive')}/leave.txt`;
    const documentId = await createDocument(from);

    await move({ id: documentId, path: to });

    const [firing] = await waitForFirings({ triggerId, documentId, count: 1 });
    expect(firing.input).toMatchObject({ path: to, previous_path: from });
  });

  test('a move between other folders does not fire it', async () => {
    const narrow = await createTrigger({ eventResources: [reports()] });
    const witness = await createTrigger({});
    const documentId = await createDocument(`${folder('drafts')}/other.txt`);

    await move({ id: documentId, path: `${folder('archive')}/other.txt` });

    await waitForFirings({ triggerId: witness, documentId, count: 1 });
    expect(await firingsFor({ triggerId: narrow, documentId })).toEqual([]);
  });

  test('is delivered only while its policies read the current path', async () => {
    const narrow = await createTrigger({
      policyId: readsReportsId,
      eventResources: [reports()],
    });
    const witness = await createTrigger({});
    const documentId = await createDocument(`${folder('drafts')}/read.txt`);
    const inside = `/reports${folder('q')}/read.txt`;

    await move({ id: documentId, path: inside });
    await move({ id: documentId, path: `${folder('archive')}/read.txt` });

    await waitForFirings({ triggerId: witness, documentId, count: 2 });
    const firings = await waitForFirings({
      triggerId: narrow,
      documentId,
      count: 1,
    });
    expect(
      firings.map((firing) => {
        return firing.input?.path;
      })
    ).toEqual([inside]);
  });
});
