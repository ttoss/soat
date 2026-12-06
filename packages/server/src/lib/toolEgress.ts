import { lookup as lookupEach } from 'node:dns';
import { lookup } from 'node:dns/promises';
import type { LookupFunction } from 'node:net';

import { Agent } from 'undici';

import { DomainError } from '../errors';
import {
  type EgressCidr,
  inCidr,
  isPublicAddress,
  toBytes,
} from './egressAddress';
import { redactEgressSecrets } from './egressSecretRedaction';

export type { EgressCidr } from './egressAddress';
export { isPublicAddress } from './egressAddress';

/**
 * Egress control for every destination a tenant can make the server request.
 *
 * naturali engine never executes agent-authored code, but an `http`/`mcp` tool is a
 * `fetch` the server performs on the agent's behalf, and by default that could
 * name the deployment's own network: a sibling service, the API's loopback, or
 * the cloud metadata endpoint that hands out the instance's IAM credentials.
 * A tool is not the only such destination — a webhook URL, an AI provider's
 * `base_url` and a service-account key file's `token_uri` are all stored by a
 * tenant and requested by the server, so each one reaches the network through
 * this module too (`egressFetch.ts` is the `fetch`-shaped door).
 *
 * So: **such a request reaches the public internet, and nothing else.** Anything
 * not publicly routable — loopback, RFC1918, link-local, CGNAT, IPv6 ULA — is
 * refused unless declared in `TOOL_EGRESS_ALLOWED_HOSTS`, which keeps the
 * legitimate internal-service case available as an explicit operator decision.
 *
 * Three things make this a real control rather than a string check: it
 * validates the **resolved address** (`evil.com` can A-record to
 * `169.254.169.254`), it validates it again **at connect**, on the address the
 * socket dials (a rebinding resolver answers the check and the connection
 * differently), and it validates **every redirect hop** (`fetch` follows
 * redirects unchecked). The allowlist is deployment-level, not per-project.
 */

export type EgressHostEntry = {
  host: string;
  port?: number;
  wildcard: boolean;
};

export type EgressAllowlist = {
  hosts: EgressHostEntry[];
  cidrs: EgressCidr[];
};

const ENV_VAR = 'TOOL_EGRESS_ALLOWED_HOSTS';

const MAX_REDIRECTS = 5;

/**
 * Headers that carry a credential and must not survive a redirect to another
 * origin — the classic way an SSRF guard leaks the very secret it protects.
 * Custom credential headers on a tool cannot be recognized here; a redirect to
 * another origin is why `execute.auth` exists rather than a hand-set header.
 */
const CREDENTIAL_HEADERS = [
  'authorization',
  'cookie',
  'proxy-authorization',
  'x-amz-security-token',
];

const blocked = (
  message: string,
  meta?: Record<string, unknown>
): DomainError => {
  return new DomainError('TOOL_EGRESS_BLOCKED', message, meta);
};

// ── Allowlist ────────────────────────────────────────────────────────────

const invalidEntry = (entry: string): DomainError => {
  return new DomainError(
    'VALIDATION_FAILED',
    `${ENV_VAR} entry "${entry}" is not a hostname, host:port, *.suffix or CIDR.`
  );
};

const parsePort = (raw: string, entry: string): number => {
  if (!/^\d{1,5}$/.test(raw)) throw invalidEntry(entry);
  const port = Number(raw);
  if (port < 1 || port > 65535) throw invalidEntry(entry);
  return port;
};

const parseCidrEntry = (entry: string): EgressCidr => {
  const [address, prefix, ...rest] = entry.split('/');
  if (rest.length > 0 || !address || !prefix) throw invalidEntry(entry);
  const bytes = toBytes(address);
  if (!bytes || !/^\d{1,3}$/.test(prefix)) throw invalidEntry(entry);
  const bits = Number(prefix);
  if (bits > bytes.length * 8) throw invalidEntry(entry);
  return { bytes, bits };
};

/** Splits an entry into its host and optional port, before validation. */
const splitHostPort = (args: {
  value: string;
  entry: string;
}): { host: string; port?: number } => {
  // `[::1]:8080` — the only unambiguous way to write an IPv6 host with a port.
  const bracketed = /^\[([^\]]+)\](?::(\d+))?$/.exec(args.value);
  if (bracketed) {
    const host = bracketed[1] as string;
    if (toBytes(host) === null) throw invalidEntry(args.entry);
    return bracketed[2] === undefined
      ? { host }
      : { host, port: parsePort(bracketed[2], args.entry) };
  }

  // A bare IPv6 literal is full of colons, so only split a port off when the
  // remainder is not itself an address.
  const lastColon =
    toBytes(args.value) === null ? args.value.lastIndexOf(':') : -1;
  if (lastColon === -1) return { host: args.value };
  return {
    host: args.value.slice(0, lastColon),
    port: parsePort(args.value.slice(lastColon + 1), args.entry),
  };
};

const parseHostEntry = (entry: string): EgressHostEntry => {
  const wildcard = entry.startsWith('*');
  const { host: rawHost, port } = splitHostPort({
    value: wildcard ? entry.slice(1) : entry,
    entry,
  });
  const host = rawHost.toLowerCase();

  const valid = wildcard
    ? /^\.[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(host)
    : toBytes(host) !== null || /^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(host);
  if (!valid) throw invalidEntry(entry);

  return port === undefined ? { host, wildcard } : { host, port, wildcard };
};

export const parseEgressAllowlist = (
  raw: string | null | undefined
): EgressAllowlist => {
  const allowlist: EgressAllowlist = { hosts: [], cidrs: [] };
  for (const part of (raw ?? '').split(',')) {
    const entry = part.trim();
    if (entry === '') continue;
    if (entry.includes('/')) {
      allowlist.cidrs.push(parseCidrEntry(entry));
      continue;
    }
    allowlist.hosts.push(parseHostEntry(entry));
  }
  return allowlist;
};

let cached: { raw: string | undefined; allowlist: EgressAllowlist } | undefined;

/**
 * The deployment's allowlist, parsed once per distinct env value. A malformed
 * entry throws on every call rather than being dropped: an operator who
 * believes they allowed an internal host and silently did not is the failure
 * this whole module exists to prevent.
 */
export const getEgressAllowlist = (): EgressAllowlist => {
  const raw = process.env[ENV_VAR];
  if (!cached || cached.raw !== raw) {
    cached = { raw, allowlist: parseEgressAllowlist(raw) };
  }
  return cached.allowlist;
};

export const isAddressAllowed = (args: {
  address: string;
  allowlist: EgressAllowlist;
}): boolean => {
  const bytes = toBytes(args.address);
  if (!bytes) return false;
  if (isPublicAddress(args.address)) return true;
  return args.allowlist.cidrs.some((entry) => {
    return inCidr(bytes, entry);
  });
};

const matchesHostEntry = (args: {
  hostname: string;
  port: number;
  allowlist: EgressAllowlist;
}): boolean => {
  return args.allowlist.hosts.some((entry) => {
    if (entry.port !== undefined && entry.port !== args.port) return false;
    return entry.wildcard
      ? args.hostname.endsWith(entry.host)
      : args.hostname === entry.host;
  });
};

const DEFAULT_PORTS: Record<string, number> = { 'http:': 80, 'https:': 443 };

/**
 * What the messages call the destination. A tool target is the default because
 * tools were the first caller, but the guard now fronts every outbound request
 * whose destination a tenant chose — a webhook URL, a provider's `base_url`, a
 * service-account key file's `token_uri` — and telling an operator their
 * webhook was refused as a "tool target" sends them to the wrong record.
 */
const DEFAULT_NOUN = 'Tool target';

type ShapeVerdict = { settled: true } | { settled: false; hostname: string };

/**
 * The half of the decision that needs no DNS: the URL parses, the scheme is one
 * we make requests on, and a literal address is either public or allowed.
 * `settled` means the destination is allowed on the strength of that alone;
 * otherwise the hostname still has to be resolved.
 */
const assertShape = (args: {
  url: string;
  allowlist: EgressAllowlist;
  noun: string;
}): ShapeVerdict => {
  let parsed: URL;
  try {
    parsed = new URL(args.url);
  } catch {
    throw blocked(`${args.noun} "${args.url}" is not a valid URL.`);
  }

  const defaultPort = DEFAULT_PORTS[parsed.protocol];
  if (defaultPort === undefined) {
    throw blocked(
      `${args.noun} scheme "${parsed.protocol}" is not allowed; use http or https.`
    );
  }

  const port = parsed.port === '' ? defaultPort : Number(parsed.port);
  // WHATWG keeps an IPv6 host bracketed; addresses are compared unbracketed.
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();

  if (matchesHostEntry({ hostname, port, allowlist: args.allowlist })) {
    return { settled: true };
  }

  if (toBytes(hostname) !== null) {
    if (isAddressAllowed({ address: hostname, allowlist: args.allowlist })) {
      return { settled: true };
    }
    throw blocked(
      `${args.noun} ${hostname} is not publicly routable. Add it to ${ENV_VAR} to allow it.`,
      { tool_url: args.url, tool_address: hostname }
    );
  }

  return { settled: false, hostname };
};

/**
 * Throws `TOOL_EGRESS_BLOCKED` unless every address `url` resolves to is either
 * publicly routable or covered by the allowlist. Resolves to whether the
 * connection still has to be pinned: true when the verdict rests on DNS.
 */
const checkDestination = async (args: {
  url: string;
  allowlist: EgressAllowlist;
  noun: string;
}): Promise<boolean> => {
  const { noun } = args;
  const verdict = assertShape({
    url: args.url,
    allowlist: args.allowlist,
    noun,
  });
  if (verdict.settled) return false;

  const { hostname } = verdict;

  let addresses: string[];
  try {
    const resolved = await lookup(hostname, { all: true, verbatim: true });
    addresses = resolved.map((entry) => {
      return entry.address;
    });
  } catch {
    throw blocked(`${noun} host "${hostname}" could not be resolved.`, {
      tool_url: args.url,
    });
  }

  const denied = addresses.find((address) => {
    return !isAddressAllowed({ address, allowlist: args.allowlist });
  });
  if (denied !== undefined) {
    throw blocked(
      `${noun} "${hostname}" resolves to ${denied}, which is not publicly routable. Add it to ${ENV_VAR} to allow it.`,
      { tool_url: args.url, tool_address: denied }
    );
  }
  return true;
};

export const assertEgressAllowed = async (args: {
  url: string;
  allowlist: EgressAllowlist;
  noun?: string;
}): Promise<void> => {
  await checkDestination({ ...args, noun: args.noun ?? DEFAULT_NOUN });
};

type PinnedAgent = {
  agent: Agent;
  // Hostname → the address its connect-time lookup refused. Read back by the
  // hop that failed: the lookup's error crosses `fetch` as an opaque cause.
  denied: Map<string, string>;
};

/**
 * `dns.lookup` refusing any address the allowlist does not allow. As the
 * dispatcher's `connect.lookup` it checks the address the socket dials.
 */
const allowlistedLookup = (args: {
  allowlist: EgressAllowlist;
  denied: Map<string, string>;
}): LookupFunction => {
  return (hostname, options, callback) => {
    lookupEach(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) {
        callback(error, '', 0);
        return;
      }
      const denied = addresses.find((entry) => {
        return !isAddressAllowed({
          address: entry.address,
          allowlist: args.allowlist,
        });
      });
      const first = addresses[0];
      if (denied !== undefined || first === undefined) {
        args.denied.set(hostname, denied?.address ?? '');
        callback(new Error(`${hostname} is not allowed at connect.`), '', 0);
        return;
      }
      if (options.all) {
        callback(null, addresses);
        return;
      }
      callback(null, first.address, first.family);
    });
  };
};

const pinnedAgents = new WeakMap<EgressAllowlist, PinnedAgent>();

const pinnedAgent = (allowlist: EgressAllowlist): PinnedAgent => {
  let pinned = pinnedAgents.get(allowlist);
  if (!pinned) {
    const denied = new Map<string, string>();
    const lookup = allowlistedLookup({ allowlist, denied });
    pinned = { agent: new Agent({ connect: { lookup } }), denied };
    pinnedAgents.set(allowlist, pinned);
  }
  return pinned;
};

const nextRequest = (args: {
  status: number;
  from: URL;
  to: URL;
  method: string;
  body: RequestInit['body'];
  headers: Headers;
  credentialHeaders?: readonly string[];
  strippedOnEveryRedirect?: readonly string[];
}): { method: string; body: RequestInit['body']; headers: Headers } => {
  const headers = new Headers(args.headers);
  for (const header of args.strippedOnEveryRedirect ?? []) {
    headers.delete(header);
  }
  if (args.from.origin !== args.to.origin) {
    for (const header of CREDENTIAL_HEADERS) headers.delete(header);
    for (const header of args.credentialHeaders ?? []) headers.delete(header);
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

// One hop: the check, then the request. `onRequest` runs only once the check
// has passed, so it marks a request that actually went on the wire.
const sendHop = async (args: {
  url: string;
  allowlist: EgressAllowlist;
  noun: string;
  onRequest?: () => void;
  init: RequestInit;
}): Promise<Response> => {
  const pin = await checkDestination({
    url: args.url,
    allowlist: args.allowlist,
    noun: args.noun,
  });
  args.onRequest?.();
  if (!pin) return fetch(args.url, args.init);
  const pinned = pinnedAgent(args.allowlist);
  // Node's `fetch` takes `dispatcher`; the DOM `RequestInit` type does not
  // declare it, and a declared variable is not held to excess properties.
  const init: RequestInit & { dispatcher: Agent } = {
    ...args.init,
    dispatcher: pinned.agent,
  };
  try {
    return await fetch(args.url, init);
  } catch (error) {
    const { hostname } = new URL(args.url);
    const address = pinned.denied.get(hostname);
    if (address === undefined) throw error;
    pinned.denied.delete(hostname);
    throw blocked(
      `${args.noun} "${hostname}" resolved to ${address} at connect, which is not publicly routable. Add it to ${ENV_VAR} to allow it.`,
      { tool_url: args.url, tool_address: address }
    );
  }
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

const followRedirects = async (
  url: string,
  init: RequestInit,
  options: EgressFetchOptions
): Promise<Response> => {
  const allowlist = options.allowlist ?? getEgressAllowlist();
  const noun = options.noun ?? DEFAULT_NOUN;

  let currentUrl = url;
  let method = init.method ?? 'GET';
  let body = init.body;
  let headers = new Headers(init.headers);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await sendHop({
      url: currentUrl,
      allowlist,
      noun,
      onRequest: options.onRequest,
      init: { ...init, method, body, headers, redirect: 'manual' },
    });

    const location = response.headers.get('location');
    if (
      location === null ||
      ![301, 302, 303, 307, 308].includes(response.status)
    ) {
      return response;
    }

    let target: URL;
    try {
      target = new URL(location, currentUrl);
    } catch {
      throw blocked(
        `${noun} redirected to an invalid Location "${location}".`,
        { tool_url: currentUrl }
      );
    }

    const next = nextRequest({
      status: response.status,
      from: new URL(currentUrl),
      to: target,
      method,
      body,
      headers,
      credentialHeaders: options.credentialHeaders,
      strippedOnEveryRedirect: options.strippedOnEveryRedirect,
    });
    method = next.method;
    body = next.body;
    headers = next.headers;
    currentUrl = target.toString();
  }

  throw blocked(
    `${noun} exceeded ${MAX_REDIRECTS} redirects; giving up rather than following further.`,
    { tool_url: url }
  );
};

/**
 * `fetch` with the egress guard applied to the initial URL and to every
 * redirect hop. Redirects are followed manually — `redirect: 'follow'` would
 * reach the `Location` target without any check.
 */
export const fetchWithEgressGuard = async (
  url: string,
  init: RequestInit = {},
  options: EgressFetchOptions = {}
): Promise<Response> => {
  try {
    return await followRedirects(url, init, options);
  } catch (error) {
    throw redactEgressSecrets({ error, secrets: options.secrets });
  }
};
