---
description: 'Your own OAuth 2.0 apps at third-party providers, which naturali engine actors connect through.'
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# OAuth Clients

Your own OAuth 2.0 apps at third-party providers (X, Google, GitHub, …), which [actors](./actors.md) connect through with [OAuth connections](./oauth-connections.md).

## Overview

An OAuth client belongs to a project and holds what the provider issued you when you registered the app: its endpoints, `client_id` and a [secret reference](./secrets.md#secret-references-secret) to its client secret. The app is yours: its name is the one on the provider's consent screen, and provider verifications (such as Google's restricted scopes) are yours to obtain.

> See the [Permissions Reference](../permissions.md) for the IAM action strings for this module.

## Data Model

| Field                        | Type           | Description                                                                                                              |
| ---------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `id`                         | string         | Public identifier (e.g. `oauc_…`)                                                                                        |
| `project_id`                 | string         | ID of the owning project                                                                                                 |
| `name`                       | string         | Label, such as the provider's name                                                                                       |
| `authorize_url`              | string         | The provider's authorization endpoint; query parameters it already carries are kept                                      |
| `token_url`                  | string         | The provider's token endpoint                                                                                            |
| `revocation_url`             | string \| null | RFC 7009 revocation endpoint, called when a connection is deleted                                                        |
| `client_id`                  | string         | Your app's client ID                                                                                                     |
| `client_secret`              | string \| null | `{{secret:sec_…}}` reference to the client secret; `null` for a public client                                            |
| `scopes`                     | string[]       | Scopes requested at authorization                                                                                        |
| `pkce`                       | boolean        | Whether authorization uses PKCE `S256` (default `true`)                                                                  |
| `token_endpoint_auth_method` | string         | `client_secret_basic` (default) or `client_secret_post`                                                                  |
| `redirect_uri`               | string \| null | The callback registered with the provider; `null` is `{NATURALI_ENGINE_BASE_URL}/api/v1/oauth-connections/callback`                 |
| `authorize_params`           | object \| null | Extra authorize URL parameters, such as Google's `{ "access_type": "offline", "prompt": "consent" }` for a refresh token |
| `identity`                   | object \| null | Where a [sign-in](./oauth-connections.md#sign-in) reads the person's account; `null` refuses sign-in                     |
| `created_at`                 | string         | ISO 8601 creation timestamp                                                                                              |
| `updated_at`                 | string         | ISO 8601 last-updated timestamp                                                                                          |

## Key Concepts

### The client secret is a reference

`client_secret` takes only a secret reference; a literal is `400 VALIDATION_FAILED`. Writing one needs `secrets:UseSecret` on the secret, else `403 FORBIDDEN`. The reference is what `GET` returns.

### Redirect URI

Register `redirect_uri` with the provider. A client created without one, or written with `null`, stores the deployment's `OAUTH_DEFAULT_REDIRECT_URI` when it is set, over REST, a formation and a `builtin` action alike ([Configuration](#configuration)). Unset, it stays `null`: this server's own callback, which needs `NATURALI_ENGINE_BASE_URL`. A front end that receives the provider's redirect itself (its own domain on the consent screen) forwards `code` and `state` to [`GET /api/v1/oauth-connections/callback`](/docs/api/oauth-connections/complete-oauth-connection).

### Identity

A client with `identity` can sign a person in ([OAuth connections › Sign-in](./oauth-connections.md#sign-in)): after the code exchange, the server reads `userinfo_url` with the new access token and signs the person in as the actor whose `external_id` is `<provider>:<account id>`.

| Field             | Required | Description                                                                              |
| ----------------- | -------- | ---------------------------------------------------------------------------------------- |
| `provider`        | Yes      | Prefix of the actor's `external_id`: 1 to 32 lowercase letters, digits, `-` or `_`        |
| `userinfo_url`    | Yes      | The provider's endpoint describing the signed-in account, an http(s) URL                 |
| `id_path`         | Yes      | Dot path to the stable account id in its JSON answer (a string or an integer)            |
| `name_path`       | No       | Dot path to the display name, which names an actor the sign-in creates                   |
| `username_path`   | No       | Dot path to the username or handle                                                       |
| `email_path`      | No       | Dot path to the email address                                                            |
| `avatar_url_path` | No       | Dot path to the picture URL                                                              |

A path is JSON keys joined by `.`; an invalid field is `400 VALIDATION_FAILED` with `meta.field` naming it (`identity.id_path`). Two common providers:

```json
{
  "x": {
    "provider": "x",
    "userinfo_url": "https://api.x.com/2/users/me?user.fields=profile_image_url",
    "id_path": "data.id",
    "name_path": "data.name",
    "username_path": "data.username",
    "avatar_url_path": "data.profile_image_url"
  },
  "google": {
    "provider": "google",
    "userinfo_url": "https://openidconnect.googleapis.com/v1/userinfo",
    "id_path": "sub",
    "name_path": "name",
    "email_path": "email",
    "avatar_url_path": "picture"
  }
}
```

The client's `scopes` must let the access token read `userinfo_url` (X: `users.read`; Google: `openid`, plus `profile` and `email` for those fields). Clients that share a `provider` sign a person in as the same actor; changing a client's `provider` signs the same people in as other actors.

### In a formation

A template declares a client as an `oauth_client` resource with the fields of [`POST /api/v1/oauth-clients`](/docs/api/oauth-clients/create-oauth-client), authorized by the same actions. `client_secret` references a template `secret` with a `sub`, and a `tool` names the client with a `ref`, which also orders the client before the tool:

```json
{
  "resources": {
    "XSecret": {
      "type": "secret",
      "properties": { "name": "x-client-secret", "value": "<client secret>" }
    },
    "XClient": {
      "type": "oauth_client",
      "properties": {
        "name": "x",
        "authorize_url": "https://x.com/i/oauth2/authorize",
        "token_url": "https://api.x.com/2/oauth2/token",
        "client_id": "Tm9ZWdEX2hQ",
        "client_secret": { "sub": "{{secret:${XSecret}}}" },
        "scopes": ["tweet.read", "users.read", "offline.access"]
      }
    },
    "XProfile": {
      "type": "tool",
      "properties": {
        "name": "x-profile",
        "type": "http",
        "execute": {
          "url": "https://api.x.com/2/users/me",
          "auth": {
            "type": "oauth_connection",
            "oauth_client_id": { "ref": "XClient" }
          }
        }
      }
    }
  }
}
```

A literal `client_secret` fails `validate-formation`. Deleting the formation deletes the client and its connections.

### Deletion

Deleting a client deletes every connection made through it, without revoking them at the provider; delete the connections first to revoke.

## Configuration

| Variable                     | Default   | Description                                                            |
| ---------------------------- | --------- | ---------------------------------------------------------------------- |
| `OAUTH_DEFAULT_REDIRECT_URI` | _(unset)_ | The `redirect_uri` a client written without one stores; an http(s) URL |

## Examples

### Create a client for X

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-oauth-client --project-id proj_ABC --name x \
  --authorize-url https://x.com/i/oauth2/authorize \
  --token-url https://api.x.com/2/oauth2/token \
  --revocation-url https://api.x.com/2/oauth2/revoke \
  --client-id Tm9ZWdEX2hQ \
  --client-secret '{{secret:sec_01}}' \
  --scopes '["tweet.read","users.read","offline.access"]'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';
const naturaliEngine = new NaturaliEngineClient({
  baseUrl: 'https://api.example.com',
  token: 'sk_...',
});

const { data, error } = await naturaliEngine.oauthClients.createOauthClient({
  body: {
    project_id: 'proj_ABC',
    name: 'x',
    authorize_url: 'https://x.com/i/oauth2/authorize',
    token_url: 'https://api.x.com/2/oauth2/token',
    revocation_url: 'https://api.x.com/2/oauth2/revoke',
    client_id: 'Tm9ZWdEX2hQ',
    client_secret: '{{secret:sec_01}}',
    scopes: ['tweet.read', 'users.read', 'offline.access'],
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/oauth-clients \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"project_id": "proj_ABC", "name": "x", "authorize_url": "https://x.com/i/oauth2/authorize", "token_url": "https://api.x.com/2/oauth2/token", "revocation_url": "https://api.x.com/2/oauth2/revoke", "client_id": "Tm9ZWdEX2hQ", "client_secret": "{{secret:sec_01}}", "scopes": ["tweet.read", "users.read", "offline.access"]}'
```

</TabItem>
</Tabs>
