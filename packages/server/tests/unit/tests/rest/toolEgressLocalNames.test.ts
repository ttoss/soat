import type dns from 'node:dns';
import dnsPromises from 'node:dns/promises';

import {
  type AgentToolTurn,
  startAgentToolTurn,
} from '../../fixtures/agentToolTurn';

// A local name is refused by name, before DNS: the resolver is made to answer a
// public address, so only the name can be why the call is refused.

describe('POST /api/v1/tools/{tool_id}/call — local host names', () => {
  let turn: AgentToolTurn;

  beforeAll(async () => {
    turn = await startAgentToolTurn({ prefix: 'egressnames' });
  });

  beforeEach(() => {
    turn.target.reset();
    const publicAnswer = async (
      _hostname: string,
      _options: dns.LookupOptions
    ): Promise<dns.LookupAddress | dns.LookupAddress[]> => {
      return [{ address: '93.184.216.34', family: 4 }];
    };
    jest
      .spyOn(dnsPromises, 'lookup')
      .mockImplementation(publicAnswer as typeof dnsPromises.lookup);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await turn.close();
  });

  const call = (toolId: string) => {
    return turn.api().post(`/api/v1/tools/${toolId}/call`).send({});
  };

  test.each([
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://printer.local/status',
  ])('a tool target on %s returns 403 TOOL_EGRESS_BLOCKED', async (url) => {
    const tool = await turn.createTool({
      name: turn.unique('local'),
      parameters: { type: 'object', properties: {} },
      execute: { url, method: 'GET' },
    });

    const response = await call(tool.id);

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('TOOL_EGRESS_BLOCKED');
    expect(response.body.error.meta.tool_url).toBe(url);
  });

  test('a redirect to an *.internal host returns 403 TOOL_EGRESS_BLOCKED', async () => {
    const name = turn.unique('redirect');
    turn.target.reply(`/${name}`, {
      status: 307,
      headers: { Location: 'http://metadata.google.internal/' },
    });
    const tool = await turn.createTool({
      name,
      parameters: { type: 'object', properties: {} },
      execute: { url: `${turn.target.baseUrl}/${name}`, method: 'GET' },
    });

    const response = await call(tool.id);

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('TOOL_EGRESS_BLOCKED');
    expect(response.body.error.meta.tool_url).toBe(
      'http://metadata.google.internal/'
    );
  });
});
