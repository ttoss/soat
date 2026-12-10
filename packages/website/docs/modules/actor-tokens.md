---
description: 'An actor token gives an application an access token naming an actor and a refresh token that works once.'
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Actor Tokens

An actor token holds the tokens an application carries for a person it has authenticated as an [actor](./actors.md).

## Overview

Creating an actor token returns an access token, signed by the project's [actor issuer](./actor-issuer.md) with `aud` the actor token's `audience`, and a refresh token. Exchanging the refresh token returns a new pair. Actor tokens are identified by a public `id` prefixed with `atok_`; tokens are returned only when issued.

> See the [Permissions Reference](../permissions.md) for the IAM action strings for this module.

## Data Model

| Field               | Type           | Description                                                          |
| ------------------- | -------------- | -------------------------------------------------------------------- |
| `id`                | string         | Public identifier prefixed with `atok_`                              |
| `project_id`        | string         | The actor's project (`proj_` prefix)                                 |
| `actor_id`          | string         | The actor it is for (`actor_` prefix)                                |
| `audience`          | string         | The `aud` of every access token, at most 512 characters              |
| `expires_at`        | string         | When the current refresh token, and with it the actor token, expires |
| `last_refreshed_at` | string \| null | When it was last refreshed                                           |
| `created_at`        | string         | ISO 8601 creation timestamp                                          |

Create and refresh also return:

| Field           | Type    | Description                                   |
| --------------- | ------- | --------------------------------------------- |
| `access_token`  | string  | An EdDSA JWT from the actor issuer            |
| `refresh_token` | string  | Prefixed `asrt_`; works once                  |
| `expires_in`    | integer | Seconds until the access token expires: `600` |

## Key Concepts

### Calling the API as the actor

The access token is also a bearer credential of the API and of `/mcp`: a request presenting it acts as the actor (principal `actor`), pinned to the actor's project, under the project's [`actor_policy_ids`](./projects.md#actor-grant) with `${iam:ActorId}` bound to the actor. With no `actor_policy_ids`, every such request is `403`. The token is verified against the actor's own project issuer and must name this server as its `aud`: `ACTOR_TOKEN_AUDIENCE`, unset the server's `NATURALI_ENGINE_BASE_URL` ([Configuration](../self-hosting/configuration.md#server)). Mint it with that `audience`. A token another project issued, one minted for another receiver (such as a tool's origin), a tampered or expired one, or one whose actor was deleted is `401`.

The request serves the actor, so it reaches that actor's items only:

- A [session](./sessions.md), [conversation](./conversations.md), [memory](./memories.md) or [playbook case](./playbooks.md) of another actor, or of no actor, is `404`.
- A listing of them returns the actor's own; an `actor_id` naming another actor is `400 ACTOR_MISMATCH`.
- A create must name the actor in `actor_id`; naming another actor, or none, is `400 ACTOR_MISMATCH`.

An application hands the access token to the person's client, which calls the API directly:

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
NATURALI_ENGINE_TOKEN=<access_token> naturali-engine create-session \
  --agent-id agent_ABC \
  --actor-id actor_ABC
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';
const asActor = new NaturaliEngineClient({
  baseUrl: 'https://api.example.com',
  token: '<access_token>',
});

const { data, error } = await asActor.sessions.createSession({
  body: { agent_id: 'agent_ABC', actor_id: 'actor_ABC' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/sessions \
  -H "Authorization: Bearer <access_token>" \
  -H "Content-Type: application/json" \
  -d '{ "agent_id": "agent_ABC", "actor_id": "actor_ABC" }'
```

</TabItem>
</Tabs>

### Refresh tokens rotate

[`POST /api/v1/actor-tokens/refresh`](/docs/api/actor-tokens/refresh-actor-token) spends the presented refresh token and issues a new one valid for 30 days. Presenting a spent token again revokes the actor token. An unknown, expired, spent or revoked token is `401 ACTOR_TOKEN_INVALID`. Refresh tokens are stored as SHA-256 hashes.

### Revocation

[`DELETE /api/v1/actor-tokens/{actor_token_id}`](/docs/api/actor-tokens/delete-actor-token) revokes an actor token; deleting the actor revokes all of its actor tokens. Access tokens already issued stay valid until `exp`.

### Who may call

Every route takes a project credential and is authorized on the actor (`srn:project/<project_id>/actor/<actor_id>`): `actors:CreateActorToken`, `actors:RefreshActorToken`, `actors:ListActorTokens`, `actors:DeleteActorToken`. A refresh the caller may not make is `403` and spends nothing. [`GET /api/v1/actor-tokens`](/docs/api/actor-tokens/list-actor-tokens) lists active actor tokens only, filtered by `actor_id`.

## Examples

### Create an actor token

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-actor-token \
  --actor-id actor_ABC \
  --audience https://api.example.com
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';
const naturaliEngine = new NaturaliEngineClient({
  baseUrl: 'https://api.example.com',
  token: 'sk_...',
});

const { data, error } = await naturaliEngine.actorTokens.createActorToken({
  body: { actor_id: 'actor_ABC', audience: 'https://api.example.com' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/actor-tokens \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{ "actor_id": "actor_ABC", "audience": "https://api.example.com" }'
```

</TabItem>
</Tabs>

### Refresh an actor token

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine refresh-actor-token --refresh-token asrt_...
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.actorTokens.refreshActorToken({
  body: { refresh_token: 'asrt_...' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/actor-tokens/refresh \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{ "refresh_token": "asrt_..." }'
```

</TabItem>
</Tabs>

### List an actor's actor tokens

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-actor-tokens --actor-id actor_ABC
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.actorTokens.listActorTokens({
  query: { actor_id: 'actor_ABC' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl "https://api.example.com/api/v1/actor-tokens?actor_id=actor_ABC" \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>
