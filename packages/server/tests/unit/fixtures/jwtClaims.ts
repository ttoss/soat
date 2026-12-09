/** A JWT's claims, unverified: what a test reads off a token it was handed. */
export const decodeJwtClaims = (token: string): Record<string, unknown> => {
  const [, payload = ''] = token.split('.');
  const parsed: unknown = JSON.parse(
    Buffer.from(payload, 'base64url').toString('utf-8')
  );
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Not a JWT payload.');
  }
  return Object.fromEntries(Object.entries(parsed));
};
