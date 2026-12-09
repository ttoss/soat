import {
  type EgressAllowlist,
  EgressBlockedError,
  egressFetch,
  type EgressRedaction,
  type EgressTransport,
  parseEgressAllowlist,
} from '@ttoss/egress';

import { DomainError } from '../errors';

/**
 * Egress control for every destination a tenant can make the server request:
 * an `http`/`mcp` tool's target, a webhook URL, an AI provider's `base_url`, a
 * service-account key file's `token_uri`. Such a request reaches the public
 * internet and nothing else, unless `TOOL_EGRESS_ALLOWED_HOSTS` lists it; the
 * address and name rules, the redirect checks and the redaction are
 * `@ttoss/egress`'s.
 */

const ENV_VAR = 'TOOL_EGRESS_ALLOWED_HOSTS';

/**
 * What the messages call the destination. A webhook refused as a "tool target"
 * sends an operator to the wrong record, so non-tool callers name their own.
 */
const DEFAULT_NOUN = 'Tool target';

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

const toBlocked = (refusal: EgressBlockedError): DomainError => {
  const meta = {
    ...(refusal.url === undefined ? {} : { tool_url: refusal.url }),
    ...(refusal.address === undefined ? {} : { tool_address: refusal.address }),
  };
  return new DomainError(
    'TOOL_EGRESS_BLOCKED',
    refusal.message,
    Object.keys(meta).length > 0 ? meta : undefined
  );
};

type EgressFetchOptions = {
  allowlist?: EgressAllowlist;
  noun?: string;
  // Called right before each hop goes on the wire, after its check passed.
  onRequest?: () => void;
  // Headers of the caller's own that carry a credential, dropped on a
  // redirect to another origin.
  credentialHeaders?: readonly string[];
  // Headers dropped on every redirect, to any origin.
  strippedOnEveryRedirect?: readonly string[];
  // The `{{secret:}}` values resolved into `url`, by secret id: a refusal's
  // message and meta carry the reference in their place.
  secrets?: ReadonlyMap<string, string>;
};

/** Read on each call, so a test's replaced global `fetch` applies. */
const globalFetch: EgressTransport = (input, init) => {
  return globalThis.fetch(input, init);
};

/**
 * `fetch` with the egress guard on the URL, every redirect hop and the address
 * each connection dials. A refusal is `TOOL_EGRESS_BLOCKED`.
 */
export const fetchWithEgressGuard = async (
  url: string,
  init: RequestInit = {},
  options: EgressFetchOptions = {}
): Promise<Response> => {
  const redact: EgressRedaction[] = [
    ...(options.secrets ?? new Map<string, string>()),
  ].map(([id, value]) => {
    return { value, replacement: `{{secret:${id}}}` };
  });
  try {
    return await egressFetch({
      allowlist: options.allowlist ?? getEgressAllowlist(),
      noun: options.noun ?? DEFAULT_NOUN,
      onRequest: options.onRequest,
      credentialHeaders: options.credentialHeaders,
      strippedOnEveryRedirect: options.strippedOnEveryRedirect,
      redact,
      fetch: globalFetch,
    })(url, init);
  } catch (error) {
    if (!(error instanceof EgressBlockedError)) throw error;
    throw toBlocked(error);
  }
};

/**
 * A `Request` argument is flattened back into `(url, init)`: the guard follows
 * redirects itself, and re-issuing a hop needs a body it can send again, which
 * a `Request` whose stream is already consumed cannot give it.
 */
const toGuardedCall = async (
  input: Parameters<typeof fetch>[0],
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
