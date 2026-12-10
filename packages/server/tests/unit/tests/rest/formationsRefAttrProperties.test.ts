import {
  registerFormationResourceTypes,
  unregisterFormationResourceTypes,
} from 'src/lib/formationsRegistry';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import {
  type FakeFormationHandler,
  startFakeFormationHandler,
  TEST_CHANNEL_ACTIONS,
} from '../../fixtures/formationHandler';
import { authenticatedTestClient } from '../../testClient';

// A `ref_attr` in a resource property: the attribute another resource of the
// same template publishes, resolved once that resource is written. The fake
// handler runs on localhost, so what each create received is the observable.

let handler: FakeFormationHandler;
let userToken: string;
let projectId: string;
let formationCounter = 0;

const createRequests = () => {
  return handler.recorded.filter((request) => {
    return request.body.request_type === 'create';
  });
};

const propertiesOf = (request: { body: Record<string, unknown> }) => {
  return request.body.properties as Record<string, unknown>;
};

const createFormation = (template: unknown) => {
  formationCounter += 1;
  return authenticatedTestClient(userToken)
    .post('/api/v1/formations')
    .send({
      project_id: projectId,
      name: `ref-attr-properties-${String(formationCounter)}`,
      template,
    });
};

const validate = (template: unknown) => {
  return authenticatedTestClient(userToken)
    .post('/api/v1/formations/validate')
    .send({ template });
};

const plan = (template: unknown) => {
  return authenticatedTestClient(userToken)
    .post('/api/v1/formations/plan')
    .send({ project_id: projectId, template });
};

/** `Desk` reads `Chan`'s attribute; it is declared first, so only the dependency orders it. */
const deskReading = (property: string, attribute: string) => {
  return {
    resources: {
      Desk: {
        type: 'test_channel',
        properties: {
          name: 'Desk',
          kind: 'whatsapp',
          [property]: { ref_attr: `Chan.${attribute}` },
        },
      },
      Chan: {
        type: 'test_channel',
        properties: { name: 'Support', kind: 'whatsapp' },
      },
    },
  };
};

beforeAll(async () => {
  handler = await startFakeFormationHandler();
  const setup = await setupProjectWithUsers({
    prefix: 'fmrefattrprops',
    policyActions: [
      'formations:ValidateFormation',
      'formations:PlanFormation',
      'formations:CreateFormation',
      'formations:GetFormation',
      'formations:DeleteFormation',
      'agents:CreateAgentGeneration',
      ...TEST_CHANNEL_ACTIONS,
    ],
    createNoPermUser: false,
  });
  userToken = setup.userToken;
  projectId = setup.projectId;
});

afterAll(async () => {
  await handler.close();
});

describe('a `ref_attr` in a resource property', () => {
  beforeEach(() => {
    handler.reset();
    registerFormationResourceTypes({
      registrations: [handler.registration({ capabilities: ['read'] })],
    });
    let created = 0;
    handler.replies.create = () => {
      created += 1;
      return {
        status: 200,
        body: { physical_resource_id: `chn_${String(created)}` },
      };
    };
    handler.replies.read = {
      status: 200,
      body: {
        exists: true,
        physical_resource_id: 'chn_1',
        properties: { name: 'Support', kind: 'whatsapp' },
        outputs: { agent_id: 'agent_published', port: 443 },
      },
    };
  });

  afterEach(() => {
    unregisterFormationResourceTypes({ names: ['test_channel'] });
  });

  describe('POST /api/v1/formations', () => {
    test('writes the attribute the named resource publishes, after writing that resource', async () => {
      const res = await createFormation(deskReading('agent_id', 'agent_id'));

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('active');
      const [first, second] = createRequests();
      expect(propertiesOf(first).name).toBe('Support');
      expect(propertiesOf(second)).toEqual({
        name: 'Desk',
        kind: 'whatsapp',
        agent_id: 'agent_published',
      });
    });

    test('fails the deploy, naming the expression, when the attribute is not a published string', async () => {
      const res = await createFormation(deskReading('name', 'port'));

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('failed');
      expect(JSON.stringify(res.body)).toContain('Chan.port');
      expect(createRequests()).toHaveLength(1);
    });
  });

  describe('POST /api/v1/formations/validate', () => {
    test('accepts a ref_attr naming a resource of the template', async () => {
      const res = await validate(deskReading('agent_id', 'agent_id'));

      expect(res.status).toBe(200);
      expect(res.body.valid).toBe(true);
    });

    test('refuses a ref_attr naming a resource the template does not declare', async () => {
      const template = deskReading('agent_id', 'agent_id');
      template.resources.Desk.properties.agent_id = { ref_attr: 'Nope.id' };

      const res = await validate(template);

      expect(res.body.valid).toBe(false);
      expect(res.body.errors).toContainEqual({
        path: 'resources.Desk.properties',
        message: "Referenced resource 'Nope' does not exist in template",
      });
    });

    test('refuses a ref_attr without an attribute', async () => {
      const template = deskReading('agent_id', 'agent_id');
      template.resources.Desk.properties.agent_id = { ref_attr: 'Chan' };

      const res = await validate(template);

      expect(res.body.valid).toBe(false);
      expect(res.body.errors).toContainEqual({
        path: 'resources.Desk.properties',
        message:
          "ref_attr 'Chan' must be in the form '<ResourceName>.<attribute>'",
      });
    });

    test('refuses a ref_attr naming a type that publishes no attributes', async () => {
      const template = {
        resources: {
          ...deskReading('agent_id', 'id').resources,
          Store: {
            type: 'memory_store',
            properties: { name: 'refattr-store' },
          },
        },
      };
      template.resources.Desk.properties.agent_id = { ref_attr: 'Store.id' };

      const res = await validate(template);

      expect(res.body.valid).toBe(false);
      expect(res.body.errors).toContainEqual({
        path: 'resources.Desk.properties',
        message:
          'Resource \'Store\' (memory_store) publishes no attributes; name its id with { "ref": "Store" }',
      });
    });
  });

  describe('POST /api/v1/formations/plan', () => {
    test('orders the resource after the one it reads', async () => {
      const res = await plan(deskReading('agent_id', 'agent_id'));

      expect(res.status).toBe(200);
      const order = (res.body.changes as Array<{ logical_id: string }>).map(
        (change) => {
          return change.logical_id;
        }
      );
      expect(order).toEqual(['Chan', 'Desk']);
    });
  });
});
