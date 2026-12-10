---
description: 'Per-actor OAuth 2.0 grants: naturali engine runs the authorization, keeps the tokens encrypted, refreshes them, and http tools call the provider as the actor.'
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# OAuth Connections

One [actor's](./actors.md) grant at a provider through an [OAuth client](./oauth-clients.md). naturali engine runs the authorization code flow, keeps the tokens encrypted, refreshes them, and an `http` tool with [`auth.type: oauth_connection`](./tools.md#computed-credentials-executeauth) calls the provider as the actor the turn runs for.

## Overview

1. [`POST /api/v1/oauth-connections`](/docs/api/oauth-connections/create-oauth-connection) with the client and the actor returns an `authorize_url`.
2. Send the person to it. They consent at the provider, which redirects to the callback with `code` and `state`.
3. [`GET /api/v1/oauth-connections/callback`](/docs/api/oauth-connections/complete-oauth-connection) exchanges the code and the connection becomes `connected`.
4. In a [session](./sessions.md) for that actor, or called directly with its `actor_id`, an `http` tool with `auth: { "type": "oauth_connection", "oauth_client_id": "oauc_…" }` sends `Authorization: Bearer <the actor's access token>`.

Tokens are write-only: no route returns them.

> See the [Permissions Reference](../permissions.md) for the IAM action strings for this module.

## Data Model

| Field             | Type           | Description                                                            |
| ----------------- | -------------- | ---------------------------------------------------------------------- |
| `id`              | string         | Public identifier (e.g. `ocon_…`)                                      |
| `project_id`      | string         | ID of the owning project                                               |
| `oauth_client_id` | string         | The OAuth client it connects through                                   |
| `actor_id`        | string         | The actor the grant is for; absent while a sign-in awaits its callback |
| `status`          | string         | `pending`, `connected` or `disconnected`                               |
| `scopes`          | string[]       | Scopes the provider granted; the client's `scopes` when it names none  |
| `expires_at`      | string \| null | When the current access token expires                                  |
| `connected_at`    | string \| null | When the last authorization completed                                  |
| `error`           | object \| null | `{ code, message }` of the last failed authorization or refresh        |
| `created_at`      | string         | ISO 8601 creation timestamp                                            |
| `updated_at`      | string         | ISO 8601 last-updated timestamp                                        |

[`POST /api/v1/oauth-connections`](/docs/api/oauth-connections/create-oauth-connection) also returns `authorize_url` and `authorize_url_expires_at`.

## Key Concepts

### One connection per actor and client

Starting again for the same actor and client restarts the same connection (`200` instead of `201`), with a new `authorize_url`. A connected connection keeps its tokens until the new authorization completes.

### The authorization

- `state` is random, single-use and expires after 10 minutes; a replayed, unknown or expired one is `400 OAUTH_CALLBACK_FAILED`.
- PKCE `S256` is used unless the client sets `pkce: false`.
- A refused consent (`error=access_denied`) or a code the token endpoint refuses is `400 OAUTH_CALLBACK_FAILED`, and an unconnected connection becomes `disconnected` with the `error`.
- The token endpoint answers JSON, or a form-encoded body labelled `application/x-www-form-urlencoded`. An answer carrying `error`, even with `200`, or without `access_token` is a refusal; one without `expires_in` leaves `expires_at` `null`.
- The token and revocation requests pass the deployment's [egress rule](../self-hosting/configuration.md#outbound-egress), as an `http` tool's target does: a non-public address or a local name (`localhost`, `*.local`, `*.internal`) is refused unless the operator lists it in `TOOL_EGRESS_ALLOWED_HOSTS`.
- With `return_url`, the callback redirects there instead, adding `oauth_connection_id` and `status` (`connected` or `failed`) to its query, and `error` (the error code) when it failed.

Whoever consents at the `authorize_url` connects their account to the actor it was started for: hand it only to that person.

### Sign-in

A connection can sign a person in instead of connecting an actor you name: [`POST /api/v1/oauth-connections`](/docs/api/oauth-connections/create-oauth-connection) with `sign_in: true`, no `actor_id`, and a `return_url`, through a client declaring [`identity`](./oauth-clients.md#identity). Starting one also needs `actors:CreateActor`, since whoever consents gets an actor.

1. The start answers a `pending` connection with no `actor_id`, and its `authorize_url`.
2. At the callback the server exchanges the code, reads the person's account at the client's `userinfo_url`, and finds the actor holding the [identity](./actors.md#identities) `<provider>:<account id>`, creating it the first time with that `external_id` (named by `name_path`, else `username_path`). An actor created earlier with that `external_id` through [`POST /api/v1/actors`](/docs/api/actors/create-actor), or one the identity was [linked](#linking-an-identity) to, is the one found.
3. The connection becomes that actor's. When the actor already has a connection through the client, that connection takes the new grant, as a re-authorization would, and the sign-in's is removed: `oauth_connection_id` in the redirect names the one that holds the grant.
4. The callback redirects to `return_url` adding `oauth_connection_id`, `status=connected` and `sign_in_code`.
5. Your server trades the code at [`POST /api/v1/oauth-connections/sign-in/verify`](/docs/api/oauth-connections/verify-oauth-sign-in) with `audience` and `policy_ids`, using a credential of the project, for an actor token, exactly as [`POST /api/v1/actor-tokens`](/docs/api/actor-tokens/create-actor-token) mints one: `actors:CreateActorToken` on the actor, and the caller must hold what `policy_ids` grant. The answer adds `created` (whether the sign-in created the actor) and `profile` (`id`, and `name`, `username`, `email`, `avatar_url` where the identity names them).

The code is random (256 bits), stored only as its SHA-256, works once, expires after 5 minutes, and is redeemable only with a credential of its project; anything else is `400 OAUTH_SIGN_IN_CODE_INVALID`. A refusal of the verify (`403`, `POLICY_GRANT_NOT_HELD`, a bad `audience`) leaves the code unspent.

A refused consent, a code the token endpoint refuses, or an identity that cannot be read (`userinfo_url` refuses the token, answers no JSON, or holds no account id at `id_path`) redirects with `status=failed`, `error` (`OAUTH_CALLBACK_FAILED` or `OAUTH_IDENTITY_FAILED`) and no code, and keeps no connection. A sign-in abandoned before its callback is removed at the client's next sign-in once its `state` expired.

`return_url` keeps the query it carries: add a value of your own, such as a nonce held in the browser's cookie, and check it on arrival, so a code is accepted only in the browser that started the sign-in.

### Linking an identity

A connection with `link: true` and an `actor_id` adds a sign-in method to an actor you name: the person signed in by email connects X, and signing in with X later lands on the same actor. It needs a client declaring [`identity`](./oauth-clients.md#identity) (else `400 VALIDATION_FAILED` naming `link`), `actors:LinkActorIdentity` on the actor, and is refused beside `sign_in` (`400` naming `link`).

At the callback the server reads the person's account as a sign-in does and links `<provider>:<account id>` to the actor as one of its [identities](./actors.md#identities), with `source` `{ type: "oauth_client", id }`; the connection is that actor's. Linking an identity the actor already holds connects again. An identity another actor of the project holds fails the callback with `IDENTITY_ALREADY_LINKED` (a redirect with `status=failed` and `error=IDENTITY_ALREADY_LINKED`, else `409`), names no actor, and the connection keeps no new tokens.

### Using a connection from a tool

The tool sends the token of the connection held by the call's actor: the actor in the turn's [`tool_context`](../advanced/tool-context.md), which the server pins, or the `actor_id` of a direct [`POST /api/v1/tools/{tool_id}/call`](/docs/api/tools/call-tool), which must be an actor of the calling project. A caller never names the actor through `tool_context`. Each call needs `oauth-connections:UseOauthConnection` on the connection (`srn:project/<project_id>/oauth_connection/<oauth_connection_id>`) from the caller and, in a turn, the agent's [`policy_ids`](./agents.md); `${iam:ActorId}` in a policy condition binds to the turn's actor. A refusal reaches the model as the tool's result, the [denial body](./iam.md#what-a-denial-looks-like), or answers the direct call with `403`, and nothing is sent.

A call with no actor is `502 TOOL_AUTH_FAILED`. An actor with no `connected` connection (none made, disconnected, or its refresh refused) is `409 OAUTH_CONNECTION_REQUIRED`, telling the actor to reconnect; error `meta` carries `oauth_client_id`, `actor_id` and, when one exists, `oauth_connection_id`, the ids a client needs to start the connection again. In a turn the model reads it as the tool's error.

### Refresh

An access token within 60 seconds of `expires_at` is refreshed before it is sent. Refreshes take a per-connection lock, so concurrent calls refresh once: providers such as X rotate the refresh token on every use, and a second refresh with the old one would be refused. A refresh the provider refuses (`4xx`) sets the connection `disconnected` with `OAUTH_CONNECTION_REFRESH_FAILED` and answers the call `409 OAUTH_CONNECTION_REQUIRED`; a provider that cannot answer (`5xx`, network, an answer cut short) fails only that call, `502 TOOL_AUTH_FAILED`.

### Deletion

[`DELETE /api/v1/oauth-connections/{oauth_connection_id}`](/docs/api/oauth-connections/delete-oauth-connection) revokes the refresh token (else the access token) at the client's `revocation_url`, then deletes; a failed revocation does not stop the deletion. Deleting the actor or the OAuth client deletes its connections; the identities an OAuth client proved stay with their actors.

### Events

| Event                            | Emitted when                                                                                                      |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `oauth_connections.connected`    | Every completed authorization, first connect and re-authorization alike                                           |
| `oauth_connections.disconnected` | The connection moves to `disconnected`: a refused refresh, or a failed authorization of an unconnected connection |

`data` is the connection as `GET` reads it (`id`, `actor_id`, `oauth_client_id`, `status`, `scopes`, `error`, …), never a token. A routine refresh emits nothing, and a failure that leaves the status where it was emits nothing. Both reach [webhooks](./webhooks.md) and [event triggers](./triggers.md#event-triggers), read-guarded by `oauth-connections:GetOauthConnection`; filter on one client with `event_data: { "oauth_client_id": "oauc_…" }`.

## Configuration

| Environment Variable       | Required | Description                                                                                                                     |
| -------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `SECRETS_ENCRYPTION_KEY`   | Yes      | Encrypts the stored tokens and PKCE verifiers, as it does [secrets](./secrets.md#configuration).                                |
| `NATURALI_ENGINE_BASE_URL` | No       | Builds the default callback `{NATURALI_ENGINE_BASE_URL}/api/v1/oauth-connections/callback` for a client with no `redirect_uri`. |

## Examples

### Start a connection

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-oauth-connection --oauth-client-id oauc_01 --actor-id actor_01 \
  --return-url https://app.example.com/settings/connections
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } =
  await naturaliEngine.oauthConnections.createOauthConnection({
    body: {
      oauth_client_id: 'oauc_01',
      actor_id: 'actor_01',
      return_url: 'https://app.example.com/settings/connections',
    },
  });
if (error) throw new Error(JSON.stringify(error));
// Send the person to data.authorize_url
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/oauth-connections \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"oauth_client_id": "oauc_01", "actor_id": "actor_01", "return_url": "https://app.example.com/settings/connections"}'
```

</TabItem>
</Tabs>

### Sign a person in

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-oauth-connection --oauth-client-id oauc_01 --sign-in true \
  --return-url https://app.example.com/signed-in
# After the redirect, trade its sign_in_code:
naturali-engine verify-oauth-sign-in --project-id proj_ABC --sign-in-code osic_01 \
  --audience https://app.example.com --policy-ids '["pol_01"]'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const started = await naturaliEngine.oauthConnections.createOauthConnection({
  body: {
    oauth_client_id: 'oauc_01',
    sign_in: true,
    return_url: 'https://app.example.com/signed-in',
  },
});
if (started.error) throw new Error(JSON.stringify(started.error));
// Send the person to started.data.authorize_url; after the redirect:
const { data, error } = await naturaliEngine.oauthConnections.verifyOauthSignIn(
  {
    body: {
      project_id: 'proj_ABC',
      sign_in_code: 'osic_01',
      audience: 'https://app.example.com',
      policy_ids: ['pol_01'],
    },
  }
);
if (error) throw new Error(JSON.stringify(error));
// data.actor_id, data.access_token, data.refresh_token, data.created
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/oauth-connections \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"oauth_client_id": "oauc_01", "sign_in": true, "return_url": "https://app.example.com/signed-in"}'
curl -X POST https://api.example.com/api/v1/oauth-connections/sign-in/verify \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"project_id": "proj_ABC", "sign_in_code": "osic_01", "audience": "https://app.example.com", "policy_ids": ["pol_01"]}'
```

</TabItem>
</Tabs>

### Call the provider as the actor

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-tool --project-id proj_ABC --name get-my-x-profile --type http \
  --execute '{"url": "https://api.x.com/2/users/me", "method": "GET", "auth": {"type": "oauth_connection", "oauth_client_id": "oauc_01"}}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.tools.createTool({
  body: {
    project_id: 'proj_ABC',
    name: 'get-my-x-profile',
    type: 'http',
    execute: {
      url: 'https://api.x.com/2/users/me',
      method: 'GET',
      auth: { type: 'oauth_connection', oauth_client_id: 'oauc_01' },
    },
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/tools \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"project_id": "proj_ABC", "name": "get-my-x-profile", "type": "http", "execute": {"url": "https://api.x.com/2/users/me", "method": "GET", "auth": {"type": "oauth_connection", "oauth_client_id": "oauc_01"}}}'
```

</TabItem>
</Tabs>

### Call the provider as the actor without a session

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine call-tool --tool-id tool_01 --actor-id actor_01
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.tools.callTool({
  path: { tool_id: 'tool_01' },
  body: { actor_id: 'actor_01' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/tools/tool_01/call \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"actor_id": "actor_01"}'
```

</TabItem>
</Tabs>
