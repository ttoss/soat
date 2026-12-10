---
description: 'The Actors module represents people, bots, and external participants within a naturali engine project, correlating them with external systems via external_id.'
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Actors

Actors are people, bots, or other participants within a project. A common use is external contacts such as WhatsApp numbers, with `external_id` holding the phone number.

## Overview

An Actor belongs to a project and has a display name, an optional `external_id`, and optional links to an [Agent](./agents.md) or [Chat](./chats.md). Actors are identified by a public `id` prefixed with `actor_`. The internal database primary key is never returned.

> See the [Permissions Reference](../permissions.md) for the IAM action strings for this module.

## Related Tutorials

- [Cap Spend Per End User - Step 4 (Create an actor per end user)](/docs/tutorials/cap-spend-per-end-user#step-4--create-an-actor-per-end-user)
- [Cap Spend Per End User - Step 5 (Run a turn through a session bound to the actor)](/docs/tutorials/cap-spend-per-end-user#step-5--run-a-turn-through-a-session-bound-to-the-actor)
- [Route Work with a Decider - Step 3 (Tag two customers)](/docs/tutorials/route-work-with-a-decider#step-3--tag-two-customers)

## Data Model

| Field          | Type           | Required | Description                                                                                                                  |
| -------------- | -------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `id`           | string         | —        | Public identifier prefixed with `actor_`                                                                                     |
| `project_id`   | string         | —        | Public ID of the owning project (`proj_` prefix)                                                                             |
| `name`         | string         | Yes      | Display name of the actor                                                                                                    |
| `external_id`  | string         | No       | External identifier (e.g. WhatsApp phone number, `x:<account id>` for a sign-in). Unique per project; `null` is never unique |
| `instructions` | string \| null | No       | Persona-specific instructions composed into the effective system prompt for generate calls                                   |
| `agent_id`     | string \| null | No       | Public ID of the linked [Agent](./agents.md) (`agent_` prefix). Mutually exclusive with `chat_id`                            |
| `chat_id`      | string \| null | No       | Public ID of the linked [Chat](./chats.md) (`chat_` prefix). Mutually exclusive with `agent_id`                              |
| `identities`   | string[]       | —        | The actor's sign-in [identities](#identities), oldest first; `external_id` is one of them                                    |
| `tags`         | object         | No       | Key-value string pairs used for ABAC conditions (see [Tags](#tags))                                                          |
| `created_at`   | string         | —        | ISO 8601 creation timestamp                                                                                                  |
| `updated_at`   | string         | —        | ISO 8601 last-updated timestamp                                                                                              |

## Key Concepts

### external_id and Idempotent Creation

`external_id` correlates an Actor with an external record (WhatsApp number, CRM contact ID). Unique per project at the database level; the same value may recur across projects. `null`/absent is never a duplicate (PostgreSQL NULL semantics).

:::warning[Choose this value knowing it egresses]

Whenever a generation runs in a [session](./sessions.md) bound to this actor, `external_id` is auto-populated into `tool_context` and sent as the `X-Naturali-Engine-Context-actor_external_id` header to **every** `http` and `mcp` tool the agent calls, including endpoints you do not control.

With third-party endpoints in the tool set, prefer an opaque internal identifier and correlate on your side. See [Tool Context](../advanced/tool-context.md#security).

:::

With `external_id`, [`POST /actors`](/docs/api/actors/create-actor) is **find-or-create** through [identities](#identities):

- No actor of the project holds `external_id` as an identity: created with it as its first identity, `201 Created`.
- One does: that actor is returned as-is with `200 OK`; other request fields (name, instructions, etc.) are not applied.

[`PATCH /actors/{actor_id}`](/docs/api/actors/update-actor) with an `external_id` links it as an identity too; one another actor holds is `409 IDENTITY_ALREADY_LINKED`.

This makes creation safe to repeat from event-driven pipelines (e.g. an inbound WhatsApp message). Without `external_id`, [`POST /actors`](/docs/api/actors/create-actor) always creates and returns `201 Created`.

### Sign-in through an OAuth provider

An [OAuth connection](./oauth-connections.md#sign-in) with `sign_in: true` signs a person in through any provider whose [OAuth client](./oauth-clients.md#identity) declares `identity`: its callback finds the actor holding the identity `<provider>:<account id>` (`x:1234567890`, `google:1089…`), or creates it, the same find-or-create as [`POST /actors`](/docs/api/actors/create-actor), and hands your app a single-use `sign_in_code`. [`POST /api/v1/oauth-connections/sign-in/verify`](/docs/api/oauth-connections/verify-oauth-sign-in) trades it for an [actor token](./actor-tokens.md); an unknown, spent, expired or other-project code is `400 OAUTH_SIGN_IN_CODE_INVALID`. Create actors for people known before their first sign-in with that `external_id`, and the sign-in finds them.

### Identities

An actor has sign-in identities, `<provider>:<id>` strings (`email:ada@example.com`, `x:1234567890`, `google:1089…`), each unique within its project, so one person signing in several ways is one actor. Its `external_id` is one of them. Every find-or-create of an actor resolves through them: [`POST /actors`](/docs/api/actors/create-actor) with `external_id`, and a [sign-in](./oauth-connections.md#sign-in).

| Field        | Type           | Description                                                                                                                                                                                   |
| ------------ | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `identity`   | string         | `<provider>:<id>`                                                                                                                                                                             |
| `provider`   | string \| null | The part before the first `:`; `null` for an `external_id` without one                                                                                                                        |
| `source`     | object         | `{ type: "oauth_client", id }`: the OAuth client that proved it, kept after the client is deleted; `{ type: "caller", principal_type, principal_id, acts_for }`: the principal that linked it |
| `created_at` | string         | ISO 8601 timestamp                                                                                                                                                                            |

- [`GET /actors/{actor_id}/identities`](/docs/api/actors/list-actor-identities) lists them (`actors:ListActorIdentities`).
- [`POST /actors/{actor_id}/identities`](/docs/api/actors/link-actor-identity) with `{ "identity": "<provider>:<id>" }` links one as the caller (`actors:LinkActorIdentity`): `201`, or `200` when the actor already holds it. An identity another actor of the project holds is `409 IDENTITY_ALREADY_LINKED`, whose message and `meta` name no actor.
- An [OAuth connection with `link: true`](./oauth-connections.md#linking-an-identity) links the identity the provider proves.
- [`DELETE /actors/{actor_id}/identities/{identity}`](/docs/api/actors/unlink-actor-identity) unlinks one (`actors:UnlinkActorIdentity`); the actor's last is `400 IDENTITY_LAST`. Unlinking the identity that is its `external_id` clears `external_id`.

Deleting the actor deletes its identities.

### Agent and Chat Linking

An Actor links to an Agent or a Chat, not both; the link selects the AI backend for generate calls for the actor.

- `agent_id` links an Agent; `chat_id` a Chat. Either must be in the actor's project.
- `null` in [`PATCH /actors/:id`](/docs/api/actors/update-actor) unlinks.
- Both in one request: `400 Bad Request`.

### Per-Actor Memory

An actor has no memory field; retrieval scope comes from the agent's `knowledge_config` only. Keep the actor→store mapping in your application and pass it per call.

Create one [memory store](./memories.md) per end user (keyed by `external_id`, for instance) and name it in the generate body:

```json
{
  "knowledge_config": {
    "memory_store_ids": ["mstore_V1StGXR8Z5jdHi6B"],
    "write_memory_store_id": "mstore_V1StGXR8Z5jdHi6B"
  }
}
```

`memory_store_ids` is **unioned** with the agent's stored config and `tags` pairs are merged, so a per-actor store extends the shared scope. Without a mapping table, tag the store (`tags`, e.g. `{ "actor": "<external_id>" }`) or name it after the `external_id` and look it up with [`GET /memory-stores`](/docs/api/memory-stores/list-memory-stores).

Deleting an actor deletes nothing in any memory store.

### Work an actor's turn starts

A request serves an actor when a turn of that actor makes it (a [`builtin`](./tools.md#builtin) tool call of a [session](./sessions.md) bound to the actor), when it carries an [`On-Behalf-Of`](./tools.md#writing-on-behalf-of-a-tool-call) assertion of such a call, or when the actor's own [access token](./actor-tokens.md#calling-the-api-as-the-actor) authenticates it. Work the request starts serves the same actor: an [orchestration run](./orchestrations.md), a [task](./workflows.md)'s dispatches and a generation with no session of its own run their generations for it, so they read and write [that actor's memories](./memories.md) only. A [playbook case](./playbooks.md#cases-of-an-end-user) serves its own `actor_id`. A request serving an actor reaches that actor's sessions, conversations, memories and cases only: another actor's, or one of no actor, is `404`, a listing returns the actor's own, and a create or a listing naming another `actor_id` is `400 ACTOR_MISMATCH` (a create must name the actor).

### Instructions

`instructions` is injected into the system prompt when a generation is scoped to this actor: persona context (tone, name, constraints) consistent across interactions. `null` in [`PATCH /actors/:id`](/docs/api/actors/update-actor) clears it.

### Filtering

[`GET /actors`](/docs/api/actors/list-actors) filters by `project_id`, `external_id` (exact match — use it to resolve an external identifier to an `actor_` ID), and `name` (partial, case-insensitive), paged with `limit`/`cursor` in the [list envelope](../api/index.md#pagination).

### Project Scope

Project-scoped API keys make `project_id` optional (omitted defaults to the key's project; a different project is `403`); JWT callers must supply it on writes. See [Implicit project id](./api-keys.md#implicit-project-id).

### Tokens for an actor

A project's [actor issuer](./actor-issuer.md) signs short-lived tokens naming an actor (`sub`) and its `external_id`. An `http` tool sends one with [`execute.auth.type: actor_token`](./tools.md#who-a-call-is-for-actor_token-and-caller_token); [actor tokens](./actor-tokens.md) hand one to an application, directly or [after a sign-in](#sign-in-through-an-oauth-provider). Deleting an actor revokes its actor tokens.

### Tags

Key-value string pairs managed via `tags` or the tag sub-endpoints, matched by `iam:ResourceTag/<key>`. `tags` on [`PATCH /api/v1/actors/{actor_id}`](/docs/api/actors/update-actor) replaces the whole bag; omit it to keep the bag. [`GET /api/v1/actors`](/docs/api/actors/list-actors) filters by pair with `?tags=key:value` (repeatable, all must match). SRN type `actor` (`srn:project/proj_ABC/actor/actor_123`). See [IAM — Tags](iam.md#tags) and [SRNs](iam.md#naturali-engine-resource-names-srns).

## Examples

### Create an actor

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-actor \
  --project-id proj_ABC \
  --name Alice \
  --external-id +15551234567
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
// SDK
import { NaturaliEngineClient } from '@naturali/engine-sdk';
const naturaliEngine = new NaturaliEngineClient({
  baseUrl: 'https://api.example.com',
  token: 'sk_...',
});

const { data, error } = await naturaliEngine.actors.createActor({
  body: {
    project_id: 'proj_ABC',
    name: 'Alice',
    external_id: '+15551234567',
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/actors \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "project_id": "proj_ABC",
    "name": "Alice",
    "external_id": "+15551234567"
  }'
```

</TabItem>
</Tabs>

With `external_id` the call is an idempotent upsert: `201` first, `200` thereafter ([external_id and Idempotent Creation](#external_id-and-idempotent-creation)). Policy examples: [IAM — Examples](iam.md#examples).

### Get an actor

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine get-actor --actor-id actor_123
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.actors.getActor({
  path: { actor_id: 'actor_123' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl https://api.example.com/api/v1/actors/actor_123 \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>
