import crypto from 'node:crypto';

import {
  createSigningKeySet,
  type JsonWebKeySet,
  type SigningKey,
} from '@ttoss/auth-core';
import createDebug from 'debug';

const log = createDebug('naturali-engine:deploymentSigningKey');

/**
 * The deployment's Ed25519 key (`TOOL_ASSERTION_PRIVATE_KEY`): it signs tool
 * assertions and actor tokens, and its public half is what both JWKS serve.
 */
type DeploymentKey = { key: SigningKey; jwks: JsonWebKeySet };

let cached: { pem: string; deployment: DeploymentKey } | undefined;

/** RFC 7638: members in lexicographic order, no whitespace. */
const thumbprint = (x: string): string => {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ crv: 'Ed25519', kty: 'OKP', x }))
    .digest('base64url');
};

const load = (configured: string): DeploymentKey => {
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
  const privateJwk = privateKey.export({ format: 'jwk' });
  if (typeof privateJwk.x !== 'string') {
    throw new Error(
      'TOOL_ASSERTION_PRIVATE_KEY has no public half to publish.'
    );
  }
  const key: SigningKey = {
    kid: thumbprint(privateJwk.x),
    alg: 'EdDSA',
    privateJwk,
  };
  // One key and no rotation, so no retired key ever needs a grace window.
  const keySet = createSigningKeySet({ keys: [key], retiredKeyTtl: 0 });
  return { key, jwks: keySet.jwks() };
};

/**
 * The key, or `null` when the deployment configures none. Read per call, so
 * the value set is the value used. `\n` escapes are accepted because a PEM in
 * an env var usually arrives so.
 */
export const deploymentSigningKey = (): SigningKey | null => {
  const configured = process.env.TOOL_ASSERTION_PRIVATE_KEY;
  if (!configured) return null;
  if (cached?.pem !== configured) {
    cached = { pem: configured, deployment: load(configured) };
    log('deploymentSigningKey: loaded kid=%s', cached.deployment.key.kid);
  }
  return cached.deployment.key;
};

/** The public half, as a JWKS: empty when the deployment configures no key. */
export const deploymentJwks = (): JsonWebKeySet => {
  if (!deploymentSigningKey() || !cached) return { keys: [] };
  return cached.deployment.jwks;
};
