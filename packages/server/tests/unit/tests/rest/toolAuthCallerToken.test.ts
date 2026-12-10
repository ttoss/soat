import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';

import {
  type AgentToolTurn,
  startAgentToolTurn,
} from '../../fixtures/agentToolTurn';
import { secretSentinel } from '../../fixtures/secretSentinel';

const CALLER_TOKEN = secretSentinel({ label: 'caller-token' });

/**
 * An `http` tool with `execute.auth.type: caller_token` sends the token the
 * direct call's caller passed, only to an `https` origin the call lists, and on
 * no redirect. The target is a local `https` server with a self-signed
 * certificate, trusted for this file only.
 */

type Seen = { path: string; authorization?: string };

const selfSignedCert = (): { key: string; cert: string } => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caller-token-'));
  const keyPath = path.join(dir, 'key.pem');
  const certPath = path.join(dir, 'cert.pem');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-days',
      '1',
      '-subj',
      '/CN=127.0.0.1',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
    ],
    { stdio: 'ignore' }
  );
  const pair = {
    key: fs.readFileSync(keyPath, 'utf-8'),
    cert: fs.readFileSync(certPath, 'utf-8'),
  };
  fs.rmSync(dir, { recursive: true, force: true });
  return pair;
};

describe('execute.auth caller_token', () => {
  let turn: AgentToolTurn;
  let server: https.Server;
  let origin: string;
  const seen: Seen[] = [];
  const defaultCas = tls.getCACertificates('default');

  const callerTokenTool = async (toolPath = turn.unique('/api')) => {
    return turn.createTool({
      execute: {
        url: `${origin}${toolPath}`,
        method: 'POST',
        auth: { type: 'caller_token' },
      },
    });
  };

  const call = (args: { toolId: string; token?: string; origins?: string }) => {
    const request = turn
      .api()
      .post(`/api/v1/tools/${args.toolId}/call`)
      .send({ input: { amount: 1 } });
    if (args.token !== undefined) request.set('Caller-Token', args.token);
    if (args.origins !== undefined) {
      request.set('Caller-Token-Origins', args.origins);
    }
    return request;
  };

  beforeAll(async () => {
    const pair = selfSignedCert();
    tls.setDefaultCACertificates([...defaultCas, pair.cert]);
    server = https.createServer(pair, (req, res) => {
      const url = req.url ?? '/';
      seen.push({ path: url, authorization: req.headers.authorization });
      req.resume();
      if (url.startsWith('/redirect')) {
        res.writeHead(307, { Location: '/landed' });
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    origin = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
    turn = await startAgentToolTurn({ prefix: 'callertoken' });
  });

  beforeEach(() => {
    seen.length = 0;
  });

  afterAll(async () => {
    tls.setDefaultCACertificates(defaultCas);
    await new Promise((resolve) => {
      server.close(resolve);
    });
    await turn.close();
  });

  test("sends the caller's token to a listed origin", async () => {
    const tool = await callerTokenTool();

    const res = await call({
      toolId: tool.id,
      token: CALLER_TOKEN,
      origins: origin,
    });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(seen).toEqual([
      { path: expect.any(String), authorization: `Bearer ${CALLER_TOKEN}` },
    ]);
  });

  test('an unlisted origin fails TOOL_AUTH_FAILED and sends nothing', async () => {
    const tool = await callerTokenTool();

    const res = await call({
      toolId: tool.id,
      token: CALLER_TOKEN,
      origins: 'https://api.example.com',
    });

    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('TOOL_AUTH_FAILED');
    expect(res.body.error.meta.reason).toBe('caller_token_origin_not_listed');
    expect(JSON.stringify(res.body)).not.toContain(CALLER_TOKEN);
    expect(seen).toEqual([]);
  });

  test('a call without the token fails TOOL_AUTH_FAILED and sends nothing', async () => {
    const tool = await callerTokenTool();

    const res = await call({ toolId: tool.id });

    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('TOOL_AUTH_FAILED');
    expect(res.body.error.meta.reason).toBe('caller_token_required');
    expect(seen).toEqual([]);
  });

  test('the token follows no redirect, even to its own origin', async () => {
    const tool = await callerTokenTool('/redirect');

    const res = await call({
      toolId: tool.id,
      token: CALLER_TOKEN,
      origins: origin,
    });

    expect(res.status).toBe(200);
    expect(seen).toEqual([
      { path: '/redirect', authorization: `Bearer ${CALLER_TOKEN}` },
      { path: '/landed', authorization: undefined },
    ]);
  });

  test('400 when an origin is not https', async () => {
    const tool = await callerTokenTool();

    const res = await call({
      toolId: tool.id,
      token: CALLER_TOKEN,
      origins: 'http://127.0.0.1:1',
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(seen).toEqual([]);
  });

  test('400 when the token comes without its origins', async () => {
    const tool = await callerTokenTool();

    const res = await call({ toolId: tool.id, token: CALLER_TOKEN });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  test("a pipeline's step never receives the caller's token", async () => {
    const step = await callerTokenTool();
    const pipeline = await turn.createTool({
      type: 'pipeline',
      execute: undefined,
      parameters: undefined,
      pipeline: {
        steps: [{ id: 'one', tool_id: step.id, input: { amount: 1 } }],
      },
    });

    const res = await call({
      toolId: pipeline.id,
      token: CALLER_TOKEN,
      origins: origin,
    });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('PIPELINE_STEP_FAILED');
    expect(res.body.error.message).toMatch(/carries none/);
    expect(seen).toEqual([]);
  });
});
