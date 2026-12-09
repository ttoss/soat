import { setupProjectWithUsers, testGrant } from '../../fixtures/bootstrap';
import { createPlaybookCase } from '../../fixtures/playbookCase';
import { authenticatedTestClient, testClient } from '../../testClient';

/**
 * A search over a playbook's knowledge: the definition's, and with `node_id`
 * that node's merged over it, from the case's version or the playbook's.
 */
const input = (name: string) => {
  return {
    name,
    schema: { type: 'string' },
    required: true,
    source: 'manual',
  };
};

const definition = (args: { regimePaths: string[] }) => {
  return {
    knowledge: { document_paths: ['/handbook/'] },
    nodes: [
      {
        id: 'regime',
        title: 'Regime',
        kind: 'collect',
        knowledge: { document_paths: args.regimePaths },
        inputs: [input('regime')],
      },
      {
        id: 'margin',
        title: 'Margin',
        kind: 'collect',
        final: true,
        knowledge: { document_paths: ['/margins/'] },
        inputs: [input('margin')],
      },
    ],
  };
};

describe('Playbook knowledge search', () => {
  let adminToken: string;
  let userToken: string;
  let noPermToken: string;
  let projectId: string;
  let handbookId: string;
  let regimeId: string;
  let regimeV2Id: string;
  let marginId: string;
  let secretId: string;
  let seq = 0;

  const asAdmin = () => {
    return authenticatedTestClient(adminToken);
  };

  const create = async (path: string, body: Record<string, unknown>) => {
    const res = await asAdmin()
      .post(path)
      .send({ project_id: projectId, ...body });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const createPlaybook = async (args: {
    regimePaths?: string[];
    policyIds?: string[];
  }) => {
    seq += 1;
    const res = await asAdmin()
      .post('/api/v1/playbooks')
      .send({
        project_id: projectId,
        policy_ids: args.policyIds ?? (await testGrant({ token: adminToken })),
        name: `knowledge-search-${seq}`,
        definition: definition({
          regimePaths: args.regimePaths ?? ['/regimes/'],
        }),
      });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const newCase = async (playbookId: string) => {
    const res = await createPlaybookCase({
      client: asAdmin(),
      playbookId,
      body: { subject: `client-${seq}` },
    });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const documentIds = (body: { results: { document_id?: string }[] }) => {
    return body.results
      .map((result) => {
        return result.document_id;
      })
      .sort();
  };

  const searchCase = (args: {
    caseId: string;
    body?: object;
    token?: string;
  }) => {
    return authenticatedTestClient(args.token ?? userToken)
      .post(`/api/v1/playbook-cases/${args.caseId}/knowledge/search`)
      .send(args.body ?? {});
  };

  const searchPlaybook = (args: {
    playbookId: string;
    body?: object;
    token?: string;
  }) => {
    return authenticatedTestClient(args.token ?? userToken)
      .post(`/api/v1/playbooks/${args.playbookId}/knowledge/search`)
      .send(args.body ?? {});
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'playbookknowledgesearch',
      policyActions: [
        'playbooks:SearchPlaybookCaseKnowledge',
        'playbooks:SearchPlaybookKnowledge',
        'knowledge:SearchKnowledge',
      ],
    });
    adminToken = setup.adminToken;
    userToken = setup.userToken;
    noPermToken = setup.noPermToken!;
    projectId = setup.projectId;

    handbookId = await create('/api/v1/documents', {
      content: 'Prices are set per regime.',
      path: '/handbook/pricing.md',
    });
    regimeId = await create('/api/v1/documents', {
      content: 'The simplified regime caps revenue.',
      path: '/regimes/simples.md',
    });
    regimeV2Id = await create('/api/v1/documents', {
      content: 'The presumed-profit regime taxes a share of revenue.',
      path: '/regimes-v2/presumido.md',
    });
    marginId = await create('/api/v1/documents', {
      content: 'Margins are quoted before tax.',
      path: '/margins/before-tax.md',
    });
    secretId = await create('/api/v1/documents', {
      content: 'The margin target is confidential.',
      path: '/secret/target.md',
    });
  });

  describe('POST /api/v1/playbook-cases/{case_id}/knowledge/search', () => {
    test("retrieves the playbook's and the node's knowledge, not a sibling's", async () => {
      const caseId = await newCase(await createPlaybook({}));

      const res = await searchCase({ caseId, body: { node_id: 'regime' } });

      expect(res.status).toBe(200);
      expect(res.body).toEqual(
        expect.objectContaining({
          case_id: caseId,
          node_id: 'regime',
          playbook_version: 1,
        })
      );
      expect(documentIds(res.body)).toEqual([handbookId, regimeId].sort());
      expect(documentIds(res.body)).not.toContain(marginId);
    });

    test("without node_id, retrieves only the playbook's knowledge", async () => {
      const caseId = await newCase(await createPlaybook({}));

      const res = await searchCase({ caseId });

      expect(res.status).toBe(200);
      expect(res.body.node_id).toBeNull();
      expect(documentIds(res.body)).toEqual([handbookId]);
    });

    test("reads the case's version after the playbook changes", async () => {
      const playbookId = await createPlaybook({});
      const caseId = await newCase(playbookId);
      const updated = await asAdmin()
        .patch(`/api/v1/playbooks/${playbookId}`)
        .send({ definition: definition({ regimePaths: ['/regimes-v2/'] }) });
      expect(updated.status).toBe(200);

      const res = await searchCase({ caseId, body: { node_id: 'regime' } });

      expect(res.body.playbook_version).toBe(1);
      expect(documentIds(res.body)).toEqual([handbookId, regimeId].sort());
    });

    test('leaves out a source the caller may not search', async () => {
      const caseId = await newCase(
        await createPlaybook({ regimePaths: ['/regimes/', '/secret/'] })
      );
      const policyId = await create('/api/v1/policies', {
        document: {
          statement: [
            {
              effect: 'Allow',
              action: [
                'playbooks:SearchPlaybookCaseKnowledge',
                'knowledge:SearchKnowledge',
              ],
            },
            {
              effect: 'Deny',
              action: ['knowledge:SearchKnowledge'],
              resource: [`srn:project/${projectId}/path/secret/*`],
            },
          ],
        },
      });
      const key = await asAdmin()
        .post('/api/v1/api-keys')
        .send({
          project_id: projectId,
          name: 'no-secret',
          policy_ids: [policyId],
        });
      expect(key.status).toBe(201);

      const res = await searchCase({
        caseId,
        body: { node_id: 'regime' },
        token: key.body.key,
      });

      expect(res.status).toBe(200);
      expect(documentIds(res.body)).toEqual([handbookId, regimeId].sort());
      expect(documentIds(res.body)).not.toContain(secretId);
    });

    test('applies the limit the body names', async () => {
      const caseId = await newCase(await createPlaybook({}));

      const res = await searchCase({
        caseId,
        body: { node_id: 'regime', limit: 1 },
      });

      expect(res.status).toBe(200);
      expect(res.body.results).toHaveLength(1);
    });

    test('ranks a query within the declared sources', async () => {
      const caseId = await newCase(await createPlaybook({}));

      const res = await searchCase({
        caseId,
        token: adminToken,
        body: { node_id: 'regime', query: 'simplified regime' },
      });

      expect(res.status).toBe(200);
      expect(res.body.results.length).toBeGreaterThan(0);
      for (const id of documentIds(res.body)) {
        expect([handbookId, regimeId]).toContain(id);
      }
    });

    test('returns 403 for a query from a caller who may not spend on embeddings', async () => {
      const caseId = await newCase(await createPlaybook({}));

      const res = await searchCase({
        caseId,
        body: { node_id: 'regime', query: 'simplified regime' },
      });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    test('refuses a source the body names', async () => {
      const caseId = await newCase(await createPlaybook({}));

      const res = await searchCase({
        caseId,
        body: { document_paths: ['/secret/'] },
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test("returns 400 for a node the case's version lacks", async () => {
      const caseId = await newCase(await createPlaybook({}));

      const res = await searchCase({ caseId, body: { node_id: 'nope' } });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('returns 401 without a token', async () => {
      const caseId = await newCase(await createPlaybook({}));

      const res = await testClient
        .post(`/api/v1/playbook-cases/${caseId}/knowledge/search`)
        .send({});

      expect(res.status).toBe(401);
    });

    test('returns 404 to a caller who may not search the case', async () => {
      const caseId = await newCase(await createPlaybook({}));

      const res = await searchCase({ caseId, token: noPermToken });

      expect(res.status).toBe(404);
    });
  });

  describe('POST /api/v1/playbooks/{playbook_id}/knowledge/search', () => {
    test("retrieves the current version's playbook and node knowledge", async () => {
      const playbookId = await createPlaybook({});
      const updated = await asAdmin()
        .patch(`/api/v1/playbooks/${playbookId}`)
        .send({ definition: definition({ regimePaths: ['/regimes-v2/'] }) });
      expect(updated.status).toBe(200);

      const res = await searchPlaybook({
        playbookId,
        body: { node_id: 'regime' },
      });

      expect(res.status).toBe(200);
      expect(res.body).toEqual(
        expect.objectContaining({
          playbook_id: playbookId,
          node_id: 'regime',
          playbook_version: 2,
        })
      );
      expect(documentIds(res.body)).toEqual([handbookId, regimeV2Id].sort());
    });

    test('reads the version the body names', async () => {
      const playbookId = await createPlaybook({});
      await asAdmin()
        .patch(`/api/v1/playbooks/${playbookId}`)
        .send({ definition: definition({ regimePaths: ['/regimes-v2/'] }) });

      const res = await searchPlaybook({
        playbookId,
        body: { node_id: 'regime', version: 1 },
      });

      expect(res.status).toBe(200);
      expect(res.body.playbook_version).toBe(1);
      expect(documentIds(res.body)).toEqual([handbookId, regimeId].sort());
    });

    test('returns 404 for a version the playbook lacks', async () => {
      const playbookId = await createPlaybook({});

      const res = await searchPlaybook({ playbookId, body: { version: 9 } });

      expect(res.status).toBe(404);
    });

    test('returns 400 for a node the version lacks', async () => {
      const playbookId = await createPlaybook({});

      const res = await searchPlaybook({
        playbookId,
        body: { node_id: 'nope' },
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('returns 401 without a token', async () => {
      const playbookId = await createPlaybook({});

      const res = await testClient
        .post(`/api/v1/playbooks/${playbookId}/knowledge/search`)
        .send({});

      expect(res.status).toBe(401);
    });

    test('returns 404 to a caller who may not search the playbook', async () => {
      const playbookId = await createPlaybook({});

      const res = await searchPlaybook({ playbookId, token: noPermToken });

      expect(res.status).toBe(404);
    });
  });
});
