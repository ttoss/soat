import crypto from 'node:crypto';

import { db } from 'src/db';
import { resolutionFor } from 'src/errors/resolutions';
import { EVENT_READ_ACTIONS } from 'src/lib/eventReadActions';
import { sweepDueWebhookDeliveries } from 'src/lib/webhookDispatcher';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { pollFor, pollGet, pollUntil } from '../../fixtures/poll';
import { authenticatedTestClient } from '../../testClient';

/**
 * Webhook delivery driven by the event flow: `POST /api/v1/files` emits
 * `files.created`, the dispatcher writes a delivery row and attempts it, and
 * every later attempt is the outbox sweep's — the scheduler tick, driven here
 * by hand because unit tests never import `server.ts`. Outcomes are read back
 * through `GET /api/v1/webhook-deliveries`.
 *
 * `fetch` is the outbound HTTP boundary and is stubbed per URL. Every webhook
 * in the project sees every later test's file, so each assertion selects the
 * delivery for the file its own test created.
 */

type Delivery = {
  id: string;
  status: string;
  status_code: number | null;
  attempts: number;
  next_attempt_at: string | null;
  response_body: string | null;
  payload: { resource_id?: string } & Record<string, unknown>;
};

type FetchInit = {
  method?: string;
  headers?: ConstructorParameters<typeof Headers>[0];
  body?: string;
};

describe('Webhook delivery', () => {
  let adminToken: string;
  let userToken: string;
  let projectId: string;
  /** The user's own policy, which reads every event's resource. */
  let userPolicyId: string;
  let fetchMock: jest.SpyInstance;
  let seq = 0;

  const asUser = () => {
    return authenticatedTestClient(userToken);
  };

  const createWebhook = async (args: {
    url: string;
    events: string[];
    policyId?: string;
    filter?: Record<string, unknown>;
  }): Promise<{ id: string; secret: string }> => {
    seq += 1;
    const res = await asUser()
      .post('/api/v1/webhooks')
      .send({
        project_id: projectId,
        name: `delivery-hook-${seq}`,
        url: args.url,
        events: args.events,
        policy_ids: [args.policyId ?? userPolicyId],
        ...args.filter,
      });
    expect(res.status).toBe(201);
    return { id: res.body.id, secret: res.body.secret };
  };

  const createFile = async (): Promise<string> => {
    seq += 1;
    const res = await asUser()
      .post('/api/v1/files')
      .send({ project_id: projectId, filename: `delivery-${seq}.txt` });
    expect(res.status).toBe(201);
    return res.body.id;
  };

  const deliveryFor = async (args: {
    webhookId: string;
    fileId: string;
  }): Promise<Delivery | undefined> => {
    const res = await asUser().get(
      `/api/v1/webhook-deliveries?webhook_id=${args.webhookId}&limit=100`
    );
    expect(res.status).toBe(200);
    return (res.body.data as Delivery[]).find((delivery) => {
      return delivery.payload.resource_id === args.fileId;
    });
  };

  /** Polls the delivery through the API until `done` holds. */
  const waitForDelivery = (args: {
    webhookId: string;
    fileId: string;
    done: (delivery: Delivery) => boolean;
  }): Promise<Delivery> => {
    return pollFor({
      read: () => {
        return deliveryFor(args);
      },
      pick: (delivery) => {
        return delivery && args.done(delivery) ? delivery : undefined;
      },
    });
  };

  const callsTo = (url: string): FetchInit[] => {
    return fetchMock.mock.calls
      .filter(([calledUrl]) => {
        return calledUrl === url;
      })
      .map(([, init]) => {
        return init as FetchInit;
      });
  };

  /** Polls until `url` has been called `count` times. */
  const waitForCalls = async (url: string, count: number) => {
    await pollUntil({
      read: () => {
        return callsTo(url).length;
      },
      done: (calls) => {
        return calls >= count;
      },
    });
  };

  const header = (init: FetchInit, name: string) => {
    return new Headers(init.headers).get(name);
  };

  const signatureTimestamp = (init: FetchInit) => {
    return Number(
      (header(init, 'X-Naturali-Engine-Signature') ?? '')
        .split(',')[0]
        .slice('t='.length)
    );
  };

  /** A sweep clock past any backoff this suite schedules. */
  const pastAnyBackoff = () => {
    return new Date(Date.now() + 10 * 60 * 1000);
  };

  const rejectFor = (url: string) => {
    fetchMock.mockImplementation((calledUrl: string) => {
      if (calledUrl === url) return Promise.reject(new Error('unreachable'));
      return Promise.resolve(new Response('{}', { status: 200 }));
    });
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'whdelivery',
      policyActions: [
        ...new Set(Object.values(EVENT_READ_ACTIONS)),
        'files:CreateFile',
        'webhooks:CreateWebhook',
        'webhooks:ListWebhookDeliveries',
        'webhooks:GetWebhookDelivery',
        'webhooks:RedeliverWebhookDelivery',
      ],
      createNoPermUser: false,
    });
    adminToken = setup.adminToken;
    userToken = setup.userToken;
    projectId = setup.projectId;
    userPolicyId = setup.policyId;
  });

  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch').mockImplementation(() => {
      return Promise.resolve(new Response('{"ok":true}', { status: 200 }));
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('POST /api/v1/files → a subscribed webhook', () => {
    test('receives one signed, snake_case envelope, recorded as completed', async () => {
      const url = 'https://example.com/delivery-envelope';
      const webhook = await createWebhook({ url, events: ['files.created'] });

      const fileId = await createFile();
      const delivery = await waitForDelivery({
        webhookId: webhook.id,
        fileId,
        done: (d) => {
          return d.status === 'completed';
        },
      });

      expect(delivery.attempts).toBe(1);
      expect(delivery.status_code).toBe(200);
      expect(delivery.next_attempt_at).toBeNull();

      const calls = callsTo(url);
      expect(calls).toHaveLength(1);
      const [init] = calls;
      expect(init.method).toBe('POST');
      expect(header(init, 'X-Naturali-Engine-Event')).toBe('files.created');
      expect(header(init, 'X-Naturali-Engine-Delivery')).toBe(delivery.id);

      const body = JSON.parse(init.body as string);
      expect(body).toEqual({
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        event: 'files.created',
        project_id: projectId,
        resource_type: 'file',
        resource_id: fileId,
        srn: `srn:project/${projectId}/file/${fileId}`,
        path: expect.stringMatching(/^\//),
        data: expect.objectContaining({ id: fileId }),
        timestamp: expect.any(String),
      });
      expect(header(init, 'X-Naturali-Engine-Event-Id')).toBe(body.id);

      // One scheme under one header: a second header offers a subscriber a
      // name to guess wrong, and a bare-body scheme has no replay bound.
      const signature = header(init, 'X-Naturali-Engine-Signature') ?? '';
      expect(signature).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
      expect(header(init, 'X-Naturali-Engine-Signature-V2')).toBeNull();

      const [timestampPart, digestPart] = signature.split(',');
      const timestamp = timestampPart.slice('t='.length);
      expect(digestPart.slice('v1='.length)).toBe(
        crypto
          .createHmac('sha256', webhook.secret)
          .update(`${timestamp}.${init.body}`)
          .digest('hex')
      );
      // The timestamp bounds a replay, so it is the send time, not a constant.
      expect(Math.abs(Date.now() / 1000 - Number(timestamp))).toBeLessThan(120);
    });

    test('NATURALI_ENGINE_HEADER_PREFIX renames every header the delivery sends', async () => {
      const saved = process.env.NATURALI_ENGINE_HEADER_PREFIX;
      process.env.NATURALI_ENGINE_HEADER_PREFIX = 'X-Acme-';
      try {
        const url = 'https://example.com/delivery-prefixed';
        const webhook = await createWebhook({ url, events: ['files.created'] });

        const fileId = await createFile();
        const delivery = await waitForDelivery({
          webhookId: webhook.id,
          fileId,
          done: (d) => {
            return d.status === 'completed';
          },
        });

        const [init] = callsTo(url);
        expect(header(init, 'X-Acme-Event')).toBe('files.created');
        expect(header(init, 'X-Acme-Delivery')).toBe(delivery.id);
        expect(header(init, 'X-Acme-Event-Id')).toBe(delivery.payload.id);
        expect(header(init, 'X-Acme-Signature')).toMatch(
          /^t=\d+,v1=[0-9a-f]{64}$/
        );
        expect(header(init, 'X-Naturali-Engine-Event')).toBeNull();
        expect(header(init, 'X-Naturali-Engine-Signature')).toBeNull();
      } finally {
        if (saved === undefined)
          delete process.env.NATURALI_ENGINE_HEADER_PREFIX;
        else process.env.NATURALI_ENGINE_HEADER_PREFIX = saved;
      }
    });

    test('matches exact, prefix and `*` patterns and skips the rest', async () => {
      const urls = {
        star: 'https://example.com/delivery-star',
        prefix: 'https://example.com/delivery-prefix',
        otherVerb: 'https://example.com/delivery-other-verb',
        otherNamespace: 'https://example.com/delivery-other-namespace',
      };
      const star = await createWebhook({ url: urls.star, events: ['*'] });
      const prefix = await createWebhook({
        url: urls.prefix,
        events: ['files.*'],
      });
      const otherVerb = await createWebhook({
        url: urls.otherVerb,
        events: ['files.deleted'],
      });
      const otherNamespace = await createWebhook({
        url: urls.otherNamespace,
        events: ['agents.*'],
      });

      const fileId = await createFile();
      const settled = (d: Delivery) => {
        return d.status === 'completed';
      };
      await waitForDelivery({ webhookId: star.id, fileId, done: settled });
      await waitForDelivery({ webhookId: prefix.id, fileId, done: settled });

      // Matching runs in one pass before any row is written, so once a
      // matched row exists every webhook has had its chance to match.
      expect(
        await deliveryFor({ webhookId: otherVerb.id, fileId })
      ).toBeUndefined();
      expect(
        await deliveryFor({ webhookId: otherNamespace.id, fileId })
      ).toBeUndefined();
    });

    test('a webhook whose policy stops reading the resource receives nothing', async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [{ effect: 'Allow', action: ['files:GetFile'] }],
          },
        });
      expect(res.status).toBe(201);
      const blind = await createWebhook({
        url: 'https://example.com/delivery-blind',
        events: ['files.created'],
        policyId: res.body.id,
      });
      const narrowed = await authenticatedTestClient(adminToken)
        .put(`/api/v1/policies/${res.body.id}`)
        .send({
          document: {
            statement: [
              { effect: 'Allow', action: ['webhooks:GetWebhookDelivery'] },
            ],
          },
        });
      expect(narrowed.status).toBe(200);
      const witness = await createWebhook({
        url: 'https://example.com/delivery-witness',
        events: ['files.created'],
      });

      const fileId = await createFile();
      await waitForDelivery({
        webhookId: witness.id,
        fileId,
        done: (d) => {
          return d.status === 'completed';
        },
      });

      // Matching runs in one pass before any row is written.
      expect(
        await deliveryFor({ webhookId: blind.id, fileId })
      ).toBeUndefined();
    });

    test('event_resources and event_data narrow which events are delivered', async () => {
      const otherResource = await createWebhook({
        url: 'https://example.com/delivery-other-resource',
        events: ['files.created'],
        filter: { event_resources: [`srn:project/${projectId}/document/*`] },
      });
      const otherData = await createWebhook({
        url: 'https://example.com/delivery-other-data',
        events: ['files.created'],
        filter: { event_data: { filename: 'never.txt' } },
      });
      const matching = await createWebhook({
        url: 'https://example.com/delivery-matching-filter',
        events: ['files.created'],
        filter: {
          event_resources: [`srn:project/${projectId}/file/*`],
          event_data: { filename: { gte: 'delivery-' } },
        },
      });

      const fileId = await createFile();
      await waitForDelivery({
        webhookId: matching.id,
        fileId,
        done: (d) => {
          return d.status === 'completed';
        },
      });

      expect(
        await deliveryFor({ webhookId: otherResource.id, fileId })
      ).toBeUndefined();
      expect(
        await deliveryFor({ webhookId: otherData.id, fileId })
      ).toBeUndefined();
    });
  });

  describe('a secret already stored', () => {
    // AES-256-GCM under the test SECRETS_ENCRYPTION_KEY, base64 of
    // iv | tag | ciphertext: the layout every stored secret is in.
    const STORED_SECRET = 'whsec-fixture-stored-before';
    const STORED_CIPHERTEXT =
      'BwcHBwcHBwcHBwcHZQaeQgguOL7JVZw7qObTNQqg264LC2ZLn8MOJBX4moOu9USnB6sGcAbNSw==';

    test('signs the delivery with the value it decrypts to', async () => {
      const url = 'https://example.com/delivery-stored-secret';
      const webhook = await createWebhook({ url, events: ['files.created'] });
      await db.Webhook.update(
        { secret: STORED_CIPHERTEXT },
        { where: { publicId: webhook.id } }
      );

      const fileId = await createFile();
      await waitForDelivery({
        webhookId: webhook.id,
        fileId,
        done: (d) => {
          return d.status === 'completed';
        },
      });

      const [init] = callsTo(url);
      const signature = header(init, 'X-Naturali-Engine-Signature') ?? '';
      const [timestampPart, digestPart] = signature.split(',');
      const timestamp = timestampPart.slice('t='.length);
      expect(digestPart.slice('v1='.length)).toBe(
        crypto
          .createHmac('sha256', STORED_SECRET)
          .update(`${timestamp}.${init.body}`)
          .digest('hex')
      );
    });
  });

  describe('a failing endpoint → the outbox sweep', () => {
    test('retries behind a backoff, re-signs each attempt, and fails at the cap', async () => {
      const url = 'https://example.com/delivery-retry';
      rejectFor(url);
      const webhook = await createWebhook({ url, events: ['files.created'] });

      // Every attempt opens a 10s abort timer; each must be cleared on the
      // rejecting path too, or it holds a handle open per attempt.
      const realSetTimeout = global.setTimeout;
      const realClearTimeout = global.clearTimeout;
      const openDeliveryTimers = new Set<ReturnType<typeof setTimeout>>();
      let deliveryTimers = 0;
      jest
        .spyOn(global, 'setTimeout')
        .mockImplementation(
          (callback: (...args: unknown[]) => void, ms?: number) => {
            const timer = realSetTimeout(callback, ms);
            if (ms === 10_000) {
              deliveryTimers += 1;
              openDeliveryTimers.add(timer);
            }
            return timer;
          }
        );
      jest
        .spyOn(global, 'clearTimeout')
        .mockImplementation(
          (timer?: string | number | ReturnType<typeof setTimeout>) => {
            if (typeof timer === 'object') openDeliveryTimers.delete(timer);
            realClearTimeout(timer);
          }
        );

      const fileId = await createFile();
      const first = await waitForDelivery({
        webhookId: webhook.id,
        fileId,
        done: (d) => {
          return d.attempts === 1;
        },
      });

      // The retry lives on the row, not in a loop in the emitting process.
      expect(first.status).toBe('queued');
      expect(first.status_code).toBeNull();
      expect(first.response_body).toBe('unreachable');
      expect(
        new Date(first.next_attempt_at as string).getTime()
      ).toBeGreaterThan(Date.now());
      expect(callsTo(url)).toHaveLength(1);

      // Not yet due: the backoff has not elapsed on the real clock.
      await sweepDueWebhookDeliveries({ now: new Date() });
      expect(callsTo(url)).toHaveLength(1);

      expect(
        await sweepDueWebhookDeliveries({ now: pastAnyBackoff() })
      ).toBeGreaterThan(0);
      await waitForDelivery({
        webhookId: webhook.id,
        fileId,
        done: (d) => {
          return d.attempts === 2;
        },
      });
      await sweepDueWebhookDeliveries({ now: pastAnyBackoff() });
      const exhausted = await waitForDelivery({
        webhookId: webhook.id,
        fileId,
        done: (d) => {
          return d.attempts === 3;
        },
      });

      expect(exhausted.status).toBe('failed');
      expect(exhausted.next_attempt_at).toBeNull();
      const calls = callsTo(url);
      expect(calls).toHaveLength(3);
      // Re-signed rather than replayed, so a tolerance window accepts a retry.
      expect(signatureTimestamp(calls[1])).toBeGreaterThanOrEqual(
        signatureTimestamp(calls[0])
      );

      // Terminal: a further sweep does not resurrect it.
      await sweepDueWebhookDeliveries({ now: pastAnyBackoff() });
      expect(callsTo(url)).toHaveLength(3);

      for (let i = 0; i < 200 && openDeliveryTimers.size > 0; i += 1) {
        await new Promise((resolve) => {
          return realSetTimeout(resolve, 10);
        });
      }
      expect(deliveryTimers).toBeGreaterThanOrEqual(3);
      expect(openDeliveryTimers.size).toBe(0);
    });

    test('a non-ok answer is recorded with its status and a bounded body', async () => {
      const url = 'https://example.com/delivery-chatty';
      fetchMock.mockImplementation((calledUrl: string) => {
        return Promise.resolve(
          calledUrl === url
            ? new Response('x'.repeat(50_000), { status: 502 })
            : new Response('{}', { status: 200 })
        );
      });
      const webhook = await createWebhook({ url, events: ['files.created'] });

      const fileId = await createFile();
      const delivery = await waitForDelivery({
        webhookId: webhook.id,
        fileId,
        done: (d) => {
          return d.attempts === 1;
        },
      });

      expect(delivery.status).toBe('queued');
      expect(delivery.status_code).toBe(502);
      // Tenant-written URL, body readable back: the row keeps the first KB.
      expect(delivery.response_body).toHaveLength(1024);
    });

    test('an oversized answer is read only as far as the stored prefix', async () => {
      const url = 'https://example.com/delivery-oversized';
      let pulled = 0;
      const oversized = () => {
        return new ReadableStream<Uint8Array>({
          pull: (controller) => {
            if (pulled >= 8 * 1024 * 1024) return controller.close();
            pulled += 65_536;
            controller.enqueue(new Uint8Array(65_536).fill(120));
          },
        });
      };
      fetchMock.mockImplementation((calledUrl: string) => {
        return Promise.resolve(
          calledUrl === url
            ? new Response(oversized(), { status: 502 })
            : new Response('{}', { status: 200 })
        );
      });
      const webhook = await createWebhook({ url, events: ['files.created'] });

      const fileId = await createFile();
      const delivery = await waitForDelivery({
        webhookId: webhook.id,
        fileId,
        done: (d) => {
          return d.attempts === 1;
        },
      });

      expect(delivery.response_body).toBe('x'.repeat(1024));
      expect(pulled).toBeLessThan(1024 * 1024);
    });

    test('an answer whose body cannot be read is recorded without one', async () => {
      const url = 'https://example.com/delivery-unreadable';
      fetchMock.mockImplementation((calledUrl: string) => {
        if (calledUrl !== url) {
          return Promise.resolve(new Response('{}', { status: 200 }));
        }
        // The connection drops after the status line.
        const body = new ReadableStream({
          start: (controller) => {
            controller.error(new Error('socket hang up'));
          },
        });
        return Promise.resolve(new Response(body, { status: 200 }));
      });
      const webhook = await createWebhook({ url, events: ['files.created'] });

      const fileId = await createFile();
      const delivery = await waitForDelivery({
        webhookId: webhook.id,
        fileId,
        done: (d) => {
          return d.status === 'completed';
        },
      });

      expect(delivery.status_code).toBe(200);
      expect(delivery.response_body).toBeNull();
    });

    test('a request past the delivery timeout is aborted and retried later', async () => {
      const url = 'https://example.com/delivery-timeout';
      fetchMock.mockImplementation((calledUrl: string, init?: FetchInit) => {
        if (calledUrl !== url) {
          return Promise.resolve(new Response('{}', { status: 200 }));
        }
        return new Promise((_resolve, reject) => {
          const { signal } = init as { signal: AbortSignal };
          signal.addEventListener('abort', () => {
            reject(new Error('This operation was aborted'));
          });
        });
      });
      // The 10s delivery timeout fires at once; every other timer is real.
      const realSetTimeout = global.setTimeout;
      jest
        .spyOn(global, 'setTimeout')
        .mockImplementation(
          (callback: (...args: unknown[]) => void, ms?: number) => {
            return realSetTimeout(callback, ms === 10_000 ? 0 : ms);
          }
        );
      const webhook = await createWebhook({ url, events: ['files.created'] });

      const fileId = await createFile();
      const delivery = await waitForDelivery({
        webhookId: webhook.id,
        fileId,
        done: (d) => {
          return d.attempts === 1;
        },
      });

      expect(delivery.status).toBe('queued');
      expect(delivery.response_body).toBe('This operation was aborted');
    });
  });

  describe('leases', () => {
    test('an attempt in flight is left alone until its lease lapses, then reclaimed', async () => {
      const url = 'https://example.com/delivery-stranded';
      // The first attempt never answers: the state a process that died
      // mid-request leaves behind is a leased row nobody finishes.
      let hangs = true;
      fetchMock.mockImplementation((calledUrl: string) => {
        if (calledUrl === url && hangs) {
          hangs = false;
          return new Promise(() => {});
        }
        return Promise.resolve(new Response('{}', { status: 200 }));
      });
      const webhook = await createWebhook({ url, events: ['files.created'] });

      const fileId = await createFile();
      await waitForDelivery({
        webhookId: webhook.id,
        fileId,
        done: () => {
          return callsTo(url).length === 1;
        },
      });

      // Inside the lease: another process is working on it.
      await sweepDueWebhookDeliveries({ now: new Date() });
      expect(callsTo(url)).toHaveLength(1);

      // Past the lease: nobody came back, so the sweep takes it over.
      await sweepDueWebhookDeliveries({
        now: new Date(Date.now() + 2 * 60 * 1000),
      });
      const delivery = await waitForDelivery({
        webhookId: webhook.id,
        fileId,
        done: (d) => {
          return d.status === 'completed';
        },
      });
      expect(delivery.attempts).toBe(1);
      expect(callsTo(url)).toHaveLength(2);
    });
  });

  describe('POST /api/v1/webhook-deliveries/:delivery_id/redeliver → the sweep', () => {
    test('sends the queued copy on the next tick', async () => {
      const url = 'https://example.com/delivery-redeliver';
      const webhook = await createWebhook({ url, events: ['files.created'] });
      const fileId = await createFile();
      const original = await waitForDelivery({
        webhookId: webhook.id,
        fileId,
        done: (d) => {
          return d.status === 'completed';
        },
      });

      const redeliver = await asUser().post(
        `/api/v1/webhook-deliveries/${original.id}/redeliver`
      );
      expect(redeliver.status).toBe(202);

      expect(
        await sweepDueWebhookDeliveries({ now: new Date() })
      ).toBeGreaterThanOrEqual(1);
      const copy = await pollGet({
        token: userToken,
        path: `/api/v1/webhook-deliveries/${redeliver.body.id}`,
        select: (body) => {
          return body;
        },
        predicate: (body) => {
          return body.status === 'completed';
        },
      });
      expect(copy.attempts).toBe(1);
      expect(callsTo(url)).toHaveLength(2);
    });

    test('carries the original event id in the body and X-Naturali-Engine-Event-Id', async () => {
      const url = 'https://example.com/delivery-redeliver-event-id';
      const webhook = await createWebhook({ url, events: ['files.created'] });
      const fileId = await createFile();
      const original = await waitForDelivery({
        webhookId: webhook.id,
        fileId,
        done: (d) => {
          return d.status === 'completed';
        },
      });

      const redeliver = await asUser().post(
        `/api/v1/webhook-deliveries/${original.id}/redeliver`
      );
      expect(redeliver.status).toBe(202);
      await sweepDueWebhookDeliveries({ now: new Date() });
      await waitForCalls(url, 2);

      const [first, second] = callsTo(url);
      const eventId = JSON.parse(first.body as string).id;
      expect(eventId).toEqual(expect.any(String));
      expect(JSON.parse(second.body as string).id).toBe(eventId);
      expect(header(first, 'X-Naturali-Engine-Event-Id')).toBe(eventId);
      expect(header(second, 'X-Naturali-Engine-Event-Id')).toBe(eventId);
      expect(header(second, 'X-Naturali-Engine-Delivery')).toBe(
        redeliver.body.id
      );
      expect(header(second, 'X-Naturali-Engine-Delivery')).not.toBe(
        header(first, 'X-Naturali-Engine-Delivery')
      );
    });

    test('a stored payload carrying no id is sent without X-Naturali-Engine-Event-Id', async () => {
      const url = 'https://example.com/delivery-redeliver-no-event-id';
      const webhook = await createWebhook({ url, events: ['files.created'] });
      const fileId = await createFile();
      const original = await waitForDelivery({
        webhookId: webhook.id,
        fileId,
        done: (d) => {
          return d.status === 'completed';
        },
      });
      // A stored payload whose envelope carries no `id`.
      const { id: _eventId, ...withoutId } = original.payload;
      await db.WebhookDelivery.update(
        { payload: withoutId },
        { where: { publicId: original.id } }
      );

      const redeliver = await asUser().post(
        `/api/v1/webhook-deliveries/${original.id}/redeliver`
      );
      expect(redeliver.status).toBe(202);
      await sweepDueWebhookDeliveries({ now: new Date() });
      await waitForCalls(url, 2);

      const [, second] = callsTo(url);
      expect(JSON.parse(second.body as string)).toEqual(withoutId);
      expect(header(second, 'X-Naturali-Engine-Event-Id')).toBeNull();
    });
  });

  describe('deliveries that can never succeed', () => {
    test('an undecryptable secret closes the delivery without a request', async () => {
      const url = 'https://example.com/delivery-bad-secret';
      const webhook = await createWebhook({ url, events: ['files.created'] });
      // The API always encrypts on write; this is a row written under a
      // different SECRETS_ENCRYPTION_KEY.
      await db.Webhook.update(
        { secret: 'not-valid-ciphertext' },
        { where: { publicId: webhook.id } }
      );

      const fileId = await createFile();
      const delivery = await waitForDelivery({
        webhookId: webhook.id,
        fileId,
        done: (d) => {
          return d.status === 'failed';
        },
      });

      // Never attempted: no attempt counted, no status code, and the recorded
      // failure, whose code's hint names the remedy.
      expect(delivery.attempts).toBe(0);
      expect(delivery.status_code).toBeNull();
      const { error } = JSON.parse(delivery.response_body ?? 'null');
      expect(error.code).toBe('SECRET_NOT_DECRYPTABLE');
      expect(resolutionFor({ code: error.code })).toMatch(/rotate/i);
      expect(callsTo(url)).toHaveLength(0);
    });

    test('a URL naming the deployment network is abandoned, never requested', async () => {
      const url = 'http://169.254.169.254/latest/meta-data/';
      const webhook = await createWebhook({ url, events: ['files.created'] });

      const fileId = await createFile();
      const delivery = await waitForDelivery({
        webhookId: webhook.id,
        fileId,
        done: (d) => {
          return d.status === 'failed';
        },
      });

      // No retry moves the URL, and each attempt would probe the host again.
      expect(delivery.attempts).toBe(0);
      expect(delivery.status_code).toBeNull();
      const { error } = JSON.parse(delivery.response_body ?? 'null');
      expect(error.code).toBe('TOOL_EGRESS_BLOCKED');
      expect(error.message).toMatch(/not publicly routable/i);
      expect(callsTo(url)).toHaveLength(0);
    });
  });
});
