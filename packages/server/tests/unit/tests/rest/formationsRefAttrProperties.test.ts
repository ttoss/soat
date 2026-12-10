import {
  registerFormationResourceTypes,
  unregisterFormationResourceTypes,
} from 'src/lib/formationsRegistry';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import {
  type FakeFormationHandler,
  type Reply,
  startFakeFormationHandler,
  TEST_CHANNEL_ACTIONS,
} from '../../fixtures/formationHandler';
import { authenticatedTestClient } from '../../testClient';

// A `ref_attr` in resource properties resolves to the attribute the named
// resource publishes, after that resource is applied. `Coach` stands in for a
// registered type whose read publishes ids it generated (an Expert's agent).

const COACH_AGENT_ID = 'agt_coach_generated';

let handler: FakeFormationHandler;
let userToken: string;
let projectId: string;
let formationCounter = 0;

const client = () => {
  return authenticatedTestClient(userToken);
};

// `Chan` and `Preset` are declared before the resource they read, so only the
// dependency graph can order them after it.
const template = (refAttr = 'Coach.agent_id') => {
  return {
    resources: {
      Chan: {
        type: 'test_channel',
        properties: { name: 'X', kind: 'x', agent_id: { ref_attr: refAttr } },
      },
      Preset: {
        type: 'tool',
        properties: {
          name: 'coach-preset',
          type: 'builtin',
          actions: ['get-agent'],
          preset_parameters: { agent_id: { ref_attr: refAttr } },
        },
      },
      Coach: {
        type: 'test_channel',
        properties: { name: 'Coach', kind: 'expert' },
      },
    },
  };
};

const createReply = (request: Record<string, unknown>): Reply => {
  return {
    status: 200,
    body: { physical_resource_id: `ext_${String(request.logical_id)}` },
  };
};

const readReply = (request: Record<string, unknown>): Reply => {
  return {
    status: 200,
    body: {
      exists: true,
      physical_resource_id: request.physical_resource_id,
      properties: {},
      outputs:
        request.physical_resource_id === 'ext_Coach'
          ? { agent_id: COACH_AGENT_ID }
          : {},
    },
  };
};

const register = (capabilities: Array<'validate' | 'read'>) => {
  registerFormationResourceTypes({
    registrations: [handler.registration({ capabilities })],
  });
};

const createFormation = (body: unknown) => {
  formationCounter += 1;
  return client()
    .post('/api/v1/formations')
    .send({
      project_id: projectId,
      name: `ref-attr-properties-${String(formationCounter)}`,
      template: body,
    });
};

const physicalIdOf = (
  formation: {
    resources: { logical_id: string; physical_resource_id: string }[];
  },
  logicalId: string
): string => {
  const resource = formation.resources.find((r) => {
    return r.logical_id === logicalId;
  });
  if (!resource) throw new Error(`no resource ${logicalId}`);
  return resource.physical_resource_id;
};

beforeAll(async () => {
  handler = await startFakeFormationHandler();
  const setup = await setupProjectWithUsers({
    prefix: 'fmrefattr',
    policyActions: [
      'formations:ValidateFormation',
      'formations:PlanFormation',
      'formations:CreateFormation',
      'formations:GetFormation',
      'formations:UpdateFormation',
      'formations:DeleteFormation',
      'tools:CreateTool',
      'tools:GetTool',
      'tools:UpdateTool',
      'tools:DeleteTool',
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

beforeEach(() => {
  handler.reset();
  handler.replies.create = createReply;
  handler.replies.read = readReply;
});

afterEach(() => {
  unregisterFormationResourceTypes({ names: ['test_channel'] });
});

describe('a `ref_attr` in resource properties of a type that publishes it', () => {
  beforeEach(() => {
    register(['read']);
  });

  test('validate, plan and create all accept it', async () => {
    const validated = await client()
      .post('/api/v1/formations/validate')
      .send({ template: template() });
    expect(validated.status).toBe(200);
    expect(validated.body).toEqual({ valid: true, errors: [], warnings: [] });

    const planned = await client()
      .post('/api/v1/formations/plan')
      .send({ project_id: projectId, template: template() });
    expect(planned.status).toBe(200);
    expect(
      planned.body.changes.map((change: { logical_id: string }) => {
        return change.logical_id;
      })
    ).toEqual(['Coach', 'Chan', 'Preset']);

    const created = await createFormation(template());
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('active');
  });

  test('a deploy resolves it after the resource it names and stores the id', async () => {
    const created = await createFormation(template());

    expect(created.body.status).toBe('active');
    const creates = handler.recorded
      .filter((request) => {
        return request.body.request_type === 'create';
      })
      .map((request) => {
        return request.body;
      });
    expect(
      creates.map((body) => {
        return body.logical_id;
      })
    ).toEqual(['Coach', 'Chan']);
    expect(creates[1].properties).toEqual({
      name: 'X',
      kind: 'x',
      agent_id: COACH_AGENT_ID,
    });

    const tool = await client().get(
      `/api/v1/tools/${physicalIdOf(created.body, 'Preset')}`
    );
    expect(tool.status).toBe(200);
    expect(tool.body.preset_parameters).toEqual({ agent_id: COACH_AGENT_ID });
  });

  test('a deploy fails when the read does not publish the attribute', async () => {
    const created = await createFormation(template('Coach.case_tool_id'));

    expect(created.body.status).toBe('failed');
    expect(JSON.stringify(created.body)).toContain(
      "ref_attr 'Coach.case_tool_id' resolves to nothing"
    );
  });
});

describe('a `ref_attr` in resource properties of a type that publishes nothing', () => {
  beforeEach(() => {
    register([]);
  });

  test('validate refuses it, and plan and create answer 400', async () => {
    const message =
      "Resource 'Coach' (test_channel) publishes no attribute 'agent_id'";

    const validated = await client()
      .post('/api/v1/formations/validate')
      .send({ template: template() });
    expect(validated.status).toBe(200);
    expect(validated.body.valid).toBe(false);
    expect(validated.body.errors).toEqual([
      {
        path: 'resources.Chan.properties',
        message: expect.stringContaining(message),
      },
      {
        path: 'resources.Preset.properties',
        message: expect.stringContaining(message),
      },
    ]);

    const planned = await client()
      .post('/api/v1/formations/plan')
      .send({ project_id: projectId, template: template() });
    expect(planned.status).toBe(400);
    expect(JSON.stringify(planned.body)).toContain(message);

    const created = await createFormation(template());
    expect(created.status).toBe(400);
    expect(JSON.stringify(created.body)).toContain(message);
    expect(handler.recorded).toEqual([]);
  });
});
