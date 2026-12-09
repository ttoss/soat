import { lookup } from 'node:dns/promises';
import type { LookupFunction } from 'node:net';

import {
  assertEgressAllowed,
  createEgressLookup,
  DEFAULT_MAX_REDIRECTS,
  type EgressAllowlist,
  EgressBlockedError,
  parseEgressAllowlist,
} from '@ttoss/egress';
import { Agent } from 'undici';

import { DomainError } from '../errors';

/**
 * Egress control for every destination a tenant can make the server request:
 * an `http`/`mcp` tool's target, a webhook URL, an AI provider's `base_url`, a
 * service-account key file's `token_uri`. Such a request reaches the public
 * internet and nothing else, unless `TOOL_EGRESS_ALLOWED_HOSTS` lists it; the
 * address and name rules are `@ttoss/egress`'s.
 *
 * The request goes through the global `fetch`, so the redirect loop is kept
 * here: `@ttoss/egress`'s `egressFetch` sends through undici's own.
 */

const ENV_VAR = 'TOOL_EGRESS_ALLOWED_HOSTS';

/**
 * What the messages call the destination. A webhook refused as a "tool target"
 * sends an operator to the wrong record, so non-tool callers name their own.
 */
const DEFAULT_NOUN = 'Tool target';

/**
 * Headers that carry a credential and must not survive a redirect to another
 * origin. A tool's custom credential header cannot be recognized here, which
 * is why `execute.auth` exists rather than a hand-set header.
 */
const CREDENTIAL_HEADERS = [
  'authorization',
  'cookie',
  'proxy-authorization',
  'x-amz-security-token',
];

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

let cached: { raw: string | undefined; allowlist: EgressAllowlist } | undefined;

/**
 * The deployment's allowlist, parsed once per distinct env value. A malformed
 * entry throws on every call rather than being dropped: an operator who
 * believes they allowed an internal host and silently did not is the failure
 * the guard exists to prevent.
 */
export const getEgressAllowlist = (): EgressAllowlist => {
  const raw = process.env[ENV_VAR];
  if (!cached || cached.raw !== raw) {
    try {
      cached = { raw, allowlist: parseEgressAllowlist(raw) };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new DomainError('VALIDATION_FAILED', `${ENV_VAR}: ${detail}`);
    }
  }
  return cached.allowlist;
};

const escapePattern = (text: string): string => {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};

type Redaction = { value: string; replacement: string };

/**
 * Puts each `{{secret:}}` value back as its reference, case-blind and on the
 * percent-encoded form too (`URL` lowercases a host and encodes a path). Done
 * here, not through `@ttoss/egress`'s `redact`, because the redirect loop
 * raises refusals of its own.
 */
const redactText = (args: {
  text: string;
  redact: readonly Redaction[];
}): string => {
  let text = args.text;
  for (const { value, replacement } of args.redact) {
    for (const form of new Set([value, encodeURIComponent(value)])) {
      if (form === '') continue;
      text = text.replace(new RegExp(escapePattern(form), 'gi'), () => {
        return replacement;
      });
    }
  }
  return text;
};

const toBlocked = (args: {
  refusal: EgressBlockedError;
  redact: readonly Redaction[];
}): DomainError => {
  const { refusal, redact } = args;
  const clean = (text: string): string => {
    return redactText({ text, redact });
  };
  const meta = {
    ...(refusal.url === undefined ? {} : { tool_url: clean(refusal.url) }),
    ...(refusal.address === undefined ? {} : { tool_address: refusal.address }),
  };
  return new DomainError(
    'TOOL_EGRESS_BLOCKED',
    clean(refusal.message),
    Object.keys(meta).length > 0 ? meta : undefined
  );
};

type PinnedAgent = {
  agent: Agent;
  // Hostname → the refusal its connect-time lookup raised, read back by the
  // hop that failed: `fetch` wraps the lookup's error in its own, and in a
  // sandboxed realm (a test VM) re-creates it as a plain `Error`.
  refused: Map<string, EgressBlockedError>;
};

const pinnedAgents = new WeakMap<EgressAllowlist, PinnedAgent>();

const pinnedAgent = (allowlist: EgressAllowlist): PinnedAgent => {
  let pinned = pinnedAgents.get(allowlist);
  if (!pinned) {
    const refused = new Map<string, EgressBlockedError>();
    const egressLookup = createEgressLookup({ allowlist });
    const recordingLookup: LookupFunction = (hostname, options, callback) => {
      egressLookup(hostname, options, (error, ...answer) => {
        if (error instanceof EgressBlockedError) refused.set(hostname, error);
        callback(error, ...answer);
      });
    };
    pinned = {
      agent: new Agent({ connect: { lookup: recordingLookup } }),
      refused,
    };
    pinnedAgents.set(allowlist, pinned);
  }
  return pinned;
};

type Hop = {
  url: string;
  allowlist: EgressAllowlist;
  noun: string;
};

/**
 * Checks one hop, then sends it. A verdict that rested on DNS is checked again
 * at connect, on the address the socket dials (a rebinding resolver answers
 * the check and the connection differently).
 */
const sendHop = async (
  hop: Hop & { onRequest?: () => void; init: RequestInit }
): Promise<Response> => {
  let resolvedByDns = false;
  await assertEgressAllowed({
    url: hop.url,
    allowlist: hop.allowlist,
    noun: hop.noun,
    lookup: (hostname) => {
      resolvedByDns = true;
      return lookup(hostname, { all: true, verbatim: true });
    },
  });
  hop.onRequest?.();
  if (!resolvedByDns) return fetch(hop.url, hop.init);

  // Node's `fetch` takes `dispatcher`; the DOM `RequestInit` type does not
  // declare it, and a declared variable is not held to excess properties.
  const pinned = pinnedAgent(hop.allowlist);
  const init: RequestInit & { dispatcher: Agent } = {
    ...hop.init,
    dispatcher: pinned.agent,
  };
  try {
    return await fetch(hop.url, init);
  } catch (error) {
    const { hostname } = new URL(hop.url);
    const refusal = pinned.refused.get(hostname);
    if (!refusal) throw error;
    pinned.refused.delete(hostname);
    throw new EgressBlockedError({
      reason: refusal.reason,
      message: `${hop.noun} ${refusal.message}`,
      host: refusal.host,
      url: hop.url,
      address: refusal.address,
    });
  }
};

const nextRequest = (args: {
  status: number;
  from: URL;
  to: URL;
  method: string;
  body: RequestInit['body'];
  headers: Headers;
  options: EgressFetchOptions;
}): { method: string; body: RequestInit['body']; headers: Headers } => {
  const headers = new Headers(args.headers);
  for (const header of args.options.strippedOnEveryRedirect ?? []) {
    headers.delete(header);
  }
  if (args.from.origin !== args.to.origin) {
    for (const header of CREDENTIAL_HEADERS) headers.delete(header);
    for (const header of args.options.credentialHeaders ?? []) {
      headers.delete(header);
    }
  }
  // 307/308 preserve the method and body; 301/302/303 degrade to GET, which is
  // what every HTTP client does and what a tool's target will expect.
  if (args.status === 307 || args.status === 308) {
    return { method: args.method, body: args.body, headers };
  }
  headers.delete('content-type');
  headers.delete('content-length');
  return { method: 'GET', body: undefined, headers };
};

type EgressFetchOptions = {
  allowlist?: EgressAllowlist;
  noun?: string;
  // Called right before each hop goes on the wire, after its check passed.
  onRequest?: () => void;
  // Headers of the caller's own that carry a credential, dropped with
  // `CREDENTIAL_HEADERS` on a redirect to another origin.
  credentialHeaders?: readonly string[];
  // Headers dropped on every redirect, to any origin.
  strippedOnEveryRedirect?: readonly string[];
  // The `{{secret:}}` values resolved into `url`, by secret id: a refusal's
  // message and meta carry the reference in their place.
  secrets?: ReadonlyMap<string, string>;
};

const followRedirects = async (args: {
  url: string;
  init: RequestInit;
  options: EgressFetchOptions;
  hop: Hop;
}): Promise<Response> => {
  const { url, init, options } = args;
  let currentUrl = url;
  let method = init.method ?? 'GET';
  let body = init.body;
  let headers = new Headers(init.headers);

  for (let count = 0; count <= DEFAULT_MAX_REDIRECTS; count += 1) {
    const response = await sendHop({
      ...args.hop,
      url: currentUrl,
      onRequest: options.onRequest,
      init: { ...init, method, body, headers, redirect: 'manual' },
    });

    const location = response.headers.get('location');
    if (location === null || !REDIRECT_STATUSES.has(response.status)) {
      return response;
    }

    let target: URL;
    try {
      target = new URL(location, currentUrl);
    } catch {
      throw new EgressBlockedError({
        reason: 'redirect',
        message: `${args.hop.noun} redirected to an invalid Location "${location}".`,
        url: currentUrl,
      });
    }

    const next = nextRequest({
      status: response.status,
      from: new URL(currentUrl),
      to: target,
      method,
      body,
      headers,
      options,
    });
    method = next.method;
    body = next.body;
    headers = next.headers;
    currentUrl = target.toString();
  }

  throw new EgressBlockedError({
    reason: 'too_many_redirects',
    message: `${args.hop.noun} exceeded ${DEFAULT_MAX_REDIRECTS} redirects; giving up rather than following further.`,
    url,
  });
};

/**
 * `fetch` with the egress guard applied to the initial URL and to every
 * redirect hop. Redirects are followed manually: `redirect: 'follow'` would
 * reach the `Location` target without any check. A refusal is
 * `TOOL_EGRESS_BLOCKED`.
 */
export const fetchWithEgressGuard = async (
  url: string,
  init: RequestInit = {},
  options: EgressFetchOptions = {}
): Promise<Response> => {
  const redact: Redaction[] = [
    ...(options.secrets ?? new Map<string, string>()),
  ].map(([id, value]) => {
    return { value, replacement: `{{secret:${id}}}` };
  });
  try {
    return await followRedirects({
      url,
      init,
      options,
      hop: {
        url,
        allowlist: options.allowlist ?? getEgressAllowlist(),
        noun: options.noun ?? DEFAULT_NOUN,
      },
    });
  } catch (error) {
    if (!(error instanceof EgressBlockedError)) throw error;
    throw toBlocked({ refusal: error, redact });
  }
};

/**
 * A `Request` argument is flattened back into `(url, init)`: the guard follows
 * redirects itself, and re-issuing a hop needs a body it can send again, which
 * a `Request` whose stream is already consumed cannot give it.
 */
const toGuardedCall = async (
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<{ url: string; init: RequestInit }> => {
  if (typeof input === 'string') return { url: input, init: init ?? {} };
  if (input instanceof URL) return { url: input.href, init: init ?? {} };

  const request = new Request(input, init);
  const bodyless = request.method === 'GET' || request.method === 'HEAD';
  return {
    url: request.url,
    init: {
      method: request.method,
      headers: request.headers,
      signal: request.signal,
      ...(bodyless ? {} : { body: await request.arrayBuffer() }),
    },
  };
};

/**
 * `fetch` for an outbound request whose destination a tenant chose but which
 * is not a tool call: above all the AI SDK's provider requests, whose host
 * comes from a provider's `base_url` or its `config`. Every AI SDK provider
 * takes a `fetch`, so handing it this one puts those requests behind the guard.
 */
export const egressGuardedFetch: typeof fetch = async (input, init) => {
  const call = await toGuardedCall(input, init);
  return fetchWithEgressGuard(call.url, call.init, { noun: 'Request target' });
};
