import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import {
  declareDenialCodes,
  isDeclaredDenialCode,
  parseDenialCodes,
} from 'src/errors';
import { FORMATION_RESOURCE_TYPES_CONFIG_ENV } from 'src/lib/formationResourceTypeConfig';
import { loadFormationResourceTypeConfig } from 'src/lib/formationResourceTypeConfigFile';
import { builtInResourceTypes } from 'src/lib/formationsRegistry';
import {
  deploymentCatalog,
  findActionResourceTypes,
  findOrganizationActionResourceTypes,
  IAM_REGISTRATIONS_CONFIG_ENV,
  initIamRegistrations,
  loadIamRegistrationConfig,
  parseIamRegistrationConfig,
  registerIamRegistrations,
  unregisterIamRegistrations,
} from 'src/lib/iamRegistrations';
import { parseSrn } from 'src/lib/srn';
import { findSrnType, srnPlacementError } from 'src/lib/srnRegistry';

// Parsed once at boot, where every rejection is a hard failure: a `lib/` test
// per the keep-list rule.

const CHANNELS = {
  module: 'channels',
  resource_types: ['channel'],
  actions: [{ action: 'channels:CreateChannel', description: 'Create one' }],
};

const TYPES = [
  { type: 'channel', parents: ['project'], tagged: true },
  { type: 'top_up', parents: ['organization'] },
];

const parseConfig = (config: Record<string, unknown>) => {
  return parseIamRegistrationConfig({ config, source: 'cfg' });
};

const parse = (modules: unknown[]) => {
  return parseConfig({ types: TYPES, modules }).modules;
};

describe('parseIamRegistrationConfig', () => {
  test('returns one registration per module', () => {
    const [registration] = parse([CHANNELS]);

    expect(registration.module).toBe('channels');
    expect([...registration.resourceTypes]).toEqual(['channel']);
    expect(registration.actions.get('channels:CreateChannel')).toBe(
      'Create one'
    );
  });

  test.each<[string, unknown]>([
    ['config without modules', {}],
    ['modules not an array', { modules: {} }],
  ])('rejects a %s', (_label, config) => {
    expect(() => {
      return parseIamRegistrationConfig({ config, source: 'cfg' });
    }).toThrow('`modules` must be an array');
  });

  test.each<[string, unknown[], string]>([
    ['a bad module name', [{ ...CHANNELS, module: 'Chan' }], '`module`'],
    [
      'a built-in module name',
      [{ ...CHANNELS, module: 'secrets', actions: [] }],
      'a built-in module',
    ],
    ['a duplicate module', [CHANNELS, CHANNELS], 'already declared'],
    [
      'missing resource types',
      [{ ...CHANNELS, resource_types: [] }],
      '`resource_types`',
    ],
    [
      'a bad resource type',
      [{ ...CHANNELS, resource_types: ['Channel'] }],
      "resource type 'Channel' must be an SRN type name",
    ],
    [
      'a resource type no registry or file type is',
      [{ ...CHANNELS, resource_types: ['address'] }],
      "resource type 'address' is no SRN type; declare it in `types`",
    ],
    ['missing actions', [{ ...CHANNELS, actions: [] }], '`actions`'],
    [
      'an action of another module',
      [{ ...CHANNELS, actions: [{ action: 'secrets:GetSecret' }] }],
      'must be channels:<Operation>',
    ],
    [
      'a wildcard action',
      [{ ...CHANNELS, actions: [{ action: 'channels:*' }] }],
      'must be channels:<Operation>',
    ],
    [
      'a duplicate action',
      [
        {
          ...CHANNELS,
          actions: [
            { action: 'channels:GetChannel' },
            { action: 'channels:GetChannel' },
          ],
        },
      ],
      'declared more than once',
    ],
  ])('rejects %s', (_label, modules, message) => {
    expect(() => {
      return parse(modules);
    }).toThrow(message);
  });
});

describe('organization_actions', () => {
  const BILLING = {
    module: 'billing',
    organization_actions: [
      {
        action: 'billing:TopUp',
        resource_types: ['top_up'],
        description: 'Top up the balance',
      },
      { action: 'billing:GetPlan', resource_types: ['*'] },
    ],
  };

  test('a module may declare organization actions alone', () => {
    const [registration] = parse([BILLING]);

    expect(registration.actions.size).toBe(0);
    expect(registration.resourceTypes.size).toBe(0);
    expect(registration.organizationActions.get('billing:TopUp')).toEqual({
      resourceTypes: new Set(['top_up']),
      description: 'Top up the balance',
    });
    expect(
      registration.organizationActions.get('billing:GetPlan')?.resourceTypes
    ).toEqual(new Set(['*']));
  });

  test('a module may declare both', () => {
    const [registration] = parse([
      {
        ...CHANNELS,
        organization_actions: [
          { action: 'channels:ListGroupChannels', resource_types: ['top_up'] },
        ],
      },
    ]);

    expect(registration.actions.has('channels:CreateChannel')).toBe(true);
    expect(
      registration.organizationActions.has('channels:ListGroupChannels')
    ).toBe(true);
  });

  test.each<[string, unknown[], string]>([
    [
      'a module declaring no action at all',
      [{ module: 'billing' }],
      '`actions` or `organization_actions`',
    ],
    [
      'organization actions not an array',
      [{ ...BILLING, organization_actions: {} }],
      '`organization_actions` must be a non-empty array',
    ],
    [
      'the organization module',
      [{ ...BILLING, module: 'organizations' }],
      'a built-in module',
    ],
    [
      'an action of another module',
      [
        {
          ...BILLING,
          organization_actions: [
            {
              action: 'organizations:CreateApiKey',
              resource_types: ['api_key'],
            },
          ],
        },
      ],
      'must be billing:<Operation>',
    ],
    [
      'an action without resource types',
      [
        {
          ...BILLING,
          organization_actions: [{ action: 'billing:TopUp' }],
        },
      ],
      "action 'billing:TopUp': `resource_types` must be a non-empty array",
    ],
    [
      'a bad resource type',
      [
        {
          ...BILLING,
          organization_actions: [
            { action: 'billing:TopUp', resource_types: ['TopUp'] },
          ],
        },
      ],
      "resource type 'TopUp' must be an SRN type name",
    ],
    [
      'a resource type a built-in organization action is checked on',
      [
        {
          ...BILLING,
          organization_actions: [
            { action: 'billing:TopUp', resource_types: ['statement'] },
          ],
        },
      ],
      "resource type 'statement' is a built-in organization type",
    ],
    [
      'an organization resource type another module registered',
      [
        BILLING,
        {
          module: 'assistant',
          organization_actions: [
            { action: 'assistant:CreateSession', resource_types: ['top_up'] },
          ],
        },
      ],
      "organization resource type 'top_up' is already registered by 'billing'",
    ],
    [
      'an action declared on both scopes',
      [
        {
          ...CHANNELS,
          organization_actions: [
            { action: 'channels:CreateChannel', resource_types: ['channel'] },
          ],
        },
      ],
      'declared more than once',
    ],
  ])('rejects %s', (_label, modules, message) => {
    expect(() => {
      return parse(modules);
    }).toThrow(message);
  });
});

describe('types', () => {
  test('parses each type with its placement', () => {
    const { types } = parseConfig({
      types: [
        { type: 'channel', parents: ['project'], tagged: true },
        {
          type: 'channel_route',
          parents: ['channel'],
          cardinality: 'collection',
        },
        { type: 'plan', parents: ['organization'], cardinality: 'singleton' },
      ],
      modules: [],
    });

    expect(types).toEqual([
      { type: 'channel', parents: ['project'], tagged: true },
      {
        type: 'channel_route',
        parents: ['channel'],
        cardinality: 'collection',
      },
      { type: 'plan', parents: ['organization'], cardinality: 'singleton' },
    ]);
  });

  test('absent is none', () => {
    expect(parseConfig({ modules: [] }).types).toEqual([]);
  });

  test.each<[string, unknown, string]>([
    ['types not an array', {}, '`types` must be an array'],
    ['an entry not an object', ['channel'], 'types[0]: must be an object'],
    [
      'a camelCase type',
      [{ type: 'channelRoute', parents: ['project'] }],
      "`type` 'channelRoute' must be an SRN type name",
    ],
    [
      'no parents',
      [{ type: 'channel', parents: [] }],
      '`parents` must be a non-empty array',
    ],
    [
      'a parent no type is',
      [{ type: 'channel', parents: ['workspace'] }],
      "parent 'workspace' is no SRN type",
    ],
    [
      'an unknown cardinality',
      [{ type: 'channel', parents: ['project'], cardinality: 'many' }],
      '`cardinality` must be one of',
    ],
    [
      'a tagged that is not a boolean',
      [{ type: 'channel', parents: ['project'], tagged: 'yes' }],
      '`tagged` must be a boolean',
    ],
    [
      'an unknown field',
      [{ type: 'channel', parents: ['project'], overrides_builtin: true }],
      '`overrides_builtin` is not a type field',
    ],
    [
      'a type declared twice',
      [
        { type: 'channel', parents: ['project'] },
        { type: 'channel', parents: ['project'] },
      ],
      "types[1]: type 'channel' is declared more than once",
    ],
  ])('rejects %s', (_label, types, message) => {
    expect(() => {
      return parseConfig({ types, modules: [] });
    }).toThrow(message);
  });
});

describe('registerIamRegistrations', () => {
  afterEach(() => {
    unregisterIamRegistrations({
      modules: ['channels', 'billing', 'models', 'devanity', 'experts'],
      types: ['channel', 'top_up'],
    });
  });

  test('a registered type is in the SRN registry with its placement, and a name of it evaluates', () => {
    registerIamRegistrations({
      registrations: parseConfig({
        types: TYPES,
        modules: [
          CHANNELS,
          {
            module: 'billing',
            organization_actions: [
              { action: 'billing:TopUp', resource_types: ['top_up'] },
            ],
          },
        ],
      }),
    });

    expect(findSrnType('channel')).toMatchObject({
      parents: ['project'],
      cardinality: 'collection',
      tagged: true,
      checkedBy: ['channels'],
    });
    const name = parseSrn('srn:project/proj_1/channel/ch_1');
    if (!name.ok) throw new Error(name.error);
    expect(srnPlacementError(name.value)).toBeNull();
    expect(findActionResourceTypes('channels:CreateChannel')).toEqual({
      registered: true,
      types: new Set(['channel']),
    });
    expect(findOrganizationActionResourceTypes('billing:TopUp')).toEqual(
      new Set(['top_up'])
    );
    expect(deploymentCatalog().isKnownAction('channels:CreateChannel')).toBe(
      true
    );
    expect(deploymentCatalog().isKnownAction('billing:TopUp')).toBe(true);
  });

  test('several modules may declare actions on one type, each on its own actions', () => {
    registerIamRegistrations({
      registrations: parseConfig({
        modules: [
          {
            module: 'devanity',
            resource_types: ['task', 'workflow', 'project'],
            actions: [{ action: 'devanity:AnswerDecision' }],
          },
          {
            module: 'experts',
            resource_types: ['project', 'formation'],
            actions: [{ action: 'experts:CreateExpert' }],
          },
        ],
      }),
    });

    expect(findActionResourceTypes('devanity:AnswerDecision')?.types).toEqual(
      new Set(['task', 'workflow', '*'])
    );
    expect(findActionResourceTypes('experts:CreateExpert')?.types).toEqual(
      new Set(['*', 'formation'])
    );
    expect(findActionResourceTypes('devanity:CreateExpert')).toBeUndefined();
  });

  test('a module may act on a built-in type without registering it', () => {
    registerIamRegistrations({
      registrations: parseConfig({
        modules: [
          {
            module: 'models',
            resource_types: ['model'],
            actions: [{ action: 'models:GetModel' }],
          },
        ],
      }),
    });

    expect(findActionResourceTypes('models:GetModel')?.types).toEqual(
      new Set(['model'])
    );
  });

  test('a type colliding with a built-in one is refused by the registry', () => {
    expect(() => {
      return registerIamRegistrations({
        registrations: parseConfig({
          types: [{ type: 'agent', parents: ['project'] }],
          modules: [],
        }),
      });
    }).toThrow("type 'agent' is built in");
  });

  test('an organization action on a type no organization SRN names is refused', () => {
    expect(() => {
      return registerIamRegistrations({
        registrations: parseConfig({
          types: TYPES,
          modules: [
            {
              module: 'channels',
              organization_actions: [
                {
                  action: 'channels:ListGroupChannels',
                  resource_types: ['channel'],
                },
              ],
            },
          ],
        }),
      });
    }).toThrow("type 'channel' does not sit under an organization");
    expect(
      findOrganizationActionResourceTypes('channels:ListGroupChannels')
    ).toBeUndefined();
  });

  test('unregistering withdraws the types and the actions on them', () => {
    registerIamRegistrations({
      registrations: parseConfig({ types: TYPES, modules: [CHANNELS] }),
    });
    unregisterIamRegistrations({
      modules: ['channels'],
      types: TYPES.map(({ type }) => {
        return type;
      }),
    });

    expect(findSrnType('channel')).toBeUndefined();
    expect(findActionResourceTypes('channels:CreateChannel')).toBeUndefined();
    expect(deploymentCatalog().isKnownAction('channels:*')).toBe(false);
  });
});

describe('loadIamRegistrationConfig', () => {
  test('returns nothing when the variable is unset', () => {
    expect(loadIamRegistrationConfig({ env: {} })).toEqual({
      types: [],
      modules: [],
    });
  });

  test('reads the file the variable names', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iam-reg-'));
    const file = path.join(dir, 'iam.json');
    fs.writeFileSync(
      file,
      JSON.stringify({ types: TYPES, modules: [CHANNELS] })
    );

    const {
      modules: [registration],
    } = loadIamRegistrationConfig({
      env: { [IAM_REGISTRATIONS_CONFIG_ENV]: file },
    });

    expect(registration.module).toBe('channels');
  });

  // The smoke stack mounts both files at boot, where a refusal stops the server.
  test('the smoke stack registrations load in boot order', () => {
    const mocks = path.join(__dirname, '../../../../../../tests/mocks');
    const registrations = loadIamRegistrationConfig({
      env: {
        [IAM_REGISTRATIONS_CONFIG_ENV]: path.join(
          mocks,
          'iamRegistrations.json'
        ),
      },
    });
    registerIamRegistrations({ registrations });
    try {
      const { registrations: formationTypes } = loadFormationResourceTypeConfig(
        {
          builtInTypes: builtInResourceTypes(),
          env: {
            [FORMATION_RESOURCE_TYPES_CONFIG_ENV]: path.join(
              mocks,
              'formationResourceTypes.json'
            ),
            FORMATION_HANDLER_SECRET: 'smoke',
          },
        }
      );
      expect(
        formationTypes.map(({ name }) => {
          return name;
        })
      ).toEqual(['smoke_channel']);
    } finally {
      unregisterIamRegistrations({
        modules: ['smoke-channels'],
        types: ['smoke_channel'],
      });
    }
  });

  test('fails on a file that is not JSON', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iam-reg-'));
    const file = path.join(dir, 'iam.json');
    fs.writeFileSync(file, '{');

    expect(() => {
      return loadIamRegistrationConfig({
        env: { [IAM_REGISTRATIONS_CONFIG_ENV]: file },
      });
    }).toThrow('Could not load IAM registrations config');
  });
});

describe('parseDenialCodes', () => {
  const parseCodes = (config: unknown) => {
    return parseDenialCodes({ config, source: 'cfg' });
  };

  test('returns each declared code with its hint', () => {
    const codes = parseCodes({
      denial_codes: [{ code: 'PLAN_REQUIRED', hint: 'Upgrade the plan.' }],
    });

    expect([...codes]).toEqual([['PLAN_REQUIRED', 'Upgrade the plan.']]);
  });

  test.each([null, {}])('declares nothing for %p', (config) => {
    expect(parseCodes(config).size).toBe(0);
  });

  test.each([
    [{ denial_codes: {} }, '`denial_codes` must be an array'],
    [{ denial_codes: ['X'] }, 'denial_codes[0] must be an object'],
    [{ denial_codes: [{ code: 'lower', hint: 'h' }] }, '.code must match'],
    [{ denial_codes: [{ hint: 'h' }] }, '.code must match'],
    [
      { denial_codes: [{ code: 'FORBIDDEN', hint: 'h' }] },
      "'FORBIDDEN' is already defined",
    ],
    [
      {
        denial_codes: [
          { code: 'PLAN_REQUIRED', hint: 'h' },
          { code: 'PLAN_REQUIRED', hint: 'h' },
        ],
      },
      "denial_codes[1].code 'PLAN_REQUIRED' is already defined",
    ],
    [
      { denial_codes: [{ code: 'PLAN_REQUIRED', hint: ' ' }] },
      '.hint must be a non-empty string',
    ],
    [
      { denial_codes: [{ code: 'PLAN_REQUIRED' }] },
      '.hint must be a non-empty string',
    ],
  ])('rejects %j', (config, message) => {
    expect(() => {
      return parseCodes(config);
    }).toThrow(message);
  });
});

describe('initIamRegistrations', () => {
  afterEach(() => {
    delete process.env[IAM_REGISTRATIONS_CONFIG_ENV];
    unregisterIamRegistrations({
      modules: ['channels'],
      types: ['channel', 'top_up'],
    });
    declareDenialCodes({ codes: new Map() });
  });

  test('registers the modules and denial codes the configured file declares', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iam-reg-'));
    const file = path.join(dir, 'iam.json');
    fs.writeFileSync(
      file,
      JSON.stringify({
        types: TYPES,
        modules: [CHANNELS],
        denial_codes: [{ code: 'PLAN_REQUIRED', hint: 'Upgrade the plan.' }],
      })
    );
    process.env[IAM_REGISTRATIONS_CONFIG_ENV] = file;

    initIamRegistrations();

    expect(deploymentCatalog().isKnownAction('channels:*')).toBe(true);
    expect(isDeclaredDenialCode('PLAN_REQUIRED')).toBe(true);
  });

  test('declares no denial code when no file is configured', () => {
    declareDenialCodes({ codes: new Map([['PLAN_REQUIRED', 'h']]) });

    initIamRegistrations();

    expect(isDeclaredDenialCode('PLAN_REQUIRED')).toBe(false);
  });
});
