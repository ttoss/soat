import crypto from 'node:crypto';

import createDebug from 'debug';

const log = createDebug('naturali-engine:deploymentSigningKey');

/**
 * The deployment's Ed25519 key (`TOOL_ASSERTION_PRIVATE_KEY`): it signs tool
 * assertions and actor tokens, and its public half is what both JWKS serve.
 */
export type PublishedKey = {
  kty: 'OKP';
  crv: 'Ed25519';
  x: string;
  kid: string;
  alg: 'EdDSA';
  use: 'sig';
};

export type SigningKey = {
  privateKey: crypto.KeyObject;
  published: PublishedKey;
};

let cached: { pem: string; key: SigningKey } | undefined;

/** RFC 7638: members in lexicographic order, no whitespace. */
const thumbprint = (x: string): string => {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ crv: 'Ed25519', kty: 'OKP', x }))
    .digest('base64url');
};

/**
 * The key, or `null` when the deployment configures none. Read per call, so
 * the value set is the value used. `\n` escapes are accepted because a PEM in
 * an env var usually arrives so.
 */
export const deploymentSigningKey = (): SigningKey | null => {
  const configured = process.env.TOOL_ASSERTION_PRIVATE_KEY;
  if (!configured) return null;
  if (cached?.pem === configured) return cached.key;

  let privateKey: crypto.KeyObject;
  try {
    privateKey = crypto.createPrivateKey(configured.replace(/\\n/g, '\n'));
  } catch {
    throw new Error('TOOL_ASSERTION_PRIVATE_KEY is not a PEM private key.');
  }
  if (privateKey.asymmetricKeyType !== 'ed25519') {
    throw new Error(
      `TOOL_ASSERTION_PRIVATE_KEY must be an Ed25519 key; got ${privateKey.asymmetricKeyType ?? 'an unknown type'}.`
    );
  }
  const { x } = crypto.createPublicKey(privateKey).export({ format: 'jwk' });
  if (typeof x !== 'string') {
    throw new Error(
      'TOOL_ASSERTION_PRIVATE_KEY has no public half to publish.'
    );
  }

  const key: SigningKey = {
    privateKey,
    published: {
      kty: 'OKP',
      crv: 'Ed25519',
      x,
      kid: thumbprint(x),
      alg: 'EdDSA',
      use: 'sig',
    },
  };
  cached = { pem: configured, key };
  log('deploymentSigningKey: loaded kid=%s', key.published.kid);
  return key;
};

/** The public half, as a JWKS: empty when the deployment configures no key. */
export const deploymentJwks = (): { keys: PublishedKey[] } => {
  const key = deploymentSigningKey();
  return { keys: key ? [key.published] : [] };
};
