---
description: 'An actor session gives an application an access token naming an actor and a refresh token that works once.'
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Actor Sessions

An actor session holds the tokens an application carries for a person it has authenticated as an [actor](./actors.md).

## Overview

Creating a session returns an access token, an actor token from the project's [actor issuer](./actor-issuer.md) whose `aud` is the session's `audience`, and a refresh token. Exchanging the refresh token returns a new pair. Sessions are identified by a public `id` prefixed with `asess_`; tokens are returned only when issued.

> See the [Permissions Reference](../permissions.md) for the IAM action strings for this module.

## Data Model

| Field               | Type           | Description                                                      |
| ------------------- | -------------- | ---------------------------------------------------------------- |
| `id`                | string         | Public identifier prefixed with `asess_`                         |
| `project_id`        | string         | The actor's project (`proj_` prefix)                             |
| `actor_id`          | string         | The actor the session is for (`actor_` prefix)                   |
| `audience`          | string         | The `aud` of every access token, at most 512 characters          |
| `expires_at`        | string         | When the current refresh token, and with it the session, expires |
| `last_refreshed_at` | string \| null | When the session was last refreshed                              |
| `created_at`        | string         | ISO 8601 creation timestamp                                      |

Create and refresh also return:

| Field           | Type    | Description                                   |
| --------------- | ------- | --------------------------------------------- |
| `access_token`  | string  | The actor token                               |
| `refresh_token` | string  | Prefixed `asrt_`; works once                  |
| `expires_in`    | integer | Seconds until the access token expires: `600` |

## Key Concepts

### Refresh tokens rotate

[`POST /api/v1/actor-sessions/refresh`](/docs/api/actor-sessions/refresh-actor-session) spends the presented refresh token and issues a new one valid for 30 days. Presenting a spent token again revokes the session. An unknown, expired, spent or revoked token is `401 ACTOR_SESSION_INVALID`. Refresh tokens are stored as SHA-256 hashes.

### Revocation

[`DELETE /api/v1/actor-sessions/{actor_session_id}`](/docs/api/actor-sessions/delete-actor-session) revokes a session; deleting the actor revokes all of its sessions. Access tokens already issued stay valid until `exp`.

### Who may call

Every route takes a project credential and is authorized on the actor (`srn:<project_id>:actor:<actor_id>`): `actors:CreateActorSession`, `actors:RefreshActorSession`, `actors:ListActorSessions`, `actors:DeleteActorSession`. A refresh the caller may not make is `403` and spends nothing. [`GET /api/v1/actor-sessions`](/docs/api/actor-sessions/list-actor-sessions) lists active sessions only, filtered by `actor_id`.

## Examples

### Create a session

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
soat create-actor-session \
  --actor-id actor_ABC \
  --audience https://api.example.com
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { SoatClient } from '@soat/sdk';
const soat = new SoatClient({
  baseUrl: 'https://api.example.com',
  token: 'sk_...',
});

const { data, error } = await soat.actorSessions.createActorSession({
  body: { actor_id: 'actor_ABC', audience: 'https://api.example.com' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/actor-sessions \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{ "actor_id": "actor_ABC", "audience": "https://api.example.com" }'
```

</TabItem>
</Tabs>

### Refresh a session

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
soat refresh-actor-session --refresh-token asrt_...
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await soat.actorSessions.refreshActorSession({
  body: { refresh_token: 'asrt_...' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/actor-sessions/refresh \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{ "refresh_token": "asrt_..." }'
```

</TabItem>
</Tabs>

### List an actor's sessions

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
soat list-actor-sessions --actor-id actor_ABC
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await soat.actorSessions.listActorSessions({
  query: { actor_id: 'actor_ABC' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl "https://api.example.com/api/v1/actor-sessions?actor_id=actor_ABC" \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>
