import { setupProjectWithUsers, testGrant } from '../../fixtures/bootstrap';
import { authenticatedTestClient } from '../../testClient';

// A plan fills each type's schema defaults into both sides it compares, so a
// template omitting a property the last deploy held at its default changes
// nothing; `formationsCreateRouteParity.test.ts` holds the defaults to the
// create routes.

let adminToken: string;
let grant: string[];
let projectId: string;
let aiProviderId: string;
let counter = 0;

const client = () => {
  return authenticatedTestClient(adminToken);
};

const seed = (): string => {
  counter += 1;
  return `d${String(counter)}`;
};

const one = (type: string, properties: unknown) => {
  return { resources: { Res: { type, properties } } };
};

const deploy = async (template: unknown) => {
  const res = await client()
    .post('/api/v1/formations')
    .send({ project_id: projectId, name: `defaults-${seed()}`, template });
  expect(res.body.error).toBeNull();
  expect(res.status).toBe(201);
  return res.body;
};

const planOne = async (formationId: string, template: unknown) => {
  const res = await client().post('/api/v1/formations/plan').send({
    project_id: projectId,
    formation_id: formationId,
    template,
  });
  expect(res.status).toBe(200);
  return res.body.changes[0];
};

beforeAll(async () => {
  const setup = await setupProjectWithUsers({
    prefix: 'fmdefaults',
    policyActions: [],
    createNoPermUser: false,
  });
  adminToken = setup.adminToken;
  projectId = setup.projectId;
  grant = await testGrant({ token: adminToken });
  const provider = await client().post('/api/v1/ai-providers').send({
    project_id: projectId,
    name: 'Defaults Provider',
    provider: 'openai',
    default_model: 'gpt-4o',
  });
  expect(provider.status).toBe(201);
  aiProviderId = provider.body.id;
});

describe('POST /api/v1/formations/plan — a property at its server default', () => {
  const agent = (name: string, properties: Record<string, unknown>) => {
    return one('agent', {
      name,
      ai_provider_id: aiProviderId,
      ...properties,
    });
  };

  const playbook = (
    name: string,
    node: Record<string, unknown>,
    properties: Record<string, unknown> = {}
  ) => {
    return one('playbook', {
      name,
      policy_ids: grant,
      definition: {
        nodes: [
          {
            id: 'quote',
            title: 'Quote',
            kind: 'collect',
            inputs: [
              {
                name: 'amount',
                schema: { type: 'number' },
                required: true,
                source: 'manual',
              },
            ],
            ...node,
          },
        ],
      },
      ...properties,
    });
  };

  test('an agent max_steps and single_session_per_actor plan no change', async () => {
    const name = `defaults-${seed()}`;
    const created = await deploy(
      agent(name, { max_steps: 20, single_session_per_actor: false })
    );

    const change = await planOne(created.id, agent(name, {}));

    expect(change.action).toBe('no-op');
  });

  test('a playbook node final and auto_upgrade plan no change', async () => {
    const name = `defaults-${seed()}`;
    const created = await deploy(
      playbook(name, { final: false }, { auto_upgrade: false })
    );

    const change = await planOne(created.id, playbook(name, {}));

    expect(change.action).toBe('no-op');
  });

  test.each([
    ['omits a held max_steps', { max_steps: 7 }, {}],
    ['sets max_steps', {}, { max_steps: 7 }],
    ['sets single_session_per_actor', {}, { single_session_per_actor: true }],
  ])('an agent that %s plans an update', async (_, deployed, declared) => {
    const name = `defaults-${seed()}`;
    const created = await deploy(agent(name, deployed));

    const change = await planOne(created.id, agent(name, declared));

    expect(change.action).toBe('update');
  });
});
