import { setupProjectWithUsers, testGrant } from '../../fixtures/bootstrap';
import { createPlaybookCase } from '../../fixtures/playbookCase';
import { authenticatedTestClient, testClient } from '../../testClient';

/** A company profile every pricing reads, each with guidance for the agent. */
const COMPANY = {
  instructions: 'Ask for the company as it appears on its CNPJ card.',
  nodes: [
    {
      id: 'profile',
      title: 'Company profile',
      kind: 'collect',
      final: true,
      instructions: 'Ask for the CNPJ first; never guess the regime.',
      inputs: [
        {
          name: 'cnpj',
          schema: { type: 'string' },
          required: true,
          source: 'manual',
        },
      ],
    },
  ],
};

const pricingDefinition = (companyId: string) => {
  return {
    instructions: 'A pricing is for one product; quote values in BRL.',
    upstreams: [{ name: 'company', playbook_id: companyId }],
    nodes: [
      {
        id: 'company',
        title: 'Company',
        kind: 'upstream',
        upstream: { name: 'company', node_id: 'profile' },
        inputs: [],
      },
      {
        id: 'product',
        title: 'Product',
        kind: 'collect',
        instructions: 'Ask for the unit cost, not the batch cost.',
        inputs: [
          {
            name: 'unit_cost',
            schema: { type: 'number' },
            required: true,
            source: 'manual',
          },
        ],
      },
      {
        id: 'margin',
        title: 'Margin',
        kind: 'collect',
        inputs: [
          {
            name: 'margin',
            schema: { type: 'number' },
            required: true,
            source: 'manual',
          },
        ],
      },
      {
        id: 'pricing',
        title: 'Pricing',
        kind: 'collect',
        final: true,
        inputs: [
          {
            name: 'cnpj',
            schema: { type: 'string' },
            required: true,
            source: { node_id: 'company', field: 'output.cnpj' },
          },
          {
            name: 'cost',
            schema: { type: 'number' },
            required: true,
            source: { node_id: 'product', field: 'output.unit_cost' },
          },
          {
            name: 'margin',
            schema: { type: 'number' },
            required: true,
            source: { node_id: 'margin', field: 'output.margin' },
          },
        ],
      },
    ],
  };
};

describe('Playbook instructions', () => {
  let adminToken: string;
  let adminGrant: string[];
  let userToken: string;
  let noPermToken: string;
  let projectId: string;
  let companyId: string;
  let pricingId: string;
  let seq = 0;

  const unique = (base: string): string => {
    seq += 1;
    return `${base}-${seq}`;
  };

  const createPlaybook = (definition: unknown) => {
    return authenticatedTestClient(adminToken)
      .post('/api/v1/playbooks')
      .send({
        policy_ids: adminGrant,
        project_id: projectId,
        name: unique('playbook'),
        definition,
      });
  };

  const newCase = async (
    playbookId: string,
    body: Record<string, unknown> = {}
  ): Promise<{ id: string }> => {
    const res = await createPlaybookCase({
      client: authenticatedTestClient(adminToken),
      playbookId,
      body: { subject: unique('case'), ...body },
    });
    expect(res.status).toBe(201);
    return res.body as { id: string };
  };

  const missing = (caseId: string, query = '', token = userToken) => {
    return authenticatedTestClient(token).get(
      `/api/v1/playbook-cases/${caseId}/missing${query}`
    );
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'playbookinstructions',
      policyActions: ['playbooks:GetPlaybookCaseMissing'],
    });
    adminToken = setup.adminToken;
    adminGrant = await testGrant({ token: adminToken });
    userToken = setup.userToken;
    noPermToken = setup.noPermToken!;
    projectId = setup.projectId;

    const company = await createPlaybook(COMPANY);
    expect(company.status).toBe(201);
    companyId = company.body.id as string;
    const pricing = await createPlaybook(pricingDefinition(companyId));
    expect(pricing.status).toBe(201);
    pricingId = pricing.body.id as string;
  });

  describe('POST /api/v1/playbooks', () => {
    test('stores the instructions with the definition', async () => {
      const res = await authenticatedTestClient(adminToken).get(
        `/api/v1/playbooks/${companyId}`
      );
      expect(res.status).toBe(200);
      expect(res.body.definition.instructions).toBe(COMPANY.instructions);
      expect(res.body.definition.nodes[0].instructions).toBe(
        COMPANY.nodes[0].instructions
      );
    });

    test.each([
      ['a non-string playbook instructions', { ...COMPANY, instructions: 5 }],
      [
        'a non-string node instructions',
        {
          nodes: [{ ...COMPANY.nodes[0], instructions: ['ask'] }],
        },
      ],
      [
        'instructions longer than the limit',
        { ...COMPANY, instructions: 'x'.repeat(20_001) },
      ],
    ])('returns 400 for %s', async (_label, definition) => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/playbooks/validate')
        .send({ definition });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('GET /api/v1/playbook-cases/{case_id}/missing', () => {
    test("answers the playbook's and every listed node's instructions", async () => {
      const company = await newCase(companyId);
      const pricing = await newCase(pricingId, {
        upstreams: { company: company.id },
      });

      const res = await missing(pricing.id, '?node_id=pricing');

      expect(res.status).toBe(200);
      expect(res.body.instructions).toEqual([
        {
          case_id: company.id,
          node_id: null,
          text: COMPANY.instructions,
        },
        {
          case_id: company.id,
          node_id: 'profile',
          text: COMPANY.nodes[0].instructions,
        },
        {
          case_id: pricing.id,
          node_id: null,
          text: 'A pricing is for one product; quote values in BRL.',
        },
        {
          case_id: pricing.id,
          node_id: 'product',
          text: 'Ask for the unit cost, not the batch cost.',
        },
      ]);
    });

    test('answers them per final node without node_id', async () => {
      const company = await newCase(companyId);

      const res = await missing(company.id);

      expect(res.status).toBe(200);
      expect(res.body.nodes).toEqual([
        {
          node_id: 'profile',
          waves: [[expect.objectContaining({ input: 'cnpj' })]],
          instructions: [
            { case_id: company.id, node_id: null, text: COMPANY.instructions },
            {
              case_id: company.id,
              node_id: 'profile',
              text: COMPANY.nodes[0].instructions,
            },
          ],
        },
      ]);
    });

    test('leaves out a node once nothing is missing from it', async () => {
      const company = await newCase(companyId);
      const write = await authenticatedTestClient(adminToken)
        .post(`/api/v1/playbook-cases/${company.id}/inputs`)
        .send({
          inputs: [
            {
              node_id: 'profile',
              name: 'cnpj',
              value: '12345678000190',
              expected_revision: null,
            },
          ],
        });
      expect(write.status).toBe(200);

      const res = await missing(company.id, '?node_id=profile');

      expect(res.status).toBe(200);
      expect(res.body.instructions).toEqual([
        { case_id: company.id, node_id: null, text: COMPANY.instructions },
      ]);
    });

    test('is an empty list for a playbook without instructions', async () => {
      const bare = await createPlaybook({
        nodes: [{ ...COMPANY.nodes[0], instructions: undefined }],
      });
      expect(bare.status).toBe(201);
      const playbookCase = await newCase(bare.body.id as string);

      const res = await missing(playbookCase.id, '?node_id=profile');

      expect(res.status).toBe(200);
      expect(res.body.instructions).toEqual([]);
    });

    test('returns 401 without a token', async () => {
      const company = await newCase(companyId);
      const res = await testClient.get(
        `/api/v1/playbook-cases/${company.id}/missing`
      );
      expect(res.status).toBe(401);
    });

    test('returns 404 to a caller who may not read the case', async () => {
      const company = await newCase(companyId);
      const res = await missing(company.id, '', noPermToken);
      expect(res.status).toBe(404);
    });
  });
});
