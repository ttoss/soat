import {
  type AgentToolTurn,
  startAgentToolTurn,
} from '../../fixtures/agentToolTurn';
import { testGrant } from '../../fixtures/bootstrap';
import { createPlaybookCase } from '../../fixtures/playbookCase';

/**
 * A case entry names the generation that wrote it and that generation's
 * session, and `list-generations?playbook_case_id=` answers them.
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

type Entry = {
  input: string | null;
  value: unknown;
  generation_id: string | null;
  session_id: string | null;
};

describe('Playbook case entries record their writing generation', () => {
  let turn: AgentToolTurn;
  let playbookId: string;
  let toolName: string;
  let agentId: string;
  let seq = 0;

  const newCase = async (): Promise<string> => {
    seq += 1;
    const res = await createPlaybookCase({
      client: turn.api(),
      playbookId,
      body: { subject: `entry-generation-${seq}` },
    });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const entriesOf = async (caseId: string): Promise<Entry[]> => {
    const res = await turn
      .api()
      .get(`/api/v1/playbook-cases/${caseId}/entries`);
    expect(res.status).toBe(200);
    return res.body.data as Entry[];
  };

  const inputWrite = (value: number) => {
    return {
      inputs: [
        {
          node_id: 'revenue',
          name: 'annual_revenue',
          value,
          expected_revision: null,
        },
      ],
    };
  };

  beforeAll(() => {
    process.env.PLAYBOOK_WORKER_DISABLED = 'true';
  });

  afterAll(() => {
    delete process.env.PLAYBOOK_WORKER_DISABLED;
  });

  beforeAll(async () => {
    turn = await startAgentToolTurn({ prefix: 'playbookentrygeneration' });
    const playbook = await turn
      .api()
      .post('/api/v1/playbooks')
      .send({
        policy_ids: await testGrant({ token: turn.adminToken }),
        project_id: turn.projectId,
        name: turn.unique('entries'),
        definition: DEFINITION,
      });
    expect(playbook.status).toBe(201);
    playbookId = playbook.body.id;
    const tool = await turn.createTool({
      type: 'builtin',
      execute: undefined,
      parameters: undefined,
      actions: ['write-playbook-case-inputs'],
    });
    toolName = tool.name;
    agentId = await turn.createAgent({
      tool_bindings: [{ tool_id: tool.id }],
    });
  });

  afterAll(async () => {
    await turn.close();
  });

  test('a session turn writing through the case tool names its generation and session', async () => {
    const caseId = await newCase();
    const session = await turn
      .api()
      .post('/api/v1/sessions')
      .send({ agent_id: agentId });
    expect(session.status).toBe(201);
    const message = await turn
      .api()
      .post(`/api/v1/sessions/${session.body.id}/messages`)
      .send({
        message: JSON.stringify({
          calls: [
            {
              name: `${toolName}_write-playbook-case-inputs`,
              args: { case_id: caseId, ...inputWrite(7) },
            },
          ],
        }),
      });
    expect(message.status).toBe(201);
    const generated = await turn
      .api()
      .post(`/api/v1/sessions/${session.body.id}/generate?wait=true`)
      .send({});
    expect(generated.status).toBe(200);
    expect(generated.body.status).toBe('completed');

    const [entry] = await entriesOf(caseId);
    expect(entry).toMatchObject({
      input: 'annual_revenue',
      value: 7,
      generation_id: generated.body.generation_id,
      session_id: session.body.id,
    });

    const listed = await turn
      .api()
      .get(`/api/v1/generations?playbook_case_id=${caseId}`);
    expect(listed.status).toBe(200);
    expect(
      listed.body.data.map((generation: { id: string }) => {
        return generation.id;
      })
    ).toEqual([generated.body.generation_id]);
  });

  test('a direct API write names no generation or session', async () => {
    const caseId = await newCase();
    const written = await turn
      .api()
      .post(`/api/v1/playbook-cases/${caseId}/inputs`)
      .send(inputWrite(3));
    expect(written.status).toBe(200);

    const [entry] = await entriesOf(caseId);
    expect(entry).toMatchObject({
      value: 3,
      generation_id: null,
      session_id: null,
    });

    const listed = await turn
      .api()
      .get(`/api/v1/generations?playbook_case_id=${caseId}`);
    expect(listed.status).toBe(200);
    expect(listed.body.data).toEqual([]);
  });

  test('a case outside the caller scope lists no generation', async () => {
    const listed = await turn
      .api()
      .get('/api/v1/generations?playbook_case_id=pbk_case_doesnotexist0000');
    expect(listed.status).toBe(200);
    expect(listed.body.data).toEqual([]);
  });
});
