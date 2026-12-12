import { naturaliEngineTools } from 'src/lib/naturaliEngineTools';
import { getMergedOpenApiSpec } from 'src/lib/openapiSpec';
import { registerSrnTypes, unregisterSrnTypes } from 'src/lib/srnRegistry';
import { listPins } from 'src/rest/v1/resourcePins';

import { setupProjectWithUsers, testGrant } from '../../fixtures/bootstrap';
import { createPlaybookCase } from '../../fixtures/playbookCase';
import { authenticatedTestClient } from '../../testClient';

/**
 * Each SRN parent of a resource is a pin, `<parent>_id`, derived from the
 * registry: every operation on one of its items, read off the tool catalog,
 * answers an item of another parent as the `404` of one that does not exist,
 * and an item of the named parent as without the pin.
 */

type Owner = {
  /** Creates two parents and an item under the first; returns their ids. */
  create: () => Promise<{ id: string; parent: string; other: string }>;
  /** Fills the path's other parameters, given the item's id. */
  path: (template: string, id: string) => string;
  /** Where the item reads back, to show a refused call left it in place. */
  itemPath: (id: string) => string;
  bodies?: Record<string, Record<string, unknown>>;
  queries?: Record<string, Record<string, string>>;
};

/** Parent-pinned resources whose pin a test of their own holds. */
const PINNED_ELSEWHERE: Record<string, string> = {
  listSessions: 'sessionAgentPin.test.ts',
  listTasks: 'taskWorkflowPin.test.ts',
  listMemories: 'memoryStorePin.test.ts',
};

const PLAYBOOK_DEFINITION = {
  nodes: [
    {
      id: 'revenue',
      title: 'Annual revenue',
      kind: 'collect',
      final: true,
      inputs: [
        {
          name: 'annual_revenue',
          schema: { type: 'number', minimum: 0 },
          required: true,
          source: 'manual',
        },
      ],
    },
  ],
};

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};

/** Each list path, keyed by its operation id. */
const listPaths = (): Record<string, string> => {
  const lists: Record<string, string> = {};
  for (const [path, item] of Object.entries(getMergedOpenApiSpec().paths)) {
    if (!isRecord(item) || path.includes('{')) continue;
    const operation = item.get;
    if (isRecord(operation) && typeof operation.operationId === 'string') {
      lists[operation.operationId] = path;
    }
  }
  return lists;
};

const itemOperationsOf = (listPath: string) => {
  return naturaliEngineTools.filter((tool) => {
    return tool.pathTemplate.startsWith(`${listPath}/{`);
  });
};

/** The resource lists with item operations, and each one's parent pin. */
const parentPinnedLists = (): Record<string, string> => {
  const pinned: Record<string, string> = {};
  for (const [operationId, path] of Object.entries(listPaths())) {
    if (itemOperationsOf(path).length === 0) continue;
    const pin = listPins(operationId).find((candidate) => {
      return candidate.param.endsWith('_id') && candidate.param !== 'actor_id';
    });
    if (pin) pinned[operationId] = pin.param;
  }
  return pinned;
};

let adminToken: string;
let projectId: string;
let ownerId: string;
let noPermToken: string;
let seq = 0;

const asAdmin = () => {
  return authenticatedTestClient(adminToken);
};

const created = async (path: string, body: Record<string, unknown>) => {
  const res = await asAdmin().post(path).send(body);
  expect(res.status).toBeLessThan(300);
  return res.body.id as string;
};

const createPlaybook = async () => {
  seq += 1;
  return created('/api/v1/playbooks', {
    policy_ids: await testGrant({ token: adminToken }),
    project_id: projectId,
    name: `parent-${seq}`,
    definition: PLAYBOOK_DEFINITION,
  });
};

const createOrchestration = async () => {
  seq += 1;
  return created('/api/v1/orchestrations', {
    project_id: projectId,
    name: `parent-${seq}`,
    nodes: [{ id: 'answer', type: 'transform', expression: 'done' }],
    edges: [],
  });
};

const createTrigger = async () => {
  seq += 1;
  return created('/api/v1/triggers', {
    project_id: projectId,
    name: `parent-${seq}`,
    type: 'webhook',
    target_type: 'orchestration',
    target_id: await createOrchestration(),
    policy_ids: await testGrant({ token: adminToken }),
  });
};

const createOrganization = async () => {
  seq += 1;
  return created('/api/v1/organizations', {
    name: `parent-${seq}`,
    owner_id: ownerId,
  });
};

const POLICY_DOCUMENT = {
  statement: [{ effect: 'Allow', action: ['secrets:ListSecrets'] }],
};

const replaceIds = (template: string, id: string) => {
  return template.replace(/\{[a-z_]+\}/, id);
};

const OWNERS: Record<string, Owner> = {
  listPlaybookCases: {
    create: async () => {
      const parent = await createPlaybook();
      const other = await createPlaybook();
      seq += 1;
      const res = await createPlaybookCase({
        client: asAdmin(),
        playbookId: parent,
        body: { subject: `client-${seq}` },
      });
      expect(res.status).toBe(201);
      return { id: res.body.id as string, parent, other };
    },
    path: (template, id) => {
      return template
        .replace('{case_id}', id)
        .replace('{node}', 'revenue')
        .replace(/\{[a-z_]+\}/g, 'x_doesNotExist');
    },
    itemPath: (id) => {
      return `/api/v1/playbook-cases/${id}`;
    },
    bodies: {
      'write-playbook-case-inputs': {
        inputs: [
          {
            node_id: 'revenue',
            name: 'annual_revenue',
            value: 1,
            expected_revision: 0,
          },
        ],
      },
      'confirm-playbook-case-node': {
        decision: 'approve',
        expected_revisions: {},
      },
    },
    queries: { 'get-playbook-case-missing': { node_id: 'revenue' } },
  },
  listOrchestrationRuns: {
    create: async () => {
      const parent = await createOrchestration();
      const other = await createOrchestration();
      const id = await created('/api/v1/orchestration-runs', {
        orchestration_id: parent,
        wait: true,
      });
      return { id, parent, other };
    },
    path: replaceIds,
    itemPath: (id) => {
      return `/api/v1/orchestration-runs/${id}`;
    },
    bodies: { 'submit-human-input': { node_id: 'answer', output: {} } },
  },
  listTriggerFirings: {
    create: async () => {
      const parent = await createTrigger();
      const other = await createTrigger();
      const res = await asAdmin()
        .post(`/api/v1/triggers/${parent}/fire`)
        .send({ input: {} });
      expect(res.status).toBe(200);
      return { id: res.body.id as string, parent, other };
    },
    path: replaceIds,
    itemPath: (id) => {
      return `/api/v1/trigger-firings/${id}`;
    },
  },
  listPolicies: {
    create: async () => {
      const parent = await createOrganization();
      const other = await createOrganization();
      const id = await created('/api/v1/policies', {
        organization_id: parent,
        document: POLICY_DOCUMENT,
      });
      return { id, parent, other };
    },
    path: replaceIds,
    itemPath: (id) => {
      return `/api/v1/policies/${id}`;
    },
    bodies: { 'update-policy': { document: POLICY_DOCUMENT } },
  },
};

const call = (args: {
  owner: Owner;
  tool: (typeof naturaliEngineTools)[number];
  id: string;
  pin: Record<string, string>;
}) => {
  const path = args.owner.path(args.tool.pathTemplate, args.id);
  const query = { ...args.owner.queries?.[args.tool.name], ...args.pin };
  const body = args.owner.bodies?.[args.tool.name] ?? {};
  const client = asAdmin();
  switch (args.tool.method) {
    case 'GET':
      return client.get(path).query(query);
    case 'DELETE':
      return client.delete(path).query(query);
    case 'PUT':
      return client.put(path).query(query).send(body);
    case 'PATCH':
      return client.patch(path).query(query).send(body);
    default:
      return client.post(path).query(query).send(body);
  }
};

beforeAll(async () => {
  process.env.PLAYBOOK_WORKER_DISABLED = 'true';
  const setup = await setupProjectWithUsers({
    prefix: 'parentpins',
    policyActions: [],
  });
  adminToken = setup.adminToken;
  projectId = setup.projectId;
  ownerId = setup.userId;
  noPermToken = setup.noPermToken!;
});

afterAll(() => {
  delete process.env.PLAYBOOK_WORKER_DISABLED;
});

describe('parent pins', () => {
  test('every parent-pinned resource has an owner here or a test of its own', () => {
    expect(Object.keys(parentPinnedLists()).sort()).toEqual(
      [...Object.keys(OWNERS), ...Object.keys(PINNED_ELSEWHERE)].sort()
    );
  });

  test('a parent added to the registry is a pin with no other edit', () => {
    expect(
      listPins('listChats').map((pin) => {
        return pin.param;
      })
    ).not.toContain('agent_id');
    registerSrnTypes({
      registrant: 'platform',
      types: [{ type: 'chat', parents: ['agent'], overridesBuiltin: true }],
    });
    try {
      expect(listPins('listChats')).toContainEqual({
        param: 'agent_id',
        field: 'agent_id',
        match: 'equals',
      });
    } finally {
      unregisterSrnTypes({ types: ['chat'] });
    }
  });

  const cases = Object.entries(OWNERS).flatMap(([listOperation]) => {
    const listPath = listPaths()[listOperation];
    return itemOperationsOf(listPath).map((tool) => {
      return [listOperation, tool.name, tool] as const;
    });
  });

  test.each(cases)(
    '%s %s refuses an item of another parent as not found',
    async (listOperation, _name, tool) => {
      const owner = OWNERS[listOperation];
      const param = parentPinnedLists()[listOperation];
      const item = await owner.create();
      const res = await call({
        owner,
        tool,
        id: item.id,
        pin: { [param]: item.other },
      });
      expect(res.status).toBe(404);
      expect(res.body.error.message).not.toContain(item.parent);
      const still = await asAdmin().get(owner.itemPath(item.id));
      expect(still.status).toBe(200);
    }
  );

  test.each(Object.keys(OWNERS))(
    '%s reads an item of the named parent as without the pin',
    async (listOperation) => {
      const owner = OWNERS[listOperation];
      const param = parentPinnedLists()[listOperation];
      const item = await owner.create();
      const res = await asAdmin()
        .get(owner.itemPath(item.id))
        .query({ [param]: item.parent });
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(item.id);
    }
  );

  test.each(['get', 'put', 'delete'] as const)(
    'a %s of a policy the caller may not reach answers the same with any organization pin',
    async (method) => {
      const item = await OWNERS.listPolicies.create();
      const answers = await Promise.all(
        [item.parent, item.other].map(async (organizationId) => {
          const res = await authenticatedTestClient(noPermToken)
            [method](`/api/v1/policies/${item.id}`)
            .query({ organization_id: organizationId })
            .send(method === 'put' ? { document: POLICY_DOCUMENT } : {});
          return res.status;
        })
      );
      expect(answers[0]).toBe(answers[1]);
      expect(answers[0]).not.toBe(200);
    }
  );

  test.each([
    ['get-playbook-case', 'playbook_id', 'pbk_V1StGXR8Z5jdHi6B'],
    ['get-orchestration-run', 'orchestration_id', 'orch_V1StGXR8Z5jdHi6B'],
    ['get-trigger-firing', 'trigger_id', 'trg_V1StGXR8Z5jdHi6B'],
    ['get-policy', 'organization_id', 'org_V1StGXR8Z5jdHi6B'],
  ])('a builtin tool may preset %s %s', async (action, param, value) => {
    seq += 1;
    const res = await asAdmin()
      .post('/api/v1/tools')
      .send({
        project_id: projectId,
        name: `parent-preset-${seq}`,
        type: 'builtin',
        actions: [action],
        preset_parameters: { [param]: value },
      });
    expect(res.status).toBe(201);
  });
});
