import { randomUUID } from 'node:crypto';

import { denyConsentRequest } from '@ttoss/auth-core';
import { pendingAuthorizationStore } from 'src/oauth/stores';

// No route declines a consent request, so the store's `delete` is reached only
// through auth-core's `denyConsentRequest`.
describe('pendingAuthorizationStore with denyConsentRequest', () => {
  const store = pendingAuthorizationStore({});

  const savePending = async () => {
    const id = randomUUID();
    await store.save({
      id,
      clientId: 'client-deny',
      redirectUri: 'https://client.example/callback',
      scopes: ['mcp'],
      codeChallenge: 'challenge',
      codeChallengeMethod: 'S256',
      expiresAt: Date.now() + 60_000,
    });
    return id;
  };

  test('a declined request is discarded', async () => {
    const id = await savePending();

    await denyConsentRequest({ store, id });

    expect(await store.get(id)).toBeUndefined();
  });

  test('an approved request survives a stale decline', async () => {
    const id = await savePending();
    expect(
      await store.approve({
        id,
        approval: { subject: 'usr_1', scopes: ['mcp'], resumeSecretHash: 'h' },
      })
    ).toBe(true);

    await denyConsentRequest({ store, id });

    expect((await store.get(id))?.approval?.subject).toBe('usr_1');
  });
});
