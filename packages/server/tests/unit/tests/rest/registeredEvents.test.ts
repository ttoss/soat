import { registerEvents, unregisterEvents } from 'src/lib/eventCatalog';
import { parseEventRegistrations } from 'src/lib/eventRegistrations';
import {
  parseIamRegistrationConfig,
  registerIamRegistrations,
  unregisterIamRegistrations,
} from 'src/lib/iamRegistrations';
import { signToken } from 'src/lib/signedTokens';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { holdsThroughout, pollUntil } from '../../fixtures/poll';
import { authenticatedTestClient, testClient } from '../../testClient';

/**
 * A deployment registers its own events and publishes them into a project;
 * event triggers fire on them exactly as on the platform's own.
 */

const CONFIG = {
  types: [
    { type: 'repository', parents: ['project'] },
    { type: 'channel', parents: ['project'] },
  ],
  modules: [
    {
      module: 'repositories',
      resource_types: ['repository'],
      actions: [{ action: 'repositories:GetRepository' }],
    },
    {
      module: 'channels',
      resource_types: ['channel', 'session'],
      actions: [{ action: 'channels:GetChannelConversation' }],
    },
  ],
  events: [
    {
      resource_type: 'repository',
      read_action: 'repositories:GetRepository',
      events: [
        { event: 'repositories.pull_request_opened' },
        { event: 'repositories.pull_request_merged' },
      ],
    },
    {
      resource_type: 'actor',
      read_action: 'actors:GetActor',
      events: [{ event: 'conversations.started' }],
    },
    {
      resource_type: 'session',
      read_action: 'channels:GetChannelConversation',
      events: [{ event: 'channels.message_received' }],
    },
  ],
};

const REGISTERED = [
  'repositories.pull_request_opened',
  'repositories.pull_request_merged',
  'conversations.started',
  'channels.message_received',
];

const CAUSATION_HEADER = 'x-naturali-engine-causation';

type Firing = {
  status: string;
  input: Record<string, unknown> | null;
  error: { code: string } | null;
};

describe('Registered events', () => {
  let adminToken: string;
  let userToken: string;
  let projectId: string;
  let orchestrationId: string;
  let readsRepositoriesId: string;
  let startOnlyId: string;
  let seq = 0;

  const createPolicy = async (
    statement: Record<string, unknown>[]
  ): Promise<string> => {
    const res = await authenticatedTestClient(adminToken)
      .post('/api/v1/policies')
      .send({ document: { statement } });
    expect(res.status).toBe(201);
    return res.body.id;
  };

  const createTrigger = (fields: Record<string, unknown>) => {
    seq += 1;
    return authenticatedTestClient(adminToken)
      .post('/api/v1/triggers')
      .send({
        project_id: projectId,
        name: `regevt-${seq}`,
        type: 'event',
        target_type: 'orchestration',
        target_id: orchestrationId,
        policy_ids: [readsRepositoriesId],
        ...fields,
      });
  };

  const createdTrigger = async (
    fields: Record<string, unknown>
  ): Promise<string> => {
    const res = await createTrigger(fields);
    expect(res.status).toBe(201);
    return res.body.id;
  };

  const publish = (args: {
    body: Record<string, unknown>;
    token?: string;
    project?: string;
    causation?: string;
  }) => {
    const request = authenticatedTestClient(args.token ?? adminToken).post(
      `/api/v1/projects/${args.project ?? projectId}/events`
    );
    if (args.causation) request.set(CAUSATION_HEADER, args.causation);
    return request.send(args.body);
  };

  const listFirings = async (triggerId: string): Promise<Firing[]> => {
    const res = await authenticatedTestClient(adminToken).get(
      `/api/v1/trigger-firings?trigger_id=${triggerId}&limit=100`
    );
    expect(res.status).toBe(200);
    return res.body.data as Firing[];
  };

  const settledFirings = (triggerId: string): Promise<Firing[]> => {
    return pollUntil({
      read: async () => {
        return (await listFirings(triggerId)).filter((firing) => {
          return firing.status === 'completed' || firing.status === 'failed';
        });
      },
      done: (settled) => {
        return settled.length >= 1;
      },
    });
  };

  const noFirings = (triggerId: string): Promise<void> => {
    return holdsThroughout({
      read: () => {
        return listFirings(triggerId);
      },
      check: (firings) => {
        expect(firings).toEqual([]);
      },
    });
  };

  beforeAll(async () => {
    registerIamRegistrations({
      registrations: parseIamRegistrationConfig({
        config: CONFIG,
        source: 'test',
      }),
    });
    registerEvents({
      events: parseEventRegistrations({ config: CONFIG, source: 'test' }),
    });
    const setup = await setupProjectWithUsers({
      prefix: 'regevt',
      policyActions: ['projects:PublishProjectEvent'],
    });
    adminToken = setup.adminToken;
    userToken = setup.userToken;
    projectId = setup.projectId;

    const orchestration = await authenticatedTestClient(adminToken)
      .post('/api/v1/orchestrations')
      .send({
        project_id: projectId,
        name: 'regevt-orchestration',
        nodes: [{ id: 'noop', type: 'transform', expression: 42 }],
        edges: [],
      });
    expect(orchestration.status).toBe(201);
    orchestrationId = orchestration.body.id;

    readsRepositoriesId = await createPolicy([
      {
        effect: 'Allow',
        action: ['orchestrations:StartRun', 'repositories:GetRepository'],
      },
    ]);
    startOnlyId = await createPolicy([
      { effect: 'Allow', action: ['orchestrations:StartRun'] },
    ]);
  });

  afterAll(() => {
    unregisterEvents({ events: REGISTERED });
    unregisterIamRegistrations({
      modules: ['repositories', 'channels'],
      types: ['repository', 'channel'],
    });
  });

  describe('POST /api/v1/projects/:project_id/events', () => {
    test('answers the published event as subscribers receive it (200)', async () => {
      const res = await publish({
        body: {
          event: 'repositories.pull_request_opened',
          resource_id: 'repo_one',
          data: { number: 7 },
        },
      });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: expect.any(String),
        event: 'repositories.pull_request_opened',
        project_id: projectId,
        resource_type: 'repository',
        resource_id: 'repo_one',
        srn: `srn:project/${projectId}/repository/repo_one`,
        data: { number: 7 },
        timestamp: expect.any(String),
      });
    });

    test('without a credential (401)', async () => {
      const res = await testClient
        .post(`/api/v1/projects/${projectId}/events`)
        .send({
          event: 'repositories.pull_request_opened',
          resource_id: 'repo_one',
        });

      expect(res.status).toBe(401);
    });

    test('a member granted the action is not the operator (403)', async () => {
      const res = await publish({
        token: userToken,
        body: {
          event: 'repositories.pull_request_opened',
          resource_id: 'repo_one',
        },
      });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    test.each(['documents.created', 'repositories.pull_request_reopened'])(
      'refuses %s, which the deployment does not register (400)',
      async (event) => {
        const res = await publish({ body: { event, resource_id: 'repo_one' } });

        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('EVENT_NOT_REGISTERED');
      }
    );

    test('refuses a resource_id no SRN step can hold (400)', async () => {
      const res = await publish({
        body: {
          event: 'repositories.pull_request_opened',
          resource_id: 'repo/one',
        },
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test('names a child type event under the parent_id it is published with (200)', async () => {
      const res = await publish({
        body: {
          event: 'channels.message_received',
          resource_id: 'sess_one',
          parent_id: 'agent_one',
          data: { text: 'hi' },
        },
      });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        event: 'channels.message_received',
        resource_type: 'session',
        resource_id: 'sess_one',
        srn: `srn:project/${projectId}/agent/agent_one/session/sess_one`,
      });
    });

    test('refuses a child type event without parent_id (400)', async () => {
      const res = await publish({
        body: { event: 'channels.message_received', resource_id: 'sess_one' },
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.message).toContain('parent_id');
    });

    test('refuses a parent_id no SRN step can hold (400)', async () => {
      const res = await publish({
        body: {
          event: 'channels.message_received',
          resource_id: 'sess_one',
          parent_id: 'agent/one',
        },
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.message).toContain('parent_id');
    });

    test('refuses parent_id on a project type event (400)', async () => {
      const res = await publish({
        body: {
          event: 'repositories.pull_request_opened',
          resource_id: 'repo_one',
          parent_id: 'agent_one',
        },
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.message).toContain('parent_id');
    });

    test('an unknown project (404)', async () => {
      const res = await publish({
        project: 'proj_doesnotexist0000',
        body: {
          event: 'repositories.pull_request_opened',
          resource_id: 'repo_one',
        },
      });

      expect(res.status).toBe(404);
    });
  });

  describe('event triggers on a registered event', () => {
    test('fire with the event envelope as input', async () => {
      const triggerId = await createdTrigger({
        events: ['repositories.pull_request_merged'],
      });

      const published = await publish({
        body: {
          event: 'repositories.pull_request_merged',
          resource_id: 'repo_fire',
          data: { base: 'main' },
        },
      });
      expect(published.status).toBe(200);

      const [firing] = await settledFirings(triggerId);
      expect(firing.status).toBe('completed');
      expect(firing.input).toMatchObject({
        id: published.body.id,
        event: 'repositories.pull_request_merged',
        srn: `srn:project/${projectId}/repository/repo_fire`,
        data: { base: 'main' },
      });
    });

    test('match a namespace pattern', async () => {
      const triggerId = await createdTrigger({ events: ['repositories.*'] });

      await publish({
        body: {
          event: 'repositories.pull_request_opened',
          resource_id: 'repo_wild',
        },
      });

      const [firing] = await settledFirings(triggerId);
      expect(firing.input).toMatchObject({
        event: 'repositories.pull_request_opened',
      });
    });

    test('do not fire when event_data does not match', async () => {
      const triggerId = await createdTrigger({
        events: ['repositories.pull_request_merged'],
        event_data: { base: 'main' },
      });

      await publish({
        body: {
          event: 'repositories.pull_request_merged',
          resource_id: 'repo_data',
          data: { base: 'develop' },
        },
      });

      await noFirings(triggerId);
    });

    test('do not fire once the policies no longer read the resource', async () => {
      const policyId = await createPolicy([
        {
          effect: 'Allow',
          action: ['orchestrations:StartRun', 'repositories:GetRepository'],
        },
      ]);
      const triggerId = await createdTrigger({
        events: ['repositories.pull_request_merged'],
        policy_ids: [policyId],
      });
      const narrowed = await authenticatedTestClient(adminToken)
        .put(`/api/v1/policies/${policyId}`)
        .send({
          document: {
            statement: [
              { effect: 'Allow', action: ['orchestrations:StartRun'] },
            ],
          },
        });
      expect(narrowed.status).toBe(200);

      await publish({
        body: {
          event: 'repositories.pull_request_merged',
          resource_id: 'repo_unread',
        },
      });

      await noFirings(triggerId);
    });

    test('a published event carrying the trigger in its chain is refused', async () => {
      const triggerId = await createdTrigger({
        events: ['repositories.pull_request_opened'],
      });

      await publish({
        causation: signToken({
          typ: 'causation',
          claims: { chain: [triggerId] },
          expiresInSeconds: 60,
        }),
        body: {
          event: 'repositories.pull_request_opened',
          resource_id: 'repo_loop',
        },
      });

      const [firing] = await settledFirings(triggerId);
      expect(firing.status).toBe('failed');
      expect(firing.error?.code).toBe('TRIGGER_CAUSATION_LIMIT');
    });
  });

  describe('event triggers on a child type event', () => {
    test("hear the parent they read and not another parent's", async () => {
      const policyId = await createPolicy([
        { effect: 'Allow', action: ['orchestrations:StartRun'] },
        {
          effect: 'Allow',
          action: ['channels:GetChannelConversation'],
          resource: [`srn:project/${projectId}/agent/agent_a/session/*`],
        },
      ]);
      const triggerId = await createdTrigger({
        events: ['channels.message_received'],
        event_resources: [`srn:project/${projectId}/agent/agent_a/session/*`],
        policy_ids: [policyId],
      });

      const other = await publish({
        body: {
          event: 'channels.message_received',
          resource_id: 'sess_b',
          parent_id: 'agent_b',
        },
      });
      expect(other.status).toBe(200);
      const own = await publish({
        body: {
          event: 'channels.message_received',
          resource_id: 'sess_a',
          parent_id: 'agent_a',
        },
      });
      expect(own.status).toBe(200);

      const [firing] = await settledFirings(triggerId);
      expect(firing.input).toMatchObject({
        id: own.body.id,
        srn: `srn:project/${projectId}/agent/agent_a/session/sess_a`,
      });
      await holdsThroughout({
        read: () => {
          return listFirings(triggerId);
        },
        check: (firings) => {
          expect(firings).toHaveLength(1);
        },
      });
    });

    test('refuse at write policies that read no session of the parent subscribed (400)', async () => {
      const policyId = await createPolicy([
        { effect: 'Allow', action: ['orchestrations:StartRun'] },
        {
          effect: 'Allow',
          action: ['channels:GetChannelConversation'],
          resource: [`srn:project/${projectId}/agent/agent_a/session/*`],
        },
      ]);

      const res = await createTrigger({
        events: ['channels.message_received'],
        event_resources: [`srn:project/${projectId}/agent/agent_b/session/*`],
        policy_ids: [policyId],
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('EVENTS_UNREADABLE');
    });
  });

  describe('POST /api/v1/triggers with a registered event', () => {
    test('refuses policies that cannot read the registered resource (400)', async () => {
      const res = await createTrigger({
        events: ['repositories.pull_request_merged'],
        policy_ids: [startOnlyId],
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('EVENTS_UNREADABLE');
      expect(res.body.error.meta.unread).toEqual([
        {
          namespace: 'repositories',
          action: 'repositories:GetRepository',
          resource: `srn:project/${projectId}/repository`,
        },
      ]);
    });

    test('refuses a pattern no registered event in the namespace matches (400)', async () => {
      const res = await createTrigger({
        events: ['repositories.pull_request_mergd'],
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_EVENT_PATTERN');
    });

    test('a registered event in a platform namespace needs its own read', async () => {
      const policyId = await createPolicy([
        {
          effect: 'Allow',
          action: ['orchestrations:StartRun', 'conversations:GetConversation'],
        },
      ]);

      const res = await createTrigger({
        events: ['conversations.*'],
        policy_ids: [policyId],
      });

      expect(res.status).toBe(400);
      expect(res.body.error.meta.unread).toEqual([
        {
          namespace: 'conversations',
          action: 'actors:GetActor',
          resource: `srn:project/${projectId}/actor`,
        },
      ]);
    });
  });
});
