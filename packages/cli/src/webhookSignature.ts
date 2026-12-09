import { verifyTimestampedWebhookSignature } from '@ttoss/auth-core';

/**
 * Verification of the `X-Naturali-Engine-Signature` on a payload the local `naturali-engine listen`
 * listener receives. Webhook deliveries and triggers alike carry
 * `t=<unix>,v1=<hex>`, a digest over `<t>.<raw body>`; any other value is
 * invalid.
 */

export type SignatureInspection = {
  /** The header value that was checked, or `''` when the header is absent. */
  signature: string;
  /** `null` when no secret was supplied, so nothing was verified. */
  valid: boolean | null;
};

const headerValue = (value: string | string[] | undefined): string => {
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
};

/** Verifies a delivery's signature, when a secret is supplied. */
export const inspectDeliverySignature = (args: {
  secret?: string;
  payload: string;
  headers: Record<string, string | string[] | undefined>;
}): SignatureInspection => {
  const signature = headerValue(args.headers['x-naturali-engine-signature']);

  if (!args.secret) {
    return { signature, valid: null };
  }

  // Age is not enforced: this is a local debugging listener, and refusing a
  // delivery over clock skew would read as a signing bug.
  const verified = verifyTimestampedWebhookSignature({
    secret: args.secret,
    payload: args.payload,
    signature,
    toleranceSeconds: Infinity,
  });

  return { signature, valid: verified !== null };
};
