import { readCappedBody } from '@ttoss/egress';
import createDebug from 'debug';

import { DomainError } from '../errors';
import { fetchWithEgressGuard } from './egressFetch';
import { isHttpUrl } from './httpUrl';
import { loggableError } from './loggableError';
import { isPlainObject } from './plainObject';
import { PROTOCOL_ANSWER_MAX_BYTES } from './requestBounds';

const log = createDebug('naturali-engine:oauth-client-identity');

/** An OAuth client's `identity`, as stored. */
export type OauthClientIdentity = {
  provider: string;
  userinfoUrl: string;
  idPath: string;
  namePath?: string;
  usernamePath?: string;
  emailPath?: string;
  avatarUrlPath?: string;
};

/** The same, on the wire. */
export type OauthClientIdentityBody = {
  provider?: unknown;
  userinfo_url?: unknown;
  id_path?: unknown;
  name_path?: unknown;
  username_path?: unknown;
  email_path?: unknown;
  avatar_url_path?: unknown;
};

/** The account a sign-in read. */
export type OauthSignInProfile = {
  id: string;
  name?: string;
  username?: string;
  email?: string;
  avatarUrl?: string;
};

const PROVIDER_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

const PATH_RE = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/;

const MAX_PATH_LENGTH = 256;

const OPTIONAL_PATHS = [
  ['namePath', 'name_path'],
  ['usernamePath', 'username_path'],
  ['emailPath', 'email_path'],
  ['avatarUrlPath', 'avatar_url_path'],
] as const;

const PROFILE_FIELDS = [
  ['namePath', 'name'],
  ['usernamePath', 'username'],
  ['emailPath', 'email'],
  ['avatarUrlPath', 'avatarUrl'],
] as const;

export type IdentityProblem = { field: string; message: string };

const pathProblem = (args: {
  wire: string;
  value: unknown;
  required: boolean;
}): IdentityProblem[] => {
  const field = `identity.${args.wire}`;
  if (args.value === undefined) {
    return args.required ? [{ field, message: `${field} is required.` }] : [];
  }
  const valid =
    typeof args.value === 'string' &&
    args.value.length <= MAX_PATH_LENGTH &&
    PATH_RE.test(args.value);
  return valid
    ? []
    : [
        {
          field,
          message: `${field} must be a dot path of JSON keys, such as data.id.`,
        },
      ];
};

/**
 * Why `value` is not a valid `identity`, one entry per field; the REST route
 * and the formation module both read it.
 */
export const oauthClientIdentityProblems = (
  value: unknown
): IdentityProblem[] => {
  if (!isPlainObject(value)) {
    return [{ field: 'identity', message: 'identity must be an object.' }];
  }
  const body: OauthClientIdentityBody = value;
  const problems: IdentityProblem[] = [];
  if (typeof body.provider !== 'string' || !PROVIDER_RE.test(body.provider)) {
    problems.push({
      field: 'identity.provider',
      message:
        'identity.provider must be 1 to 32 lowercase letters, digits, - or _, such as x or google.',
    });
  }
  if (typeof body.userinfo_url !== 'string' || !isHttpUrl(body.userinfo_url)) {
    problems.push({
      field: 'identity.userinfo_url',
      message: 'identity.userinfo_url must be an http(s) URL.',
    });
  }
  problems.push(
    ...pathProblem({ wire: 'id_path', value: body.id_path, required: true })
  );
  for (const [, wire] of OPTIONAL_PATHS) {
    problems.push(...pathProblem({ wire, value: body[wire], required: false }));
  }
  return problems;
};

/** A validated `identity` body as stored; `null` clears it. */
export const toStoredIdentity = (
  value: OauthClientIdentityBody | null
): OauthClientIdentity | null => {
  if (value === null) return null;
  const [problem] = oauthClientIdentityProblems(value);
  if (problem) {
    throw new DomainError('VALIDATION_FAILED', problem.message, {
      field: problem.field,
    });
  }
  const stored: OauthClientIdentity = {
    provider: String(value.provider),
    userinfoUrl: String(value.userinfo_url),
    idPath: String(value.id_path),
  };
  for (const [key, wire] of OPTIONAL_PATHS) {
    if (typeof value[wire] === 'string') stored[key] = value[wire];
  }
  return stored;
};

export const mapOauthClientIdentity = (identity: OauthClientIdentity) => {
  return {
    provider: identity.provider,
    userinfo_url: identity.userinfoUrl,
    id_path: identity.idPath,
    name_path: identity.namePath,
    username_path: identity.usernamePath,
    email_path: identity.emailPath,
    avatar_url_path: identity.avatarUrlPath,
  };
};

export const mapOauthSignInProfile = (profile: OauthSignInProfile) => {
  return {
    id: profile.id,
    name: profile.name,
    username: profile.username,
    email: profile.email,
    avatar_url: profile.avatarUrl,
  };
};

const at = (document: unknown, path: string): unknown => {
  let current = document;
  for (const key of path.split('.')) {
    if (!isPlainObject(current)) return undefined;
    current = current[key];
  }
  return current;
};

const accountId = (value: unknown): string | null => {
  if (typeof value === 'string' && value) return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) {
    return String(value);
  }
  return null;
};

const identityFailed = (message: string): DomainError => {
  return new DomainError('OAUTH_IDENTITY_FAILED', message);
};

const fetchIdentityDocument = async (args: {
  url: string;
  accessToken: string;
}): Promise<unknown> => {
  const response = await fetchWithEgressGuard(
    args.url,
    {
      headers: {
        Authorization: `Bearer ${args.accessToken}`,
        Accept: 'application/json',
      },
    },
    { noun: 'OAuth identity endpoint', credentialHeaders: ['authorization'] }
  );
  if (!response.ok) {
    throw identityFailed(
      `The identity endpoint answered ${response.status} to the new access token.`
    );
  }
  const body = await readCappedBody({
    response,
    maxBytes: PROTOCOL_ANSWER_MAX_BYTES,
    onOverflow: () => {
      return identityFailed('The identity endpoint answer is too large.');
    },
    onReadError: 'rethrow',
  });
  return JSON.parse(new TextDecoder().decode(body));
};

/**
 * The account `identity` describes, read with the sign-in's new access
 * token, and the actor `external_id` it signs in as; a failure of any kind is
 * `OAUTH_IDENTITY_FAILED`.
 */
export const readOauthIdentity = async (args: {
  identity: OauthClientIdentity | null;
  accessToken: string;
}): Promise<
  { externalId: string; profile: OauthSignInProfile } | { failure: DomainError }
> => {
  const { identity } = args;
  if (!identity) {
    return {
      failure: identityFailed('The OAuth client declares no identity.'),
    };
  }
  let document: unknown;
  try {
    document = await fetchIdentityDocument({
      url: identity.userinfoUrl,
      accessToken: args.accessToken,
    });
  } catch (error) {
    log('readOauthIdentity: failed %o', loggableError(error));
    return {
      failure:
        error instanceof DomainError && error.code === 'OAUTH_IDENTITY_FAILED'
          ? error
          : identityFailed('The identity endpoint did not answer JSON.'),
    };
  }
  const id = accountId(at(document, identity.idPath));
  if (!id) {
    return {
      failure: identityFailed(
        `The identity endpoint answer holds no account id at ${identity.idPath}.`
      ),
    };
  }
  const profile: OauthSignInProfile = { id };
  for (const [pathKey, field] of PROFILE_FIELDS) {
    const path = identity[pathKey];
    const value = path ? at(document, path) : undefined;
    if (typeof value === 'string' && value) profile[field] = value;
  }
  return { externalId: `${identity.provider}:${id}`, profile };
};
