import {
  type AgentToolTurn,
  startAgentToolTurn,
} from '../../fixtures/agentToolTurn';
import { testGrant } from '../../fixtures/bootstrap';
import {
  CREATE_PLAYBOOK_CASE_ACTION,
  createPlaybookCase,
  runCaseCreatingTurn,
} from '../../fixtures/playbookCase';

/**
 * A request serving an actor reaches only that actor's cases, whether or not
 * the builtin tool making it pins `actor_id`: here, a session turn of the
 * actor through a playbook tool with no `preset_parameters`.
 */

const DEFINITION = {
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

const ACTIONS = [
  'list-playbook-cases',
  'get-playbook-case',
  CREATE_PLAYBOOK_CASE_ACTION,
  'delete-playbook-case',
  'write-playbook-case-inputs',
  'list-playbook-case-executions',
];

type ToolResult = Record<string, unknown>;

describe('Playbook cases of a request serving an actor', () => {
  let turn: AgentToolTurn;
  let playbookId: string;
  let upstreamPlaybookId: string;
  let boundPlaybookId: string;
  let toolName: string;
  let agentId: string;
  let pinned: { toolName: string; agentId: string };
  let actorA: string;
  let actorB: string;
  let seq = 0;

  const newCase = async (
    body: Record<string, unknown> = {},
    playbook?: string
  ): Promise<string> => {
    seq += 1;
    const res = await createPlaybookCase({
      client: turn.api(),
      playbookId: playbook ?? playbookId,
      body: { subject: `served-${seq}`, ...body },
    });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  /** One session turn of `actorId` making `calls`; what each returned. */
  const actorTurn = async (args: {
    actorId: string;
    calls: Array<{ action: string; args: Record<string, unknown> }>;
    via?: { toolName: string; agentId: string };
  }): Promise<ToolResult[]> => {
    const via = args.via ?? { toolName, agentId };
    const session = await turn
      .api()
      .post('/api/v1/sessions')
      .send({ agent_id: via.agentId, actor_id: args.actorId });
    expect(session.status).toBe(201);
    const message = await turn
      .api()
      .post(`/api/v1/sessions/${session.body.id}/messages`)
      .send({
        message: JSON.stringify({
          calls: args.calls.map((call) => {
            return { name: `${via.toolName}_${call.action}`, args: call.args };
          }),
        }),
      });
    expect(message.status).toBe(201);
    const generated = await runCaseCreatingTurn(() => {
      return turn
        .api()
        .post(`/api/v1/sessions/${session.body.id}/generate?wait=true`)
        .send({});
    });
    expect(generated.status).toBe(200);
    expect(generated.body.status).toBe('completed');
    return JSON.parse(generated.body.content ?? '[]');
  };

  const oneCall = async (args: {
    actorId?: string;
    action: string;
    args: Record<string, unknown>;
  }): Promise<ToolResult> => {
    const [result] = await actorTurn({
      actorId: args.actorId ?? actorA,
      calls: [{ action: args.action, args: args.args }],
    });
    return result;
  };

  const errorCode = (result: ToolResult): unknown => {
    const error = result.error;
    return typeof error === 'object' && error !== null && 'code' in error
      ? error.code
      : undefined;
  };

  beforeAll(() => {
    process.env.PLAYBOOK_WORKER_DISABLED = 'true';
  });

  afterAll(() => {
    delete process.env.PLAYBOOK_WORKER_DISABLED;
  });

  beforeAll(async () => {
    turn = await startAgentToolTurn({ prefix: 'playbookservedactor' });
    const playbook = async (body: Record<string, unknown>) => {
      const res = await turn
        .api()
        .post('/api/v1/playbooks')
        .send({
          policy_ids: await testGrant({ token: turn.adminToken }),
          project_id: turn.projectId,
          name: turn.unique('served'),
          ...body,
        });
      expect(res.status).toBe(201);
      return res.body.id as string;
    };
    playbookId = await playbook({ definition: DEFINITION });
    upstreamPlaybookId = await playbook({ definition: DEFINITION });
    boundPlaybookId = await playbook({
      definition: {
        upstreams: [{ name: 'profile', playbook_id: upstreamPlaybookId }],
        nodes: [
          {
            id: 'profile',
            title: 'Profile',
            kind: 'upstream',
            upstream: { name: 'profile', node_id: 'revenue' },
            inputs: [],
          },
        ],
      },
    });
    const actor = async (name: string) => {
      const res = await turn
        .api()
        .post('/api/v1/actors')
        .send({ project_id: turn.projectId, name: turn.unique(name) });
      expect(res.status).toBe(201);
      return res.body.id as string;
    };
    actorA = await actor('A');
    actorB = await actor('B');
    const tool = await turn.createTool({
      type: 'builtin',
      execute: undefined,
      parameters: undefined,
      actions: ACTIONS,
    });
    toolName = tool.name;
    agentId = await turn.createAgent({
      tool_bindings: [{ tool_id: tool.id }],
    });
    const pinnedTool = await turn.createTool({
      type: 'builtin',
      execute: undefined,
      parameters: undefined,
      actions: [CREATE_PLAYBOOK_CASE_ACTION],
      preset_parameters: {
        actor_id: '{{context:actor_id}}',
        reuse_existing: true,
      },
    });
    pinned = {
      toolName: pinnedTool.name,
      agentId: await turn.createAgent({
        tool_bindings: [{ tool_id: pinnedTool.id }],
      }),
    };
  });

  afterAll(async () => {
    await turn.close();
  });

  const caseOf = async (actorId: string | null) => {
    return newCase(actorId ? { actor_id: actorId } : {});
  };

  describe('list-playbook-cases', () => {
    test("lists only the actor's cases", async () => {
      const mine = await caseOf(actorA);
      const theirs = await caseOf(actorB);
      const nobodys = await caseOf(null);

      const result = await oneCall({
        action: 'list-playbook-cases',
        args: { playbook_id: playbookId, limit: 100 },
      });
      const ids = (result.data as Array<{ id: string }>).map((row) => {
        return row.id;
      });
      expect(ids).toContain(mine);
      expect(ids).not.toContain(theirs);
      expect(ids).not.toContain(nobodys);
    });

    test('an actor_id of another actor is 400 PLAYBOOK_CASE_ACTOR_MISMATCH', async () => {
      const result = await oneCall({
        action: 'list-playbook-cases',
        args: { actor_id: actorB },
      });
      expect(errorCode(result)).toBe('PLAYBOOK_CASE_ACTOR_MISMATCH');
    });

    test('a request serving no actor lists every case', async () => {
      const theirs = await caseOf(actorB);
      const nobodys = await caseOf(null);
      const res = await turn
        .api()
        .get('/api/v1/playbook-cases')
        .query({ playbook_id: playbookId, limit: 100 });
      expect(res.status).toBe(200);
      const ids = res.body.data.map((row: { id: string }) => {
        return row.id;
      });
      expect(ids).toEqual(expect.arrayContaining([theirs, nobodys]));
    });
  });

  describe('a case operation', () => {
    test("reaches the actor's own case", async () => {
      const mine = await caseOf(actorA);
      const result = await oneCall({
        action: 'get-playbook-case',
        args: { case_id: mine },
      });
      expect(result.id).toBe(mine);
    });

    test.each([
      ['get-playbook-case', {}],
      ['list-playbook-case-executions', {}],
      [
        'write-playbook-case-inputs',
        {
          inputs: [
            {
              node_id: 'revenue',
              name: 'annual_revenue',
              value: 1,
              expected_revision: null,
            },
          ],
        },
      ],
      ['delete-playbook-case', {}],
    ])("%s of another actor's case is 404", async (action, extra) => {
      const theirs = await caseOf(actorB);
      const result = await oneCall({
        action,
        args: { case_id: theirs, ...extra },
      });
      expect(errorCode(result)).toBe('RESOURCE_NOT_FOUND');
    });

    test('get-playbook-case of a case of no actor is 404', async () => {
      const nobodys = await caseOf(null);
      const result = await oneCall({
        action: 'get-playbook-case',
        args: { case_id: nobodys },
      });
      expect(errorCode(result)).toBe('RESOURCE_NOT_FOUND');
    });
  });

  describe(CREATE_PLAYBOOK_CASE_ACTION, () => {
    test('with actor_id of the actor creates its case', async () => {
      const result = await oneCall({
        action: CREATE_PLAYBOOK_CASE_ACTION,
        args: {
          playbook_id: playbookId,
          subject: turn.unique('mine'),
          actor_id: actorA,
        },
      });
      expect(result.actor_id).toBe(actorA);
    });

    test.each([
      [
        'without actor_id',
        (): Record<string, string> => {
          return {};
        },
      ],
      [
        'with another actor',
        (): Record<string, string> => {
          return { actor_id: actorB };
        },
      ],
    ])('%s is 400 PLAYBOOK_CASE_ACTOR_MISMATCH', async (_label, owner) => {
      const result = await oneCall({
        action: CREATE_PLAYBOOK_CASE_ACTION,
        args: {
          playbook_id: playbookId,
          subject: turn.unique('refused'),
          ...owner(),
        },
      });
      expect(errorCode(result)).toBe('PLAYBOOK_CASE_ACTOR_MISMATCH');
    });

    test("reuse_existing returns the actor's own case, never another's", async () => {
      const subject = turn.unique('reuse');
      const theirs = await newCase({ actor_id: actorB, subject });
      const call = {
        action: CREATE_PLAYBOOK_CASE_ACTION,
        args: { playbook_id: playbookId, subject, actor_id: actorA },
      };
      const [first] = await actorTurn({
        actorId: actorA,
        calls: [{ ...call, args: { ...call.args, reuse_existing: true } }],
      });
      const [second] = await actorTurn({
        actorId: actorA,
        calls: [{ ...call, args: { ...call.args, reuse_existing: true } }],
      });
      expect(first.actor_id).toBe(actorA);
      expect(first.id).not.toBe(theirs);
      expect(second.id).toBe(first.id);
    });

    test('a tool pinned to the actor gets or creates its one case', async () => {
      const subject = turn.unique('pinned');
      const call = {
        action: CREATE_PLAYBOOK_CASE_ACTION,
        args: { playbook_id: playbookId, subject },
      };
      const [mine] = await actorTurn({
        actorId: actorA,
        calls: [call],
        via: pinned,
      });
      const [again] = await actorTurn({
        actorId: actorA,
        calls: [call],
        via: pinned,
      });
      const [theirs] = await actorTurn({
        actorId: actorB,
        calls: [call],
        via: pinned,
      });
      expect(mine.actor_id).toBe(actorA);
      expect(again.id).toBe(mine.id);
      expect(theirs.actor_id).toBe(actorB);
      expect(theirs.id).not.toBe(mine.id);
    });

    test("binding another actor's upstream case is refused", async () => {
      const theirs = await newCase({ actor_id: actorB }, upstreamPlaybookId);
      const result = await oneCall({
        action: CREATE_PLAYBOOK_CASE_ACTION,
        args: {
          playbook_id: boundPlaybookId,
          subject: turn.unique('bind'),
          actor_id: actorA,
          upstreams: { profile: theirs },
        },
      });
      expect(errorCode(result)).toBe('PLAYBOOK_CASE_UPSTREAM_INVALID');
    });
  });
});
