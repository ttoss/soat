import dns from 'node:dns';
import dnsPromises from 'node:dns/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { parseEgressAllowlist } from '@ttoss/egress';
import {
  egressGuardedFetch,
  fetchWithEgressGuard,
  getEgressAllowlist,
} from 'src/lib/egressFetch';

/**
 * Starts an HTTP server bound to loopback and resolves its port. Loopback is
 * the point: every destination in this file is one the guard blocks by
 * default, so the allowlist is what the assertions actually exercise.
 */
const startServer = async (
  handler: Parameters<typeof createServer>[1]
): Promise<{ server: Server; port: number; origin: string }> => {
  const server = createServer(handler);
  await new Promise<void>((resolve) => {
    return server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  return { server, port, origin: `http://127.0.0.1:${port}` };
};

const closeServer = (server: Server): Promise<void> => {
  return new Promise<void>((resolve) => {
    server.close(() => {
      return resolve();
    });
  });
};

/**
 * DNS is external I/O, so it is the one thing mocked here: `checked` answers
 * the guard's check, `connected` every lookup after it — a rebinding resolver.
 */
const answerDns = (args: { checked: string; connected: string }): void => {
  const family = (address: string): number => {
    return address.includes(':') ? 6 : 4;
  };
  const checked = async (
    _hostname: string,
    _options: dns.LookupOptions
  ): Promise<dns.LookupAddress | dns.LookupAddress[]> => {
    return [{ address: args.checked, family: family(args.checked) }];
  };
  const connected = (
    _hostname: string,
    options: dns.LookupOptions,
    callback: (
      error: NodeJS.ErrnoException | null,
      address: string | dns.LookupAddress[],
      family?: number
    ) => void
  ): void => {
    const address = args.connected;
    if (options.all) {
      callback(null, [{ address, family: family(address) }]);
      return;
    }
    callback(null, address, family(address));
  };
  jest
    .spyOn(dnsPromises, 'lookup')
    .mockImplementation(checked as typeof dnsPromises.lookup);
  jest.spyOn(dns, 'lookup').mockImplementation(connected as typeof dns.lookup);
};

describe('fetchWithEgressGuard', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('getEgressAllowlist', () => {
    const original = process.env.TOOL_EGRESS_ALLOWED_HOSTS;

    afterEach(() => {
      if (original === undefined) {
        delete process.env.TOOL_EGRESS_ALLOWED_HOSTS;
        return;
      }
      process.env.TOOL_EGRESS_ALLOWED_HOSTS = original;
    });

    test('reads the deployment env var and re-parses when it changes', () => {
      delete process.env.TOOL_EGRESS_ALLOWED_HOSTS;
      expect(getEgressAllowlist()).toEqual({ hosts: [], cidrs: [] });

      process.env.TOOL_EGRESS_ALLOWED_HOSTS = 'server:5047';
      expect(getEgressAllowlist().hosts).toEqual([
        { host: 'server', port: 5047, wildcard: false },
      ]);

      // Same value again must come back identical (the cached parse).
      expect(getEgressAllowlist().hosts).toEqual([
        { host: 'server', port: 5047, wildcard: false },
      ]);
    });

    test('throws on a malformed env value instead of allowing nothing silently', () => {
      process.env.TOOL_EGRESS_ALLOWED_HOSTS = '10.0.0.0/99';
      expect(() => {
        return getEgressAllowlist();
      }).toThrow(/TOOL_EGRESS_ALLOWED_HOSTS/);
    });
  });

  describe('fetchWithEgressGuard', () => {
    test('blocks a loopback target that is not allowlisted', async () => {
      const { server, origin } = await startServer((_req, res) => {
        res.end('reached');
      });
      try {
        await expect(
          fetchWithEgressGuard(
            origin,
            {},
            {
              allowlist: parseEgressAllowlist(undefined),
            }
          )
        ).rejects.toMatchObject({ code: 'TOOL_EGRESS_BLOCKED' });
      } finally {
        await closeServer(server);
      }
    });

    test('reaches an allowlisted loopback target', async () => {
      const { server, origin, port } = await startServer((_req, res) => {
        res.end('reached');
      });
      try {
        const response = await fetchWithEgressGuard(
          origin,
          {},
          { allowlist: parseEgressAllowlist(`127.0.0.1:${port}`) }
        );
        await expect(response.text()).resolves.toBe('reached');
      } finally {
        await closeServer(server);
      }
    });

    test('blocks a redirect that leaves the allowlist', async () => {
      // The test that proves the guard is not cosmetic: the first hop is
      // allowed, and the destination is only reachable via the Location header.
      const target = await startServer((_req, res) => {
        res.end('SECRET');
      });
      const redirector = await startServer((_req, res) => {
        res.writeHead(302, { Location: target.origin });
        res.end();
      });
      try {
        await expect(
          fetchWithEgressGuard(
            redirector.origin,
            {},
            { allowlist: parseEgressAllowlist(`127.0.0.1:${redirector.port}`) }
          )
        ).rejects.toMatchObject({ code: 'TOOL_EGRESS_BLOCKED' });
      } finally {
        await closeServer(redirector.server);
        await closeServer(target.server);
      }
    });

    test('follows a redirect that stays inside the allowlist', async () => {
      const target = await startServer((_req, res) => {
        res.end('final');
      });
      const redirector = await startServer((_req, res) => {
        res.writeHead(302, { Location: `${target.origin}/next` });
        res.end();
      });
      try {
        const response = await fetchWithEgressGuard(
          redirector.origin,
          { method: 'POST', body: 'payload' },
          { allowlist: parseEgressAllowlist('127.0.0.1') }
        );
        await expect(response.text()).resolves.toBe('final');
      } finally {
        await closeServer(redirector.server);
        await closeServer(target.server);
      }
    });

    test('follows a relative Location header', async () => {
      const { server, origin } = await startServer((req, res) => {
        if (req.url === '/start') {
          res.writeHead(302, { Location: '/done' });
          res.end();
          return;
        }
        res.end('relative-ok');
      });
      try {
        const response = await fetchWithEgressGuard(
          `${origin}/start`,
          {},
          { allowlist: parseEgressAllowlist('127.0.0.1') }
        );
        await expect(response.text()).resolves.toBe('relative-ok');
      } finally {
        await closeServer(server);
      }
    });

    test('drops the Authorization header when a redirect changes origin', async () => {
      let receivedAuth: string | undefined;
      const target = await startServer((req, res) => {
        receivedAuth = req.headers.authorization;
        res.end('done');
      });
      const redirector = await startServer((_req, res) => {
        res.writeHead(302, { Location: target.origin });
        res.end();
      });
      try {
        await fetchWithEgressGuard(
          redirector.origin,
          { headers: { Authorization: 'Bearer super-secret' } },
          { allowlist: parseEgressAllowlist('127.0.0.1') }
        );
        expect(receivedAuth).toBeUndefined();
      } finally {
        await closeServer(redirector.server);
        await closeServer(target.server);
      }
    });

    test('keeps the Authorization header on a same-origin redirect', async () => {
      let receivedAuth: string | undefined;
      const { server, origin } = await startServer((req, res) => {
        if (req.url === '/start') {
          res.writeHead(302, { Location: '/done' });
          res.end();
          return;
        }
        receivedAuth = req.headers.authorization;
        res.end('done');
      });
      try {
        await fetchWithEgressGuard(
          `${origin}/start`,
          { headers: { Authorization: 'Bearer keep-me' } },
          { allowlist: parseEgressAllowlist('127.0.0.1') }
        );
        expect(receivedAuth).toBe('Bearer keep-me');
      } finally {
        await closeServer(server);
      }
    });

    test('turns a 303 into a GET and drops the body', async () => {
      let method: string | undefined;
      const { server, origin } = await startServer((req, res) => {
        if (req.url === '/start') {
          res.writeHead(303, { Location: '/done' });
          res.end();
          return;
        }
        method = req.method;
        res.end('done');
      });
      try {
        await fetchWithEgressGuard(
          `${origin}/start`,
          { method: 'POST', body: 'payload' },
          { allowlist: parseEgressAllowlist('127.0.0.1') }
        );
        expect(method).toBe('GET');
      } finally {
        await closeServer(server);
      }
    });

    test('preserves the method and body across a 307', async () => {
      let seen: { method?: string; body?: string } = {};
      const { server, origin } = await startServer((req, res) => {
        if (req.url === '/start') {
          res.writeHead(307, { Location: '/done' });
          res.end();
          return;
        }
        let body = '';
        req.on('data', (chunk) => {
          body += String(chunk);
        });
        req.on('end', () => {
          seen = { method: req.method, body };
          res.end('done');
        });
      });
      try {
        await fetchWithEgressGuard(
          `${origin}/start`,
          { method: 'POST', body: 'payload' },
          { allowlist: parseEgressAllowlist('127.0.0.1') }
        );
        expect(seen).toEqual({ method: 'POST', body: 'payload' });
      } finally {
        await closeServer(server);
      }
    });

    test('blocks a redirect to an unparseable Location', async () => {
      const { server, origin } = await startServer((_req, res) => {
        res.writeHead(302, { Location: 'http://[not a host]/x' });
        res.end();
      });
      try {
        await expect(
          fetchWithEgressGuard(
            origin,
            {},
            {
              allowlist: parseEgressAllowlist('127.0.0.1'),
            }
          )
        ).rejects.toMatchObject({ code: 'TOOL_EGRESS_BLOCKED' });
      } finally {
        await closeServer(server);
      }
    });

    test('gives up after too many redirects', async () => {
      const { server, origin } = await startServer((_req, res) => {
        res.writeHead(302, { Location: '/loop' });
        res.end();
      });
      try {
        await expect(
          fetchWithEgressGuard(
            origin,
            {},
            {
              allowlist: parseEgressAllowlist('127.0.0.1'),
            }
          )
        ).rejects.toMatchObject({ code: 'TOOL_EGRESS_BLOCKED' });
      } finally {
        await closeServer(server);
      }
    });

    test('blocks a host that re-resolves to loopback after the check', async () => {
      let reached = false;
      const { server, port } = await startServer((_req, res) => {
        reached = true;
        res.end('SECRET');
      });
      answerDns({ checked: '93.184.216.34', connected: '127.0.0.1' });
      try {
        await expect(
          fetchWithEgressGuard(
            `http://rebind.example:${port}/`,
            {},
            { allowlist: parseEgressAllowlist(undefined) }
          )
        ).rejects.toMatchObject({ code: 'TOOL_EGRESS_BLOCKED' });
        expect(reached).toBe(false);
      } finally {
        await closeServer(server);
      }
    });

    test('reaches a hostname whose address a CIDR entry allows', async () => {
      const { server, port } = await startServer((_req, res) => {
        res.end('reached');
      });
      answerDns({ checked: '127.0.0.1', connected: '127.0.0.1' });
      try {
        const response = await fetchWithEgressGuard(
          `http://internal.example:${port}/`,
          {},
          { allowlist: parseEgressAllowlist('127.0.0.0/8') }
        );
        await expect(response.text()).resolves.toBe('reached');
      } finally {
        await closeServer(server);
      }
    });

    test('reaches a host listed by name whatever it resolves to', async () => {
      const { server, port } = await startServer((_req, res) => {
        res.end('reached');
      });
      answerDns({ checked: '127.0.0.1', connected: '127.0.0.1' });
      try {
        const response = await fetchWithEgressGuard(
          `http://internal.example:${port}/`,
          {},
          { allowlist: parseEgressAllowlist('internal.example') }
        );
        await expect(response.text()).resolves.toBe('reached');
      } finally {
        await closeServer(server);
      }
    });

    test('returns a 3xx without a Location header as-is', async () => {
      const { server, origin } = await startServer((_req, res) => {
        res.writeHead(304);
        res.end();
      });
      try {
        const response = await fetchWithEgressGuard(
          origin,
          {},
          { allowlist: parseEgressAllowlist('127.0.0.1') }
        );
        expect(response.status).toBe(304);
      } finally {
        await closeServer(server);
      }
    });
  });

  // A URL's `{{secret:}}` references are resolved before the guard sees it, and
  // a refusal's message and meta reach the caller: neither may carry the value.
  describe('fetchWithEgressGuard secret redaction', () => {
    const SECRET_ID = 'sec_redactme01';
    const SECRET = 'Sk-Live-Token9';
    const secrets = new Map([[SECRET_ID, SECRET]]);
    const none = parseEgressAllowlist(undefined);

    const expectRedacted = async (call: Promise<unknown>): Promise<void> => {
      const error: unknown = await call.then(
        () => {
          throw new Error('expected a refusal');
        },
        (error_: unknown) => {
          return error_;
        }
      );
      expect(error).toMatchObject({ code: 'TOOL_EGRESS_BLOCKED' });
      const text = JSON.stringify({
        message: error instanceof Error ? error.message : undefined,
        meta:
          error instanceof Error && 'meta' in error ? error.meta : undefined,
      });
      expect(text.toLowerCase()).not.toContain(SECRET.toLowerCase());
      expect(text).toContain(`{{secret:${SECRET_ID}}}`);
    };

    test('an invalid URL', async () => {
      await expectRedacted(
        fetchWithEgressGuard(
          `http://[${SECRET}/x`,
          {},
          {
            allowlist: none,
            secrets,
          }
        )
      );
    });

    test('a literal address that is not publicly routable', async () => {
      await expectRedacted(
        fetchWithEgressGuard(
          `http://127.0.0.1:1/x?key=${SECRET}`,
          {},
          {
            allowlist: none,
            secrets,
          }
        )
      );
    });

    test('a host that does not resolve', async () => {
      await expectRedacted(
        fetchWithEgressGuard(
          `http://${SECRET}.invalid/x`,
          {},
          {
            allowlist: none,
            secrets,
          }
        )
      );
    });

    test('a host that resolves to a private address', async () => {
      answerDns({ checked: '10.0.0.1', connected: '10.0.0.1' });
      await expectRedacted(
        fetchWithEgressGuard(
          `http://${SECRET}.example/x`,
          {},
          {
            allowlist: none,
            secrets,
          }
        )
      );
    });

    test('a host that resolves to a private address at connect', async () => {
      answerDns({ checked: '8.8.8.8', connected: '127.0.0.1' });
      await expectRedacted(
        fetchWithEgressGuard(
          `http://${SECRET}.example:8080/x`,
          {},
          {
            allowlist: none,
            secrets,
          }
        )
      );
    });

    test('a redirect to an invalid Location', async () => {
      const { server, origin } = await startServer((_req, res) => {
        res.writeHead(302, { Location: 'http://[bad' });
        res.end();
      });
      try {
        await expectRedacted(
          fetchWithEgressGuard(
            `${origin}/x?key=${SECRET}`,
            {},
            {
              allowlist: parseEgressAllowlist('127.0.0.1'),
              secrets,
            }
          )
        );
      } finally {
        await closeServer(server);
      }
    });

    test('a redirect hop that leaves the allowlist', async () => {
      const { server, origin, port } = await startServer((req, res) => {
        res.writeHead(302, { Location: `http://10.255.255.1${req.url}` });
        res.end();
      });
      try {
        await expectRedacted(
          fetchWithEgressGuard(
            `${origin}/${SECRET}`,
            {},
            {
              allowlist: parseEgressAllowlist(`127.0.0.1:${port}`),
              secrets,
            }
          )
        );
      } finally {
        await closeServer(server);
      }
    });

    test('too many redirects', async () => {
      const { server, origin } = await startServer((req, res) => {
        res.writeHead(302, { Location: req.url ?? '/' });
        res.end();
      });
      try {
        await expectRedacted(
          fetchWithEgressGuard(
            `${origin}/loop?key=${SECRET}`,
            {},
            {
              allowlist: parseEgressAllowlist('127.0.0.1'),
              secrets,
            }
          )
        );
      } finally {
        await closeServer(server);
      }
    });
  });
});

describe('egressGuardedFetch', () => {
  const originalAllowlist = process.env.TOOL_EGRESS_ALLOWED_HOSTS;

  afterEach(() => {
    if (originalAllowlist === undefined) {
      delete process.env.TOOL_EGRESS_ALLOWED_HOSTS;
      return;
    }
    process.env.TOOL_EGRESS_ALLOWED_HOSTS = originalAllowlist;
  });

  test('refuses a loopback destination given as a string', async () => {
    delete process.env.TOOL_EGRESS_ALLOWED_HOSTS;
    await expect(
      egressGuardedFetch('http://127.0.0.1:9/models')
    ).rejects.toMatchObject({ code: 'TOOL_EGRESS_BLOCKED' });
  });

  test('refuses the cloud metadata address given as a URL', async () => {
    delete process.env.TOOL_EGRESS_ALLOWED_HOSTS;
    await expect(
      egressGuardedFetch(new URL('http://169.254.169.254/latest/meta-data/'))
    ).rejects.toMatchObject({ code: 'TOOL_EGRESS_BLOCKED' });
  });

  test('refuses a loopback destination given as a Request', async () => {
    delete process.env.TOOL_EGRESS_ALLOWED_HOSTS;
    await expect(
      egressGuardedFetch(
        new Request('http://10.0.0.1/v1/chat', {
          method: 'POST',
          body: JSON.stringify({ prompt: 'hi' }),
        })
      )
    ).rejects.toMatchObject({ code: 'TOOL_EGRESS_BLOCKED' });
  });

  test('names the destination without calling it a tool target', async () => {
    delete process.env.TOOL_EGRESS_ALLOWED_HOSTS;
    await expect(
      egressGuardedFetch('http://127.0.0.1:9/models')
    ).rejects.toThrow(/^Request target/);
  });

  test('refuses a scheme it does not make requests on', async () => {
    await expect(
      egressGuardedFetch('file:///etc/passwd')
    ).rejects.toMatchObject({ code: 'TOOL_EGRESS_BLOCKED' });
  });

  test('reaches an allowlisted destination and preserves method and body', async () => {
    const received: { method?: string; body?: string; auth?: string } = {};
    const { server, origin } = await startServer((req, res) => {
      received.method = req.method;
      received.auth = req.headers.authorization;
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => {
        return chunks.push(chunk);
      });
      req.on('end', () => {
        received.body = Buffer.concat(chunks).toString('utf-8');
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"ok":true}');
      });
    });
    process.env.TOOL_EGRESS_ALLOWED_HOSTS = '127.0.0.1';

    try {
      const response = await egressGuardedFetch(`${origin}/v1/models`, {
        method: 'POST',
        headers: { authorization: 'Bearer key', 'content-type': 'text/plain' },
        body: 'payload',
      });
      await expect(response.json()).resolves.toEqual({ ok: true });
      expect(received).toMatchObject({
        method: 'POST',
        body: 'payload',
        auth: 'Bearer key',
      });
    } finally {
      await closeServer(server);
    }
  });

  test('carries a Request body through to the destination', async () => {
    let body = '';
    const { server, origin } = await startServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => {
        return chunks.push(chunk);
      });
      req.on('end', () => {
        body = Buffer.concat(chunks).toString('utf-8');
        res.writeHead(200);
        res.end('done');
      });
    });
    process.env.TOOL_EGRESS_ALLOWED_HOSTS = '127.0.0.1';

    try {
      const response = await egressGuardedFetch(
        new Request(`${origin}/v1/messages`, {
          method: 'POST',
          body: '{"model":"m"}',
        })
      );
      await expect(response.text()).resolves.toBe('done');
      expect(body).toBe('{"model":"m"}');
    } finally {
      await closeServer(server);
    }
  });
});
