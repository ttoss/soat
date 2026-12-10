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

// Validation, plan-time drift and output resolution for an operator-registered
// type. Each is decided by what its registration declares — the `validate` and
// `read` capabilities — and each reaches the handler on localhost, so what the
// handler received is observable next to what the route answered.

type RegistrationOptions = Parameters<FakeFormationHandler['registration']>[0];

let handler: FakeFormationHandler;
let userToken: string;
let projectId: string;
let formationCounter = 0;

const channelTemplate = (properties: Record<string, unknown>) => {
  return { resources: { Chan: { type: 'test_channel', properties } } };
};

const requestsOfType = (type: string) => {
  return handler.recorded.filter((request) => {
    return request.body.request_type === type;
  });
};

const register = (options: RegistrationOptions, url?: string) => {
  const registration = handler.registration(options);
  registerFormationResourceTypes({
    registrations: [
      url
        ? { ...registration, handler: { ...registration.handler, url } }
        : registration,
    ],
  });
};

const unregister = () => {
  unregisterFormationResourceTypes({ names: ['test_channel'] });
};

/**
 * Registers `test_channel` for every test in the enclosing `describe`. A
 * registry mutation must never outlive the test that made it.
 */
const withRegisteredType = (options: RegistrationOptions = {}) => {
  beforeEach(() => {
    handler.reset();
    register(options);
  });

  afterEach(unregister);
};

const validate = (template: unknown) => {
  return authenticatedTestClient(userToken)
    .post('/api/v1/formations/validate')
    .send({ template });
};

const createFormation = async (template: unknown) => {
  formationCounter += 1;
  const res = await authenticatedTestClient(userToken)
    .post('/api/v1/formations')
    .send({
      project_id: projectId,
      name: `registered-type-checks-${String(formationCounter)}`,
      template,
    });
  expect(res.status).toBe(201);
  return res;
};

const plan = (args: { template: unknown; formationId?: string }) => {
  return authenticatedTestClient(userToken)
    .post('/api/v1/formations/plan')
    .send({
      project_id: projectId,
      template: args.template,
      ...(args.formationId ? { formation_id: args.formationId } : {}),
    });
};

beforeAll(async () => {
  handler = await startFakeFormationHandler();

  const setup = await setupProjectWithUsers({
    prefix: 'fmregchecks',
    policyActions: [
      'formations:ValidateFormation',
      'formations:PlanFormation',
      'formations:CreateFormation',
      'formations:GetFormation',
      'formations:UpdateFormation',
      'formations:DeleteFormation',
      'memories:CreateMemoryStore',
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

describe('POST /api/v1/formations/validate — operator-registered type', () => {
  describe('without the `validate` capability', () => {
    withRegisteredType();

    test('accepts a template that satisfies the registration schema', async () => {
      const res = await validate(
        channelTemplate({ name: 'Support', kind: 'whatsapp' })
      );

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ valid: true, errors: [], warnings: [] });
      // Plan-time validation is the schema alone: no handler round trip.
      expect(handler.recorded).toEqual([]);
    });

    test('reports a field the registration schema does not declare', async () => {
      const res = await validate(
        channelTemplate({ name: 'S', kind: 'w', nope: 'x' })
      );

      expect(res.status).toBe(200);
      expect(res.body.valid).toBe(false);
      expect(res.body.errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            message: expect.stringContaining(
              "Unknown test_channel field 'nope'"
            ),
          }),
        ])
      );
    });

    test('reports a field the registration schema requires', async () => {
      const res = await validate(channelTemplate({ name: 'S' }));

      expect(res.body.valid).toBe(false);
      expect(res.body.errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            message: expect.stringContaining('`kind` is required'),
          }),
        ])
      );
    });

    test('reports a field of the wrong type', async () => {
      const res = await validate(channelTemplate({ name: 7, kind: 'w' }));

      expect(res.body.valid).toBe(false);
      expect(res.body.errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ path: 'resources.Chan.properties.name' }),
        ])
      );
    });

    test('rejects a non-object properties bag naming the type', async () => {
      const res = await validate({
        resources: { Chan: { type: 'test_channel', properties: 'nope' } },
      });

      expect(res.body.valid).toBe(false);
      expect(res.body.errors).toEqual(
        expect.arrayContaining([
          {
            path: 'resources.Chan.properties',
            message: 'test_channel `properties` must be an object',
          },
        ])
      );
    });
  });

  describe('with the `validate` capability', () => {
    withRegisteredType({ capabilities: ['validate'] });

    test('the handler verdict is the validation result', async () => {
      handler.replies.validate = {
        status: 200,
        body: {
          errors: [{ path: 'properties.kind', message: 'unsupported kind' }],
        },
      };

      const res = await validate(
        channelTemplate({ name: 'A', kind: 'carrier-pigeon' })
      );

      expect(res.status).toBe(200);
      expect(res.body.valid).toBe(false);
      expect(res.body.errors).toEqual([
        { path: 'properties.kind', message: 'unsupported kind' },
      ]);
      expect(
        requestsOfType('validate').map((request) => {
          return request.body;
        })
      ).toEqual([
        {
          request_type: 'validate',
          resource_type: 'test_channel',
          logical_id: '',
          properties: { name: 'A', kind: 'carrier-pigeon' },
        },
      ]);
    });

    test('an empty errors list from the handler means valid', async () => {
      handler.replies.validate = { status: 200, body: { errors: [] } };

      const res = await validate(channelTemplate({ name: 'A', kind: 'w' }));

      expect(res.body).toEqual({ valid: true, errors: [], warnings: [] });
    });

    test('an answer with no errors list means valid', async () => {
      handler.replies.validate = { status: 200, body: {} };

      const res = await validate(channelTemplate({ name: 'A', kind: 'w' }));

      expect(res.body.valid).toBe(true);
    });

    test('malformed handler error entries are skipped, not crashed on', async () => {
      handler.replies.validate = {
        status: 200,
        body: {
          errors: [
            'not-an-object',
            { path: 'p' },
            { message: 'the only usable one' },
          ],
        },
      };

      const res = await validate(channelTemplate({ name: 'A', kind: 'w' }));

      expect(res.body.valid).toBe(false);
      expect(res.body.errors).toEqual([
        { path: '', message: 'the only usable one' },
      ]);
    });

    test('a template that fails locally never reaches the handler', async () => {
      const res = await validate(channelTemplate({ name: 'A' }));

      expect(res.body.valid).toBe(false);
      expect(requestsOfType('validate')).toEqual([]);
    });

    test('a template of built-in types alone makes no handler call', async () => {
      const res = await validate({
        resources: {
          Mem: { type: 'memory_store', properties: { name: 'M' } },
        },
      });

      expect(res.body.valid).toBe(true);
      expect(handler.recorded).toEqual([]);
    });
  });
});

describe('DELETE /api/v1/formations/{formation_id} — a type no longer registered', () => {
  withRegisteredType();

  test('names the unregistered type on the resource that could not be removed', async () => {
    handler.replies.create = {
      status: 200,
      body: { physical_resource_id: 'chn_gone' },
    };
    const created = await createFormation(
      channelTemplate({ name: 'Support', kind: 'whatsapp' })
    );
    unregister();

    const res = await authenticatedTestClient(userToken).delete(
      `/api/v1/formations/${created.body.id}`
    );

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('FORMATION_DELETE_FAILED');
    expect(res.body.error.meta.failures).toEqual([
      {
        logical_id: 'Chan',
        resource_type: 'test_channel',
        error: {
          code: 'FORMATION_RESOURCE_TYPE_UNREGISTERED',
          message: 'Unsupported resource type for delete: test_channel',
          meta: { resource_type: 'test_channel' },
        },
      },
    ]);
  });
});

describe('POST /api/v1/formations/plan — operator-registered type', () => {
  describe('with the `read` capability', () => {
    withRegisteredType({ capabilities: ['read'] });

    const deployed = async () => {
      handler.replies.create = {
        status: 200,
        body: { physical_resource_id: 'chn_42' },
      };
      const res = await createFormation(
        channelTemplate({ name: 'Support', kind: 'whatsapp' })
      );
      handler.recorded.length = 0;
      return res.body.id as string;
    };

    test('reports no-op when the handler reads back the declared properties', async () => {
      const formationId = await deployed();
      handler.replies.read = {
        status: 200,
        body: {
          exists: true,
          physical_resource_id: 'chn_42',
          properties: { name: 'Support', kind: 'whatsapp' },
        },
      };

      const res = await plan({
        formationId,
        template: channelTemplate({ name: 'Support', kind: 'whatsapp' }),
      });

      expect(res.status).toBe(200);
      expect(res.body.changes).toEqual([
        {
          logical_id: 'Chan',
          resource_type: 'test_channel',
          action: 'no-op',
          physical_resource_id: 'chn_42',
          drifted: false,
          diff: {
            desired: { name: 'Support', kind: 'whatsapp' },
            current: { name: 'Support', kind: 'whatsapp' },
          },
        },
      ]);
      expect(
        requestsOfType('read').map((request) => {
          return request.body;
        })
      ).toEqual([
        {
          request_type: 'read',
          resource_type: 'test_channel',
          logical_id: '',
          project_id: projectId,
          physical_resource_id: 'chn_42',
        },
      ]);
    });

    test('flags drift and plans a no-op when only the live properties differ', async () => {
      const formationId = await deployed();
      handler.replies.read = {
        status: 200,
        body: {
          exists: true,
          physical_resource_id: 'chn_42',
          properties: { name: 'Support', kind: 'discord' },
        },
      };

      const res = await plan({
        formationId,
        template: channelTemplate({ name: 'Support', kind: 'whatsapp' }),
      });

      expect(res.body.changes[0]).toMatchObject({
        action: 'no-op',
        drifted: true,
        diff: { current: { name: 'Support', kind: 'discord' } },
      });
    });

    test('a resource the handler says is gone reads as drift', async () => {
      const formationId = await deployed();
      handler.replies.read = { status: 200, body: { exists: false } };

      const res = await plan({
        formationId,
        template: channelTemplate({ name: 'Support', kind: 'whatsapp' }),
      });

      expect(res.status).toBe(200);
      expect(res.body.changes[0]).toMatchObject({
        action: 'no-op',
        drifted: true,
        diff: { current: null },
      });
    });

    test('a read answering with a non-object properties bag reads as gone', async () => {
      const formationId = await deployed();
      handler.replies.read = {
        status: 200,
        body: { exists: true, physical_resource_id: 'chn_42', properties: 'x' },
      };

      const res = await plan({
        formationId,
        template: channelTemplate({ name: 'Support', kind: 'whatsapp' }),
      });

      expect(res.body.changes[0]).toMatchObject({
        action: 'no-op',
        drifted: true,
        diff: { current: null },
      });
    });

    test('a handler that cannot be reached reads as drift rather than failing the plan', async () => {
      const formationId = await deployed();
      unregister();
      register({ capabilities: ['read'] }, 'http://127.0.0.1:1/nope');

      const res = await plan({
        formationId,
        template: channelTemplate({ name: 'Support', kind: 'whatsapp' }),
      });

      expect(res.status).toBe(200);
      expect(res.body.changes[0]).toMatchObject({
        action: 'no-op',
        drifted: true,
      });
    });
  });

  describe('without the `read` capability', () => {
    withRegisteredType();

    test('an unchanged resource plans a no-op with its drift unknown', async () => {
      handler.replies.create = {
        status: 200,
        body: { physical_resource_id: 'chn_77' },
      };
      const created = await createFormation(
        channelTemplate({ name: 'Support', kind: 'whatsapp' })
      );
      handler.recorded.length = 0;

      const res = await plan({
        formationId: created.body.id,
        template: channelTemplate({ name: 'Support', kind: 'whatsapp' }),
      });

      expect(res.status).toBe(200);
      expect(res.body.changes).toEqual([
        {
          logical_id: 'Chan',
          resource_type: 'test_channel',
          action: 'no-op',
          physical_resource_id: 'chn_77',
          drifted: null,
          diff: {
            desired: { name: 'Support', kind: 'whatsapp' },
            current: null,
          },
        },
      ]);
      expect(handler.recorded).toEqual([]);
    });
  });
});

describe('POST /api/v1/formations — `ref_attr` outputs of an operator-registered type', () => {
  const templateWithOutputs = (outputs: Record<string, unknown>) => {
    return {
      ...channelTemplate({ name: 'Support', kind: 'whatsapp' }),
      outputs,
    };
  };

  describe('with the `read` capability', () => {
    withRegisteredType({ capabilities: ['read'] });

    beforeEach(() => {
      handler.replies.create = {
        status: 200,
        body: { physical_resource_id: 'chn_42' },
      };
    });

    test('resolves the string attributes the handler publishes', async () => {
      handler.replies.read = {
        status: 200,
        body: {
          exists: true,
          physical_resource_id: 'chn_42',
          properties: { name: 'Support', kind: 'whatsapp' },
          outputs: { webhook_url: 'https://hook', port: 443 },
        },
      };

      const res = await createFormation(
        templateWithOutputs({
          hook: { ref_attr: 'Chan.webhook_url' },
          // `ref_attr` resolves to a string: a non-string is skipped, never
          // coerced, and an unpublished name resolves to nothing.
          port: { ref_attr: 'Chan.port' },
          missing: { ref_attr: 'Chan.missing' },
          id: { ref: 'Chan' },
        })
      );

      expect(res.body.status).toBe('active');
      expect(res.body.outputs).toEqual({ hook: 'https://hook', id: 'chn_42' });
      expect(requestsOfType('read')[0].body.project_id).toBe(projectId);
    });

    test('a read answering without an outputs bag resolves nothing', async () => {
      handler.replies.read = {
        status: 200,
        body: { exists: true, physical_resource_id: 'chn_42', properties: {} },
      };

      const res = await createFormation(
        templateWithOutputs({ hook: { ref_attr: 'Chan.webhook_url' } })
      );

      expect(res.body.status).toBe('active');
      expect(res.body.outputs).toEqual({});
    });

    test('a read the handler refuses resolves nothing and does not fail the deploy', async () => {
      handler.replies.read = { status: 500, body: { message: 'down' } };

      const res = await createFormation(
        templateWithOutputs({ hook: { ref_attr: 'Chan.webhook_url' } })
      );

      expect(res.body.status).toBe('active');
      expect(res.body.outputs).toEqual({});
    });
  });

  describe('without the `read` capability', () => {
    withRegisteredType();

    test('a type that publishes no attributes is refused before the handler is called', async () => {
      formationCounter += 1;
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/formations')
        .send({
          project_id: projectId,
          name: `registered-type-checks-${String(formationCounter)}`,
          template: templateWithOutputs({
            hook: { ref_attr: 'Chan.webhook_url' },
          }),
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(JSON.stringify(res.body)).toContain(
        "Resource 'Chan' (test_channel) publishes no attribute 'webhook_url'"
      );
      expect(handler.recorded).toEqual([]);
    });
  });
});

describe('POST /api/v1/formations/plan — a write-only property no read returns', () => {
  withRegisteredType({
    capabilities: ['read'],
    writeOnlyProperties: ['config'],
  });

  const channel = (config: unknown) => {
    return channelTemplate({ name: 'Support', kind: 'whatsapp', config });
  };

  const deployed = async (args: {
    template: unknown;
    parameters?: Record<string, string>;
  }) => {
    handler.replies.create = {
      status: 200,
      body: { physical_resource_id: 'chn_wo' },
    };
    handler.replies.read = {
      status: 200,
      body: {
        exists: true,
        physical_resource_id: 'chn_wo',
        properties: { name: 'Support', kind: 'whatsapp' },
      },
    };
    formationCounter += 1;
    const res = await authenticatedTestClient(userToken)
      .post('/api/v1/formations')
      .send({
        project_id: projectId,
        name: `registered-type-checks-${String(formationCounter)}`,
        template: args.template,
        ...(args.parameters ? { parameters: args.parameters } : {}),
      });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  test('the template a formation read returns plans as no-op', async () => {
    const formationId = await deployed({
      template: channel({ mode: 'members' }),
    });
    const read = await authenticatedTestClient(userToken).get(
      `/api/v1/formations/${formationId}`
    );
    expect(read.status).toBe(200);
    expect(read.body.template.resources.Chan.properties.config).toEqual({
      no_echo: true,
    });

    const res = await plan({ formationId, template: read.body.template });

    expect(res.status).toBe(200);
    expect(res.body.changes[0].action).toBe('no-op');
  });

  test('the deployed literal plans as no-op', async () => {
    const formationId = await deployed({
      template: channel({ mode: 'members' }),
    });

    const res = await plan({
      formationId,
      template: channel({ mode: 'members' }),
    });

    expect(res.body.changes[0].action).toBe('no-op');
  });

  test('a changed literal plans as update', async () => {
    const formationId = await deployed({
      template: channel({ mode: 'members' }),
    });

    const res = await plan({
      formationId,
      template: channel({ mode: 'allowlist' }),
    });

    expect(res.body.changes[0].action).toBe('update');
  });

  const planWith = (args: {
    formationId: string;
    template: unknown;
    parameters: Record<string, string>;
  }) => {
    return authenticatedTestClient(userToken)
      .post('/api/v1/formations/plan')
      .send({
        project_id: projectId,
        formation_id: args.formationId,
        template: args.template,
        parameters: args.parameters,
      });
  };

  const fromParameter = (declaration: Record<string, unknown> = {}) => {
    return {
      parameters: { Mode: { type: 'string', ...declaration } },
      ...channel({ mode: { param: 'Mode' } }),
    };
  };

  test('a value from a parameter resolving as at the last deploy plans as no-op', async () => {
    const formationId = await deployed({
      template: fromParameter(),
      parameters: { Mode: 'members' },
    });
    const read = await authenticatedTestClient(userToken).get(
      `/api/v1/formations/${formationId}`
    );

    const res = await planWith({
      formationId,
      template: read.body.template,
      parameters: { Mode: 'members' },
    });

    expect(res.status).toBe(200);
    expect(res.body.changes[0].action).toBe('no-op');
  });

  test('a value from a parameter given another value plans as update', async () => {
    const formationId = await deployed({
      template: fromParameter(),
      parameters: { Mode: 'members' },
    });

    const res = await planWith({
      formationId,
      template: fromParameter(),
      parameters: { Mode: 'allowlist' },
    });

    expect(res.body.changes[0].action).toBe('update');
  });

  test('a value from a `no_echo` parameter plans as update, as no deploy records it', async () => {
    const formationId = await deployed({
      template: fromParameter({ no_echo: true }),
      parameters: { Mode: 'members' },
    });

    const res = await planWith({
      formationId,
      template: fromParameter({ no_echo: true }),
      parameters: { Mode: 'members' },
    });

    expect(res.body.changes[0].action).toBe('update');
  });

  test('a value from a ref to a resource the formation holds plans as no-op', async () => {
    const template = {
      resources: {
        ...channel({ mode: 'members' }).resources,
        Second: {
          type: 'test_channel',
          properties: {
            name: 'Support',
            kind: 'whatsapp',
            config: { context: { x_channel: { ref: 'Chan' } } },
          },
        },
      },
    };
    const formationId = await deployed({ template });

    const res = await plan({ formationId, template });

    expect(res.status).toBe(200);
    expect(
      res.body.changes.map((change: { action: string }) => {
        return change.action;
      })
    ).toEqual(['no-op', 'no-op']);
  });

  test('re-applying a value from an unchanged parameter sends no update', async () => {
    const formationId = await deployed({
      template: fromParameter(),
      parameters: { Mode: 'members' },
    });
    handler.recorded.length = 0;

    const res = await authenticatedTestClient(userToken)
      .put(`/api/v1/formations/${formationId}`)
      .send({ template: fromParameter(), parameters: { Mode: 'members' } });

    expect(res.status).toBe(200);
    expect(requestsOfType('update')).toEqual([]);
  });

  const nestedParameter = {
    parameters: { Email: { type: 'string' } },
    ...channel({
      mode: 'allowlist',
      allowlist: [{ email: { param: 'Email' } }],
    }),
  };

  test('the template a read returns, with a parameter nested in a write-only property, plans as no-op', async () => {
    const formationId = await deployed({
      template: nestedParameter,
      parameters: { Email: 'owner@example.com' },
    });
    const read = await authenticatedTestClient(userToken).get(
      `/api/v1/formations/${formationId}`
    );

    const res = await planWith({
      formationId,
      template: read.body.template,
      parameters: { Email: 'owner@example.com' },
    });

    expect(res.status).toBe(200);
    expect(res.body.changes[0].action).toBe('no-op');
  });

  test('the template a read returns, planned without its parameters, is refused as its update is', async () => {
    const formationId = await deployed({
      template: nestedParameter,
      parameters: { Email: 'owner@example.com' },
    });
    const read = await authenticatedTestClient(userToken).get(
      `/api/v1/formations/${formationId}`
    );

    const res = await plan({ formationId, template: read.body.template });
    const update = await authenticatedTestClient(userToken)
      .put(`/api/v1/formations/${formationId}`)
      .send({ template: read.body.template });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('FORMATION_MISSING_PARAMETERS');
    expect(res.body.error.meta.details).toEqual([
      {
        path: 'parameters.Email',
        message: "Parameter 'Email' is required and cannot be empty",
      },
    ]);
    expect(update.status).toBe(400);
    expect(update.body.error.code).toBe('FORMATION_MISSING_PARAMETERS');
  });
});
