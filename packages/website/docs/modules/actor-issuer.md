---
description: "Each project's actor issuer signs short-lived tokens naming an actor, which a tenant's API verifies against the issuer's JWKS."
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Actor Issuer

Each project issues short-lived tokens for its [actors](./actors.md) under an issuer of its own.

## Overview

An actor token is an EdDSA JWT naming one actor to one receiver. An `http` tool sends one with [`execute.auth.type: actor_token`](./tools.md#who-a-call-is-for-actor_token-and-caller_token), and [actor tokens](./actor-tokens.md) hand one to an application. The receiver verifies it against the issuer's JWKS; it holds no secret of the deployment's.

> See the [Permissions Reference](../permissions.md) for the IAM action strings for this module.

## Data Model

| Field                       | Type    | Description                                                                                                                                            |
| --------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `project_id`                | string  | The project (`proj_` prefix)                                                                                                                           |
| `issuer`                    | string  | The `iss` of every actor token the project signs: `<base URL>/actor-issuers/<project_id>`, or `ACTOR_ISSUER_URL_TEMPLATE` filled with the project's id |
| `jwks_uri`                  | string  | `<issuer>/.well-known/jwks.json`, the public keys tokens verify against                                                                                |
| `access_token_ttl_seconds`  | integer | How long an actor token is valid: `600`                                                                                                                |
| `refresh_token_ttl_seconds` | integer | How long an actor token's refresh token is valid: `2592000` (30 days)                                                                                  |

## Key Concepts

### Token claims

| Claim         | Value                                                            |
| ------------- | ---------------------------------------------------------------- |
| `iss`         | The project's `issuer`                                           |
| `sub`         | The actor's id (`actor_` prefix)                                 |
| `aud`         | The receiver: the tool's origin, or the session's `audience`     |
| `external_id` | The actor's `external_id`, when it has one                       |
| `sid`         | The [actor token](./actor-tokens.md)'s id, on a token one issued |
| `typ`         | `actor`                                                          |
| `iat`, `exp`  | Issued at and expiry, `access_token_ttl_seconds` apart           |
| `jti`         | A unique id per token                                            |

The JWT header carries `alg: EdDSA` and the `kid` of the key in the JWKS.

### Verifying a token

Accept a token only when its signature verifies against a key of `jwks_uri` (by `kid`), `iss` equals the project's `issuer`, `aud` names your API, and `exp` is in the future. `iss` differs per project, so a token another project minted for an actor with the same `external_id` fails the `iss` check. This server applies the same check to a token presented to it, with `ACTOR_TOKEN_AUDIENCE` as its `aud`, so a token minted for a tool's origin does not authenticate here.

The issuer serves without a credential, for JWT libraries that discover keys:

- `GET <issuer>/.well-known/jwks.json` — the key set, `Cache-Control: public, max-age=300`.
- `GET <issuer>/.well-known/openid-configuration` — `issuer`, `jwks_uri`, `id_token_signing_alg_values_supported: ["EdDSA"]`.

The API serves the same two documents without a credential, by `project_id`: [`GET /api/v1/actor-issuer/.well-known/jwks.json`](/docs/api/actor-issuer/get-actor-issuer-jwks) and [`GET /api/v1/actor-issuer/.well-known/openid-configuration`](/docs/api/actor-issuer/get-actor-issuer-configuration). A gateway relaying the API serves them under its own issuer URL.

### Issuer URL

Unset, a project's issuer is `<NATURALI_ENGINE_BASE_URL>/actor-issuers/<project_id>`. A deployment whose issuer documents a gateway serves sets `ACTOR_ISSUER_URL_TEMPLATE` (e.g. `https://gateway.example.com/v1/projects/{project_id}/actor-issuer`): `issuer`, `jwks_uri`, the discovery document and every token's `iss` are built from it, and `jwks_uri` is `<issuer>/.well-known/jwks.json`. A template without `{project_id}`, or not an absolute `http(s)` URL, fails boot.

### Signing key

Every project's tokens are signed with the deployment's Ed25519 key, the one that signs [tool assertions](./tools.md#tool-assertions). With none configured, an `actor_token` tool and every actor token write answer `503 ACTOR_ISSUER_NOT_CONFIGURED`.

## Configuration

| Environment Variable         | Required | Description                                                                                                                                                                |
| ---------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TOOL_ASSERTION_PRIVATE_KEY` | No       | PEM (PKCS #8) Ed25519 private key that signs actor tokens. Unset, no actor token is issued.                                                                                |
| `ACTOR_ISSUER_URL_TEMPLATE`  | No       | Template every project's issuer URL is built from; `{project_id}` is required. Unset, `<NATURALI_ENGINE_BASE_URL>/actor-issuers/<project_id>` ([Issuer URL](#issuer-url)). |
| `ACTOR_TOKEN_AUDIENCE`       | No       | The `aud` an actor token must name to [authenticate at this server](./actor-tokens.md#calling-the-api-as-the-actor). Unset, `NATURALI_ENGINE_BASE_URL`.                    |

## Examples

### Get the project's issuer

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine get-actor-issuer --project-id proj_ABC
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';
const naturaliEngine = new NaturaliEngineClient({
  baseUrl: 'https://api.example.com',
  token: 'sk_...',
});

const { data, error } = await naturaliEngine.actorIssuer.getActorIssuer({
  query: { project_id: 'proj_ABC' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl "https://api.example.com/api/v1/actor-issuer?project_id=proj_ABC" \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>
