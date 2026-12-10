import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

import {
  type AgentToolTurn,
  startAgentToolTurn,
} from '../../fixtures/agentToolTurn';
import { createProjectPolicy } from '../../fixtures/bootstrap';
import { pollFor } from '../../fixtures/poll';
import { answerWith } from '../../fixtures/scriptedModel';
import { authenticatedTestClient } from '../../testClient';

/**
 * A streamed session turn carries the answer's text as the model writes it,
 * under the session's grant alone; step content stays trace detail. The
 * scripted model streams its answer one word per chunk.
 */

const AUDIENCE = 'https://api.example.com';
const ANSWER = 'The refund was approved and sent to your card.';

type Frame = { event?: string; data: string };

/** The frames of an SSE body, comments dropped. */
const framesOf = (text: string): Frame[] => {
  return text
    .split('\n\n')
    .map((block) => {
      const frame: Partial<Frame> = {};
      for (const line of block.split('\n')) {
        if (line.startsWith('event: ')) frame.event = line.slice(7);
        if (line.startsWith('data: ')) frame.data = line.slice(6);
      }
      return frame;
    })
    .filter((frame): frame is Frame => {
      return frame.data !== undefined;
    });
};

/** The text deltas of a stream, in order. */
const deltasOf = (frames: Frame[]): string[] => {
  return frames
    .filter((frame) => {
      return frame.event === undefined && frame.data !== '[DONE]';
    })
    .map((frame) => {
      const data = JSON.parse(frame.data) as {
        choices: Array<{ delta: { content: string } }>;
      };
      return data.choices[0].delta.content;
    });
};

const progressOf = (frames: Frame[]) => {
  return frames
    .filter((frame) => {
      return frame.event === 'progress';
    })
    .map((frame) => {
      return JSON.parse(frame.data) as { type: string; step: unknown };
    });
};

describe('POST /api/v1/sessions/:session_id/generate with stream', () => {
  let turn: AgentToolTurn;
  let agentId: string;
  const savedKey = process.env.TOOL_ASSERTION_PRIVATE_KEY;
  const savedAudience = process.env.ACTOR_TOKEN_AUDIENCE;

  const admin = () => {
    return authenticatedTestClient(turn.adminToken);
  };

  const openSession = async (args: { actorId?: string; agentId?: string }) => {
    const { actorId } = args;
    const res = await admin()
      .post('/api/v1/sessions')
      .send({
        agent_id: args.agentId ?? agentId,
        ...(actorId ? { actor_id: actorId } : {}),
      });
    expect(res.status).toBe(201);
    return res.body as { id: string; conversation_id: string };
  };

  /** The session's stored assistant message, once the turn has written it. */
  const storedAnswer = (conversationId: string): Promise<string> => {
    return pollFor({
      read: async () => {
        const res = await admin().get(
          `/api/v1/conversations/${conversationId}/messages`
        );
        expect(res.status).toBe(200);
        return res.body.data as Array<{ role: string; content: string }>;
      },
      pick: (messages) => {
        return messages.find((message) => {
          return message.role === 'assistant';
        })?.content;
      },
    });
  };

  /** One streamed turn on a fresh session, driven by `token`. */
  const streamTurn = async (args: {
    token: string;
    actorId?: string;
    agentId?: string;
    answer?: string;
  }) => {
    const session = await openSession(args);
    const message = await authenticatedTestClient(args.token)
      .post(`/api/v1/sessions/${session.id}/messages`)
      .send({ message: answerWith(args.answer ?? ANSWER).content });
    expect(message.status).toBe(201);

    const res = await authenticatedTestClient(args.token)
      .post(`/api/v1/sessions/${session.id}/generate`)
      .send({ stream: true });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
    const frames = framesOf(res.text);
    expect(frames.at(-1)?.data).toBe('[DONE]');
    return { session, frames };
  };

  beforeAll(async () => {
    process.env.ACTOR_TOKEN_AUDIENCE = AUDIENCE;
    process.env.TOOL_ASSERTION_PRIVATE_KEY = crypto
      .generateKeyPairSync('ed25519')
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString();
    turn = await startAgentToolTurn({ prefix: 'sessionstreamtext' });
    agentId = await turn.createAgent({});
  });

  afterAll(async () => {
    await turn.close();
    if (savedKey === undefined) delete process.env.TOOL_ASSERTION_PRIVATE_KEY;
    else process.env.TOOL_ASSERTION_PRIVATE_KEY = savedKey;
    if (savedAudience === undefined) delete process.env.ACTOR_TOKEN_AUDIENCE;
    else process.env.ACTOR_TOKEN_AUDIENCE = savedAudience;
  });

  describe('an actor token holding only the session actions', () => {
    const actorToken = async (): Promise<{
      token: string;
      actorId: string;
    }> => {
      const actor = await admin()
        .post('/api/v1/actors')
        .send({
          project_id: turn.projectId,
          name: turn.unique('actor'),
        });
      expect(actor.status).toBe(201);
      const policy = await createProjectPolicy({
        adminToken: turn.adminToken,
        projectId: turn.projectId,
        actions: ['agents:GetSession', 'agents:SendSessionMessage'],
      });
      const minted = await admin()
        .post('/api/v1/actor-tokens')
        .send({
          actor_id: actor.body.id,
          audience: AUDIENCE,
          policy_ids: [policy],
        });
      expect(minted.status).toBe(201);
      return { token: minted.body.access_token, actorId: actor.body.id };
    };

    test('receives the answer as text deltas that add up to the stored message', async () => {
      const { token, actorId } = await actorToken();

      const { session, frames } = await streamTurn({ token, actorId });

      const deltas = deltasOf(frames);
      expect(deltas.length).toBeGreaterThan(1);
      expect(deltas.join('')).toBe(ANSWER);
      expect(await storedAnswer(session.conversation_id)).toBe(deltas.join(''));
    });

    test('deltas precede the completed row; step content stays trace detail', async () => {
      const { token, actorId } = await actorToken();

      const { frames } = await streamTurn({ token, actorId });

      expect(deltasOf(frames).length).toBeGreaterThan(1);
      const progress = progressOf(frames);
      expect(progress.at(-1)?.type).toBe('generations.completed');
      const ended = progress.filter((event) => {
        return event.type === 'generations.step_ended';
      });
      expect(ended.length).toBeGreaterThan(0);
      for (const event of ended) expect(event.step).toBeNull();
      const lastDelta = frames.findLastIndex((frame) => {
        return frame.event === undefined && frame.data !== '[DONE]';
      });
      const completed = frames.findIndex((frame) => {
        return frame.event === 'progress' && frame.data.includes('completed');
      });
      expect(lastDelta).toBeLessThan(completed);
    });
  });

  test('an API key holding the session grant receives the same deltas', async () => {
    const policy = await createProjectPolicy({
      adminToken: turn.adminToken,
      projectId: turn.projectId,
      actions: ['agents:GetSession', 'agents:SendSessionMessage'],
    });
    const key = await admin()
      .post('/api/v1/api-keys')
      .send({
        name: turn.unique('key'),
        project_id: turn.projectId,
        policy_ids: [policy],
      });
    expect(key.status).toBe(201);

    const { session, frames } = await streamTurn({ token: key.body.key });

    const deltas = deltasOf(frames);
    expect(deltas.length).toBeGreaterThan(1);
    expect(deltas.join('')).toBe(ANSWER);
    expect(await storedAnswer(session.conversation_id)).toBe(ANSWER);
  });

  test('an output_schema agent streams its answer object as text', async () => {
    const answer = '{"decision": "approved", "channel": "card"}';
    const schemaAgent = await turn.createAgent({
      output_schema: {
        type: 'object',
        properties: {
          decision: { type: 'string' },
          channel: { type: 'string' },
        },
        required: ['decision', 'channel'],
      },
    });

    const { session, frames } = await streamTurn({
      token: turn.adminToken,
      agentId: schemaAgent,
      answer,
    });

    const deltas = deltasOf(frames);
    expect(deltas.length).toBeGreaterThan(1);
    expect(deltas.join('')).toBe(answer);
    expect(progressOf(frames).at(-1)?.type).toBe('generations.completed');
    expect(await storedAnswer(session.conversation_id)).toBe(answer);
  });

  test('a provider failure ends the stream on the failed row', async () => {
    const refusing = http.createServer((_req, res) => {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'model refused' } }));
    });
    await new Promise<void>((resolve) => {
      refusing.listen(0, '127.0.0.1', resolve);
    });
    try {
      const { port } = refusing.address() as AddressInfo;
      const provider = await admin()
        .post('/api/v1/ai-providers')
        .send({
          project_id: turn.projectId,
          name: turn.unique('refusing'),
          provider: 'ollama',
          default_model: 'stub-model',
          base_url: `http://127.0.0.1:${port}`,
        });
      expect(provider.status).toBe(201);
      const failingAgent = await turn.createAgent({
        ai_provider_id: provider.body.id,
      });

      const { frames } = await streamTurn({
        token: turn.adminToken,
        agentId: failingAgent,
      });

      expect(deltasOf(frames)).toEqual([]);
      expect(progressOf(frames).at(-1)?.type).toBe('generations.failed');
    } finally {
      await new Promise<void>((resolve) => {
        refusing.close(() => {
          resolve();
        });
      });
    }
  });
});
