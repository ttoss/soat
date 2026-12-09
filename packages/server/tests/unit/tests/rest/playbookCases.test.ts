import { setupProjectWithUsers, testGrant } from '../../fixtures/bootstrap';
import { createPlaybookCase } from '../../fixtures/playbookCase';
import { createPlaybookTool } from '../../fixtures/playbookExecutors';
import { authenticatedTestClient, testClient } from '../../testClient';

const CASE_ACTIONS = [
  'playbooks:CreatePlaybookCase',
  'playbooks:ListPlaybookCases',
  'playbooks:GetPlaybookCase',
  'playbooks:DeletePlaybookCase',
  'playbooks:WritePlaybookCaseInputs',
  'playbooks:GetPlaybookCaseMissing',
  'playbooks:ListPlaybookCaseEntries',
];

/**
 * Revenue and the CNAE are filled by a person; pricing reads the revenue and
 * may read a competitor's price.
 */
const definitionOf = (toolId: string) => {
  return {
    nodes: [
      {
        id: 'revenue',
        title: 'Annual revenue',
        kind: 'collect',
        inputs: [
          {
            name: 'annual_revenue',
            schema: { type: 'number', minimum: 0 },
            required: true,
            description: 'Gross revenue over the last twelve months, in BRL',
            source: 'manual',
          },
        ],
      },
      {
        id: 'activity',
        title: 'Activity',
        kind: 'collect',
        inputs: [
          {
            name: 'cnae',
            schema: { type: 'string', pattern: '^\\d{7}$' },
            required: true,
            source: 'manual',
          },
        ],
      },
      {
        id: 'pricing',
        title: 'Pricing',
        kind: 'execute',
        final: true,
        inputs: [
          {
            name: 'revenue',
            schema: { type: 'number' },
            required: true,
            source: { node_id: 'revenue', field: 'output.annual_revenue' },
          },
          {
            name: 'margin',
            schema: { type: 'number' },
            required: true,
            source: 'manual',
          },
          {
            name: 'competitor_price',
            schema: { type: 'number' },
            required: false,
            description: 'What a competitor charges, in BRL',
            source: 'manual',
          },
        ],
        executor: { type: 'tool', id: toolId },
      },
    ],
  };
};

describe('Playbook cases', () => {
  let DEFINITION: ReturnType<typeof definitionOf>;
  let adminToken: string;
  let userToken: string;
  let projectId: string;
  let noPermToken: string;
  let playbookId: string;
  let toolId: string;
  let seq = 0;

  const newCase = async (token = adminToken) => {
    seq += 1;
    const res = await createPlaybookCase({
      client: authenticatedTestClient(token),
      playbookId,
      body: { subject: `client-${seq}` },
    });
    expect(res.status).toBe(201);
    return res.body as { id: string };
  };

  const writeInputs = (
    caseId: string,
    inputs: Record<string, unknown>[],
    token = userToken
  ) => {
    return authenticatedTestClient(token)
      .post(`/api/v1/playbook-cases/${caseId}/inputs`)
      .send({ inputs });
  };

  const nodeOf = (body: { nodes: { id: string }[] }, key: string) => {
    return body.nodes.find((node) => {
      return node.id === key;
    }) as Record<string, unknown>;
  };

  // These tests are about input writes: with the worker off the cascade only
  // queues executions, so every revision below is an input's.
  beforeAll(() => {
    process.env.PLAYBOOK_WORKER_DISABLED = 'true';
  });

  afterAll(() => {
    delete process.env.PLAYBOOK_WORKER_DISABLED;
  });

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'playbookcases',
      policyActions: CASE_ACTIONS,
    });
    adminToken = setup.adminToken;
    userToken = setup.userToken;
    projectId = setup.projectId;
    noPermToken = setup.noPermToken!;
    toolId = await createPlaybookTool({
      token: adminToken,
      projectId,
      name: 'pricing-tool',
    });
    DEFINITION = definitionOf(toolId);

    const playbook = await authenticatedTestClient(adminToken)
      .post('/api/v1/playbooks')
      .send({
        policy_ids: await testGrant({ token: adminToken }),
        project_id: projectId,
        name: 'client-pricing',
        definition: DEFINITION,
      });
    expect(playbook.status).toBe(201);
    playbookId = playbook.body.id;
  });

  describe('POST /api/v1/playbooks/{playbook_id}/cases', () => {
    test('creates a case pinned to the current version', async () => {
      const res = await createPlaybookCase({
        client: authenticatedTestClient(userToken),
        playbookId,
        body: { subject: 'ACME Ltda' },
      });

      expect(res.status).toBe(201);
      expect(res.body.id).toMatch(/^pbk_case_/);
      expect(res.body.playbook_id).toBe(playbookId);
      expect(res.body.playbook_version).toBe(1);
      expect(res.body.revision).toBe(0);
      expect(nodeOf(res.body, 'revenue').state).toBe('blocked');
      expect(nodeOf(res.body, 'revenue').missing).toEqual(['annual_revenue']);
      expect(nodeOf(res.body, 'pricing').state).toBe('blocked');
      expect(nodeOf(res.body, 'pricing').blocked_by).toEqual(['revenue']);
    });

    test('returns 401 without a token', async () => {
      const res = await createPlaybookCase({
        client: testClient,
        playbookId,
        body: { subject: 'x' },
      });
      expect(res.status).toBe(401);
    });

    test('returns 404 to a caller without permission', async () => {
      const res = await createPlaybookCase({
        client: authenticatedTestClient(noPermToken),
        playbookId,
        body: { subject: 'x' },
      });
      expect(res.status).toBe(404);
    });

    test('returns 400 without a subject', async () => {
      const res = await createPlaybookCase({
        client: authenticatedTestClient(userToken),
        playbookId,
        body: {},
      });
      expect(res.status).toBe(400);
    });

    test('returns 400 for a blank subject', async () => {
      const res = await createPlaybookCase({
        client: authenticatedTestClient(userToken),
        playbookId,
        body: { subject: '   ' },
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('POST /api/v1/playbook-cases/{case_id}/inputs', () => {
    test('writes a batch and advances the revision', async () => {
      const playbookCase = await newCase();
      const res = await writeInputs(playbookCase.id, [
        {
          node_id: 'revenue',
          name: 'annual_revenue',
          value: 4_000_000,
          expected_revision: null,
        },
        {
          node_id: 'activity',
          name: 'cnae',
          value: '6201501',
          expected_revision: null,
        },
      ]);

      expect(res.status).toBe(200);
      expect(res.body.revision).toBe(2);
      const revenue = nodeOf(res.body, 'revenue');
      expect(revenue.missing).toEqual([]);
      expect(revenue.inputs).toEqual([
        { name: 'annual_revenue', value: 4_000_000, revision: 1 },
      ]);
    });

    test('refuses the whole batch when a field moved on', async () => {
      const playbookCase = await newCase();
      await writeInputs(playbookCase.id, [
        {
          node_id: 'revenue',
          name: 'annual_revenue',
          value: 1,
          expected_revision: null,
        },
      ]);

      const res = await writeInputs(playbookCase.id, [
        {
          node_id: 'activity',
          name: 'cnae',
          value: '6201501',
          expected_revision: null,
        },
        {
          node_id: 'revenue',
          name: 'annual_revenue',
          value: 2,
          expected_revision: null,
        },
      ]);

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('PLAYBOOK_INPUT_CONFLICT');
      expect(res.body.error.meta.conflicts).toEqual([
        {
          node_id: 'revenue',
          input: 'annual_revenue',
          expected_revision: null,
          current_revision: 1,
        },
      ]);

      const read = await authenticatedTestClient(userToken).get(
        `/api/v1/playbook-cases/${playbookCase.id}`
      );
      expect(read.body.revision).toBe(1);
      expect(nodeOf(read.body, 'activity').missing).toEqual(['cnae']);
    });

    test('writes no revision for a value equal to the current one', async () => {
      const playbookCase = await newCase();
      const write = (expected: number | null) => {
        return writeInputs(playbookCase.id, [
          {
            node_id: 'revenue',
            name: 'annual_revenue',
            value: 10,
            expected_revision: expected,
          },
        ]);
      };
      await write(null);
      const res = await write(1);
      expect(res.status).toBe(200);
      expect(res.body.revision).toBe(1);
    });

    describe('acting only on what was read', () => {
      const actOn = (caseId: string, readRevision: number) => {
        return writeInputs(caseId, [
          {
            node_id: 'revenue',
            name: 'annual_revenue',
            value: 10,
            expected_revision: readRevision,
          },
          {
            node_id: 'activity',
            name: 'cnae',
            value: '6201501',
            expected_revision: null,
          },
        ]);
      };

      const setRevenue = async (
        caseId: string,
        value: number,
        expected: number | null
      ) => {
        const res = await writeInputs(caseId, [
          {
            node_id: 'revenue',
            name: 'annual_revenue',
            value,
            expected_revision: expected,
          },
        ]);
        expect(res.status).toBe(200);
      };

      test('refuses the batch when an unchanged field moved since it was read', async () => {
        const playbookCase = await newCase();
        await setRevenue(playbookCase.id, 10, null);
        await setRevenue(playbookCase.id, 20, 1);
        await setRevenue(playbookCase.id, 10, 2);

        const res = await actOn(playbookCase.id, 1);

        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('PLAYBOOK_INPUT_CONFLICT');
        expect(res.body.error.meta.conflicts).toEqual([
          {
            node_id: 'revenue',
            input: 'annual_revenue',
            expected_revision: 1,
            current_revision: 3,
          },
        ]);
        const entries = await authenticatedTestClient(userToken).get(
          `/api/v1/playbook-cases/${playbookCase.id}/entries`
        );
        expect(
          entries.body.data.map((entry: { revision: number }) => {
            return entry.revision;
          })
        ).toEqual([3, 2, 1]);
        const read = await authenticatedTestClient(userToken).get(
          `/api/v1/playbook-cases/${playbookCase.id}`
        );
        expect(read.body.revision).toBe(3);
        expect(nodeOf(read.body, 'activity').state).toBe('blocked');
      });

      test('writes only the new input at the revision read, and queues its node', async () => {
        const playbookCase = await newCase();
        await setRevenue(playbookCase.id, 10, null);

        const res = await actOn(playbookCase.id, 1);

        expect(res.status).toBe(200);
        expect(res.body.revision).toBe(2);
        expect(nodeOf(res.body, 'revenue').inputs).toEqual([
          { name: 'annual_revenue', value: 10, revision: 1 },
        ]);
        const entries = await authenticatedTestClient(userToken).get(
          `/api/v1/playbook-cases/${playbookCase.id}/entries`
        );
        expect(
          entries.body.data.map(
            (entry: { revision: number; node_id: string }) => {
              return [entry.revision, entry.node_id];
            }
          )
        ).toEqual([
          [2, 'activity'],
          [1, 'revenue'],
        ]);
        const executions = await authenticatedTestClient(adminToken).get(
          `/api/v1/playbook-cases/${playbookCase.id}/executions`
        );
        expect(executions.status).toBe(200);
        expect(
          executions.body.data
            .filter((execution: { node_id: string }) => {
              return execution.node_id === 'activity';
            })
            .map((execution: { status: string }) => {
              return execution.status;
            })
        ).toEqual(['queued']);
      });
    });

    test('returns 400 for a value its schema refuses', async () => {
      const playbookCase = await newCase();
      const res = await writeInputs(playbookCase.id, [
        {
          node_id: 'activity',
          name: 'cnae',
          value: '62-01',
          expected_revision: null,
        },
      ]);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PLAYBOOK_INPUT_INVALID');
      expect(res.body.error.meta).toEqual({
        node_id: 'activity',
        input: 'cnae',
      });
    });

    test('returns 400 for an input that reads another node', async () => {
      const playbookCase = await newCase();
      const res = await writeInputs(playbookCase.id, [
        {
          node_id: 'pricing',
          name: 'revenue',
          value: 1,
          expected_revision: null,
        },
      ]);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PLAYBOOK_INPUT_INVALID');
    });

    test.each([
      ['an empty batch', []],
      [
        'more than 100 writes',
        Array.from({ length: 101 }, () => {
          return { node_id: 'revenue', name: 'annual_revenue', value: 1 };
        }),
      ],
      [
        'a write with no value',
        [{ node_id: 'revenue', name: 'annual_revenue' }],
      ],
      [
        'a fractional expected_revision',
        [
          {
            node_id: 'revenue',
            name: 'annual_revenue',
            value: 1,
            expected_revision: 1.5,
          },
        ],
      ],
    ])('returns 400 for %s', async (_label, inputs) => {
      const playbookCase = await newCase();
      const res = await writeInputs(playbookCase.id, inputs);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('returns 400 for a field written twice in one call', async () => {
      const playbookCase = await newCase();
      const write = {
        node_id: 'revenue',
        name: 'annual_revenue',
        value: 1,
        expected_revision: null,
      };
      const res = await writeInputs(playbookCase.id, [write, write]);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PLAYBOOK_INPUT_INVALID');
    });

    test('returns 400 for an input the version does not declare', async () => {
      const playbookCase = await newCase();
      const res = await writeInputs(playbookCase.id, [
        { node_id: 'revenue', name: 'nope', value: 1, expected_revision: null },
      ]);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PLAYBOOK_INPUT_INVALID');
    });

    test('returns 401 without a token', async () => {
      const playbookCase = await newCase();
      const res = await testClient
        .post(`/api/v1/playbook-cases/${playbookCase.id}/inputs`)
        .send({ inputs: [] });
      expect(res.status).toBe(401);
    });

    test('returns 404 to a caller without permission', async () => {
      const playbookCase = await newCase();
      const res = await writeInputs(
        playbookCase.id,
        [
          {
            node_id: 'revenue',
            name: 'annual_revenue',
            value: 1,
            expected_revision: null,
          },
        ],
        noPermToken
      );
      expect(res.status).toBe(404);
    });
  });

  describe('GET /api/v1/playbook-cases/{case_id}/missing', () => {
    test('lists the manual inputs still to fill, by wave', async () => {
      const playbookCase = await newCase();
      await writeInputs(playbookCase.id, [
        {
          node_id: 'revenue',
          name: 'annual_revenue',
          value: 1,
          expected_revision: null,
        },
      ]);

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/playbook-cases/${playbookCase.id}/missing?node_id=pricing`
      );

      expect(res.status).toBe(200);
      expect(res.body.node_id).toBe('pricing');
      expect(res.body.waves).toEqual([
        [
          {
            case_id: playbookCase.id,
            node_id: 'pricing',
            input: 'margin',
            schema: { type: 'number' },
            required: true,
          },
          {
            case_id: playbookCase.id,
            node_id: 'pricing',
            input: 'competitor_price',
            schema: { type: 'number' },
            description: 'What a competitor charges, in BRL',
            required: false,
          },
        ],
      ]);
    });

    test('keeps an unset optional input once every required one is set', async () => {
      const playbookCase = await newCase();
      await writeInputs(playbookCase.id, [
        {
          node_id: 'revenue',
          name: 'annual_revenue',
          value: 1,
          expected_revision: null,
        },
        {
          node_id: 'pricing',
          name: 'margin',
          value: 0.2,
          expected_revision: null,
        },
      ]);

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/playbook-cases/${playbookCase.id}/missing?node_id=pricing`
      );

      expect(res.status).toBe(200);
      expect(res.body.waves).toEqual([
        [
          expect.objectContaining({
            input: 'competitor_price',
            required: false,
          }),
        ],
      ]);
    });

    test('drops an optional input once it is set', async () => {
      const playbookCase = await newCase();
      await writeInputs(playbookCase.id, [
        {
          node_id: 'pricing',
          name: 'competitor_price',
          value: 80,
          expected_revision: null,
        },
      ]);

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/playbook-cases/${playbookCase.id}/missing?node_id=pricing`
      );

      expect(res.status).toBe(200);
      expect(res.body.waves).toEqual([
        [expect.objectContaining({ input: 'annual_revenue', required: true })],
        [expect.objectContaining({ input: 'margin', required: true })],
      ]);
    });

    test('without node_id, lists what every final node still needs', async () => {
      const definition = definitionOf(toolId);
      const twoFinals = {
        nodes: [
          ...definition.nodes,
          {
            id: 'registration',
            title: 'Registration',
            kind: 'execute',
            final: true,
            inputs: [
              {
                name: 'cnae',
                schema: { type: 'string' },
                required: true,
                source: { node_id: 'activity', field: 'input.cnae' },
              },
            ],
            executor: { type: 'tool', id: toolId },
          },
        ],
      };
      const playbook = await authenticatedTestClient(adminToken)
        .post('/api/v1/playbooks')
        .send({
          policy_ids: await testGrant({ token: adminToken }),
          project_id: projectId,
          name: 'two-finals',
          definition: twoFinals,
        });
      expect(playbook.status).toBe(201);
      const created = await createPlaybookCase({
        client: authenticatedTestClient(adminToken),
        playbookId: playbook.body.id,
        body: { subject: 'two-finals' },
      });
      expect(created.status).toBe(201);

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/playbook-cases/${created.body.id}/missing`
      );

      expect(res.status).toBe(200);
      expect(res.body.case_id).toBe(created.body.id);
      expect(res.body.nodes).toEqual([
        {
          node_id: 'pricing',
          waves: [
            [expect.objectContaining({ input: 'annual_revenue' })],
            [
              expect.objectContaining({ input: 'margin' }),
              expect.objectContaining({ input: 'competitor_price' }),
            ],
          ],
          instructions: [],
        },
        {
          node_id: 'registration',
          waves: [
            [
              expect.objectContaining({
                case_id: created.body.id,
                node_id: 'activity',
                input: 'cnae',
              }),
            ],
          ],
          instructions: [],
        },
      ]);
    });

    test('returns 400 for a node the version does not declare', async () => {
      const playbookCase = await newCase();
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/playbook-cases/${playbookCase.id}/missing?node_id=nope`
      );
      expect(res.status).toBe(400);
    });

    test('returns 404 to a caller without permission', async () => {
      const playbookCase = await newCase();
      const res = await authenticatedTestClient(noPermToken).get(
        `/api/v1/playbook-cases/${playbookCase.id}/missing?node_id=pricing`
      );
      expect(res.status).toBe(404);
    });
  });

  describe('GET /api/v1/playbook-cases/{case_id}/entries', () => {
    test('lists every value written, newest first', async () => {
      const playbookCase = await newCase();
      await writeInputs(playbookCase.id, [
        {
          node_id: 'revenue',
          name: 'annual_revenue',
          value: 1,
          expected_revision: null,
        },
      ]);
      await writeInputs(playbookCase.id, [
        {
          node_id: 'revenue',
          name: 'annual_revenue',
          value: 2,
          expected_revision: 1,
        },
      ]);

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/playbook-cases/${playbookCase.id}/entries?node_id=revenue`
      );
      expect(res.status).toBe(200);
      expect(
        res.body.data.map((entry: { revision: number; value: number }) => {
          return [entry.revision, entry.value];
        })
      ).toEqual([
        [2, 2],
        [1, 1],
      ]);
      expect(res.body.data[0].id).toMatch(/^pbk_ent_/);
      expect(res.body.data[0].kind).toBe('input');
      expect(res.body.data[0].input).toBe('annual_revenue');
    });

    test('lists every node without a filter', async () => {
      const playbookCase = await newCase();
      await writeInputs(playbookCase.id, [
        {
          node_id: 'revenue',
          name: 'annual_revenue',
          value: 1,
          expected_revision: null,
        },
        {
          node_id: 'activity',
          name: 'cnae',
          value: '6201501',
          expected_revision: null,
        },
      ]);

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/playbook-cases/${playbookCase.id}/entries`
      );
      expect(res.status).toBe(200);
      expect(
        res.body.data.map((entry: { node_id: string; value: unknown }) => {
          return [entry.node_id, entry.value];
        })
      ).toEqual([
        ['activity', '6201501'],
        ['revenue', 1],
      ]);
    });

    test('returns 404 to a caller without permission', async () => {
      const playbookCase = await newCase();
      const res = await authenticatedTestClient(noPermToken).get(
        `/api/v1/playbook-cases/${playbookCase.id}/entries`
      );
      expect(res.status).toBe(404);
    });
  });

  describe('GET /api/v1/playbook-cases', () => {
    test('lists a playbook cases', async () => {
      const playbookCase = await newCase();
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/playbook-cases?project_id=${projectId}&playbook_id=${playbookId}`
      );
      expect(res.status).toBe(200);
      const ids = res.body.data.map((row: { id: string }) => {
        return row.id;
      });
      expect(ids).toContain(playbookCase.id);
      expect(res.body.data[0].nodes).toBeUndefined();
    });

    test('lists every case an admin reaches without a filter', async () => {
      const playbookCase = await newCase();
      const res = await authenticatedTestClient(adminToken).get(
        '/api/v1/playbook-cases?limit=100'
      );
      expect(res.status).toBe(200);
      const ids = res.body.data.map((row: { id: string }) => {
        return row.id;
      });
      expect(ids).toContain(playbookCase.id);
    });

    test('an unknown playbook filters to nothing', async () => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/playbook-cases?project_id=${projectId}&playbook_id=pbk_doesnotexist0000`
      );
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([]);
    });

    test('returns 401 without a token', async () => {
      const res = await testClient.get('/api/v1/playbook-cases');
      expect(res.status).toBe(401);
    });
  });

  describe('GET /api/v1/playbook-cases/{case_id}', () => {
    test('stays on its version after the playbook changes', async () => {
      const playbookCase = await newCase();
      await authenticatedTestClient(adminToken)
        .patch(`/api/v1/playbooks/${playbookId}`)
        .send({
          definition: {
            nodes: [
              ...DEFINITION.nodes,
              { id: 'extra', title: 'Extra', kind: 'collect', inputs: [] },
            ],
          },
        });

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/playbook-cases/${playbookCase.id}`
      );
      expect(res.status).toBe(200);
      expect(res.body.playbook_version).toBe(1);
      expect(res.body.nodes).toHaveLength(3);
    });

    test('returns 404 for an unknown id', async () => {
      const res = await authenticatedTestClient(adminToken).get(
        '/api/v1/playbook-cases/pbk_case_doesnotexist0000'
      );
      expect(res.status).toBe(404);
    });
  });

  describe('DELETE /api/v1/playbook-cases/{case_id}', () => {
    test('deletes a case and its entries', async () => {
      const playbookCase = await newCase();
      await writeInputs(playbookCase.id, [
        {
          node_id: 'revenue',
          name: 'annual_revenue',
          value: 1,
          expected_revision: null,
        },
      ]);
      const res = await authenticatedTestClient(userToken).delete(
        `/api/v1/playbook-cases/${playbookCase.id}`
      );
      expect(res.status).toBe(204);

      const read = await authenticatedTestClient(adminToken).get(
        `/api/v1/playbook-cases/${playbookCase.id}`
      );
      expect(read.status).toBe(404);
    });

    test('returns 404 to a caller without permission', async () => {
      const playbookCase = await newCase();
      const res = await authenticatedTestClient(noPermToken).delete(
        `/api/v1/playbook-cases/${playbookCase.id}`
      );
      expect(res.status).toBe(404);
    });
  });
});
