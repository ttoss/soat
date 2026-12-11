---
description: 'A simplified one-user-to-one-agent conversational interface owned by an agent.'
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Sessions

A simplified 1 user ↔ 1 agent conversational interface, owned by an agent.

## Overview

Sessions hide the underlying [Conversation](./conversations.md) and generation plumbing; the [Actor](./actors.md) is not hidden and not created for you (link one with `actor_id`). An interaction takes three calls (create a session, save a user message, trigger generation), or two with `auto_generate`. See [Chat with an LLM - Step 5 (Create a session)](/docs/tutorials/chat-with-llm#step-5--create-a-session) and [Step 6 (Send messages and receive replies)](/docs/tutorials/chat-with-llm#step-6--send-messages-and-receive-replies).

Sessions are a top-level resource at `/sessions`. Each belongs to an [Agent](./agents.md): set `agent_id` on create (an agent outside the projects the caller reaches is `404`, the same as one that does not exist) and filter by it with [`GET /sessions?agent_id=`](/docs/api/sessions/list-sessions). Each session exposes its `conversation_id` as an escape hatch to the full [Conversations](./conversations.md) API; list a session's messages via [`GET /conversations/:conversation_id/messages`](/docs/api/conversations/list-conversation-messages) (governed by `conversations:GetConversation`, not the `agents:*` session actions).

> See the [Permissions Reference](../permissions.md) for the IAM action strings for this module.

## Related Tutorials

- [Chat with an LLM - Step 5 (Create a session)](/docs/tutorials/chat-with-llm#step-5--create-a-session)
- [Chat with an LLM - Step 6 (Send messages and receive replies)](/docs/tutorials/chat-with-llm#step-6--send-messages-and-receive-replies)
- [Debug Session, Generation, and Trace History - Step 4 (Retrieve the full session message timeline)](/docs/tutorials/debug-session-generation-trace-history#step-4---retrieve-the-full-session-message-timeline)

## Data Model

### Session

| Field                    | Type            | Description                                                                                                                                              |
| ------------------------ | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                     | string          | Public identifier prefixed with `sess_`                                                                                                                  |
| `agent_id`               | string          | Public ID of the agent this session belongs to; kept after a [shared](./shares.md#using-a-shared-agent) agent is deleted by its owner                    |
| `conversation_id`        | string          | Public ID of the underlying conversation                                                                                                                 |
| `status`                 | string          | `open` (default), `closed`, or `expired`; any other value is `400 VALIDATION_FAILED`                                                                     |
| `name`                   | string          | Optional display name                                                                                                                                    |
| `actor_id`               | string \| null  | Optional public ID of the [Actor](./actors.md) linked on create (`actor_` prefix); `null` when none was supplied                                         |
| `tags`                   | object          | Free-form key-value metadata                                                                                                                             |
| `auto_generate`          | boolean         | When `true`, saving a message automatically triggers LLM generation (default: `false`)                                                                   |
| `message_delay_seconds`  | integer \| null | Debounce delay in seconds before the LLM is called after a user message. `null` means no delay (default).                                                |
| `inactivity_ttl_seconds` | integer         | Seconds of inactivity before the session expires. `0` means never expires (default: `0`)                                                                 |
| `max_context_messages`   | integer \| null | Most recent messages sent to the model per generation, over the agent's own; `null` defers to the agent (default). See [Context window](#context-window) |
| `last_activity_at`       | string \| null  | ISO 8601 timestamp of the last user message; `null` until the first message is added                                                                     |
| `forked_from_session_id` | string \| null  | Public ID of the session this one was [forked](#forking) from; `null` when it is not a fork, or once the parent is deleted                               |
| `forked_from_position`   | integer \| null | Parent conversation `position` this session branched after; `null` when it is not a fork or was forked at the tip                                        |
| `usage`                  | object          | What the session's generations cost — `cost_usd` and token counts. Single-session read only; see [Session cost](#session-cost)                           |
| `created_at`             | string          | ISO 8601 creation timestamp                                                                                                                              |
| `updated_at`             | string          | ISO 8601 last-updated timestamp                                                                                                                          |

### Message (within a session)

A session's messages are its conversation's [Conversation Messages](./conversations.md#conversation-message). [`GET /api/v1/sessions/{session_id}/messages`](/docs/api/sessions/list-session-messages) lists them, ordered by `position` (`?order=desc` reads from the end), checked as `agents:GetSession` on the session: a grant on the session reads its history, with no `conversations:*` action.

When creating a session message (`POST .../messages`), send one of:

- `message`: raw text body
- `file_ids`: files sent to the model natively, with or without `message` ([Files in a turn](./conversations.md#files-in-a-turn))
- `document_id`: public ID of an existing document in the session's project (its content is used as the message text); one in another project answers `404 RESOURCE_NOT_FOUND`, as an unknown id does. It excludes `message` and `file_ids`

An optional `idempotency_key` string can accompany either variant — see [Idempotency](#idempotency).

### Generated turn

What [`POST /api/v1/sessions/{session_id}/generate`](/docs/api/sessions/generate-session-response) with `?wait=true`, an auto-generating [`POST /api/v1/sessions/{session_id}/messages`](/docs/api/sessions/add-session-message) and [`POST /api/v1/sessions/{session_id}/tool-outputs`](/docs/api/sessions/submit-session-tool-outputs) answer. It is the body [conversation generate](./conversations.md#generating-the-next-message) answers.

A completed turn is stored right after the last message it read, so a message sent while it ran or waited on `tool-outputs` stays after it, and it emits `conversation_messages.generated` whichever of the three routes, or the agent's [`POST /api/v1/agents/{agent_id}/generate/{generation_id}/tool-outputs`](/docs/api/agents/submit-agent-tool-outputs), completed it.

`tool-outputs` takes only a `generation_id` that ran in the session's conversation. Any other, such as a bare agent generation or another session's, is `404 GENERATION_NOT_FOUND` before any output is submitted, so that generation stays paused.

| Field             | Type   | Description                                                                                                                                                                 |
| ----------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status`          | string | `completed` or `requires_action`                                                                                                                                            |
| `content`         | string | The generated text. `completed` only                                                                                                                                        |
| `message`         | object | The stored assistant [Conversation Message](./conversations.md#conversation-message), as the conversation lists it; its `document_id` addresses the reply. `completed` only |
| `model`           | string | Model used. `completed` only                                                                                                                                                |
| `generation_id`   | string | The generation that produced the turn                                                                                                                                       |
| `trace_id`        | string | The generation's trace                                                                                                                                                      |
| `required_action` | object | Client tool calls to resolve through `tool-outputs`. `requires_action` only: nothing is stored yet, so there is no `message`                                                |

## Key Concepts

### Naming and permissions

A session is named under its agent, `srn:project/<project_id>/agent/<agent_id>/session/<session_id>` (a [child resource](./iam.md#resource-types)): a statement on the agent, or on its sessions, reaches them.

| Call                                                                                                               | Checked on                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`POST /api/v1/sessions`](/docs/api/sessions/create-session)                                                       | `agents:CreateSession` on the agent's sessions, `…/agent/<agent_id>/session`; refused `403` for another agent in a project the caller's policies name                 |
| [`GET /api/v1/sessions`](/docs/api/sessions/list-sessions)                                                         | `agents:ListSessions` on `…/agent/<agent_id>/session` with `agent_id`, else on every agent's, `…/agent/*/session`; the list shows only the sessions evaluation allows |
| Every `/sessions/{session_id}` route (read, update, delete, messages, history, generate, tool outputs, tags, fork) | its action on the session's own name                                                                                                                                  |

A policy confining a principal to one agent's sessions:

```json
{
  "statement": [
    {
      "effect": "Allow",
      "action": [
        "agents:CreateSession",
        "agents:GetSession",
        "agents:ListSessions",
        "agents:SendSessionMessage"
      ],
      "resource": [
        "srn:project/proj_V1StGXR8Z5jdHi6B/agent/agent_V1StGXR8Z5jdHi6B/session"
      ]
    }
  ]
}
```

`agent_id` in the query string, the filter of [`GET /api/v1/sessions`](/docs/api/sessions/list-sessions), also pins every `/sessions/{session_id}` route: get, update, delete, messages, generate, tool outputs, fork, forks and tags. A session with another agent is `404 RESOURCE_NOT_FOUND`, as if it did not exist. A [builtin tool](./tools.md#builtin) presetting `agent_id` therefore confines every session action it binds to that agent's sessions; on a fork the pin names the parent's agent and `target_agent_id` the fork's.

### How Sessions Relate to Other Concepts

| Concept           | Relationship                                                                        |
| ----------------- | ----------------------------------------------------------------------------------- |
| **Chats**         | Raw LLM completions — no agents, no tools, caller manages history                   |
| **Sessions**      | 1 user ↔ 1 agent — full tool support, automatic history, owned by an agent          |
| **Conversations** | Multi-party dialogue engine — powers sessions internally, available as escape hatch |

### Tags

Key-value string pairs, set on [`POST /api/v1/sessions`](/docs/api/sessions/create-session) and managed via the tag sub-endpoints. [`GET /api/v1/sessions`](/docs/api/sessions/list-sessions) filters by pair with `?tags=key:value` (repeatable, all must match). Policy conditions read the same pairs through `iam:ResourceTag/<key>`; pass `?project_id=` for a conditioned policy to narrow the listing. See [IAM — Tags](iam.md#tags).

### The Session's End User (Actor)

A session has an end user only when `actor_id` is supplied on create; [Actors](./actors.md) are never auto-created here. End-user attribution on the resulting [usage](./usage.md#end-user-attribution) events is derived from the session's actor, so a session without one produces generations that match no `actor`-scoped [quota](./quotas.md#actor-scope). Attach an actor before relying on a per-user spend cap.

The session's [conversation](./conversations.md) is its actor's: it carries the session's `actor_id` (none for a session without one), set when the session creates it and never changed. A request serving that actor reads the session's history through [`GET /api/v1/sessions/{session_id}/messages`](/docs/api/sessions/list-session-messages), and a [memory rule](./memories.md#memory-rules) firing on a session turn writes memories of that actor.

A request that [serves an actor](./actors.md#work-an-actors-turn-starts) reaches that actor's sessions only: another actor's session, or one with no actor, is `404` on every `/sessions/{session_id}` route, a listing returns the actor's own, and a create or a listing whose `actor_id` names another actor (a create naming none included) is `400 ACTOR_MISMATCH`.

### Session cost

[`GET /api/v1/sessions/{session_id}`](/docs/api/sessions/get-session) carries a `usage` object — `cost_usd` plus `input_tokens`, `output_tokens`, `cached_tokens`, `cache_write_tokens` and `reasoning_tokens` — summed across every metered generation dispatched through the session. It is the same shape an [orchestration run](./orchestrations.md#run-usage) reports.

- **Single read only.** Session and fork listings omit the field.
- **A fork starts at zero.** It does not inherit what the copied history cost, so summing `usage` across a session and its forks never double-counts.
- **Only its own generations.** Work done around a session without a generation of its own (a memory extraction pass, for instance) is metered on the project and appears in no session's figure.

For a window, a split by day or model, or one end user across every session, use the aggregate: [`GET /api/v1/usage/aggregate?session_id=…`](/docs/api/usage/get-usage-aggregate). See [End-user attribution](./usage.md#end-user-attribution).

### Lifecycle

A session starts `open` and can be updated to `closed`. If `inactivity_ttl_seconds` is configured, the status transitions to `expired` lazily when the session is next fetched or listed after the TTL elapses. See [Deletion](#deletion).

### Sessions on a shared agent

A key or OAuth token scoped to a project that accepted a [share](./shares.md#using-a-shared-agent) of an agent opens a session on it in that project: the turns run on the publisher's configuration and are recorded, metered and governed in the grantee. Deleting the agent in the publisher's project leaves the session readable, and a new turn answers `400 AGENT_NOT_FOUND`.

### Deletion

`DELETE .../sessions/:session_id` deletes the session with its underlying [Conversation](./conversations.md), as deleting that conversation does: every [message](#message-within-a-session) and the [Document](./documents.md) behind each go with it, except a document a [fork](#forking) still references.

Deletion does **not** remove:

- **The session's actor.** The [Actor](./actors.md) referenced by `actor_id` is left untouched.
- **Generations and traces.** A session's [generations and traces](./traces.md#debugging-joins-trace-generation-session) are not linked to the session or conversation record and remain queryable via [`GET /api/v1/traces/{trace_id}`](/docs/api/traces/get-trace).

Delete these explicitly beforehand for a full cleanup.

### Forking

[`POST /api/v1/sessions/{session_id}/fork`](/docs/api/sessions/fork-session) branches a new session from a point in an existing one: same context, different continuation (e.g. a stricter prompt or another agent version against the context that produced a bad answer at message 7).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine fork-session \
  --session-id "$SESSION_ID" \
  --fork-at-position 7 \
  --target-agent-id agent_V1StGXR8Z5jdHi6B \
  --name "retry with stricter system prompt" \
  --tags '{ "experiment": "prompt-v2" }'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.sessions.forkSession({
  path: { session_id: SESSION_ID },
  body: {
    fork_at_position: 7,
    target_agent_id: 'agent_V1StGXR8Z5jdHi6B',
    name: 'retry with stricter system prompt',
    tags: { experiment: 'prompt-v2' },
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST "$NATURALI_ENGINE_URL/api/v1/sessions/$SESSION_ID/fork" \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{
        "fork_at_position": 7,
        "target_agent_id": "agent_V1StGXR8Z5jdHi6B",
        "name": "retry with stricter system prompt",
        "tags": { "experiment": "prompt-v2" }
      }'
```

</TabItem>
</Tabs>

| Field              | Default            | Meaning                                                                              |
| ------------------ | ------------------ | ------------------------------------------------------------------------------------ |
| `fork_at_position` | branch at the tip  | Parent `position` to branch **after**; positions `0..N` are carried over             |
| `target_agent_id`  | the parent's agent | The agent the fork runs against. Must be in the same project (`400 AGENT_NOT_FOUND`) |
| `name`, `tags`     | —                  | Set on the new session                                                               |
| `tool_context`     | inherited          | Overrides the parent's [tool context](#tool-context) on the fork                     |

**Fork by reference, not by copy.** The fork gets its own [conversation](./conversations.md) whose messages point at the **same [Document](./documents.md) rows** as the parent; only the ordering is duplicated. One stored copy of the content means a retention purge erases it from parent and fork together.

**Replay, never re-invoke.** Recorded tool calls and their results ride along on the copied messages, with the [vendor options](./generations.md#vendor-options) stored beside them, and are replayed as model input on the fork's next turn. Forking never calls a tool, so a fork cannot send an email or charge a card a second time; a forked turn sees the tool data **as it was**, which suits comparison, not resuming a session for real.

**The fork is inert.** `auto_generate` is `false` and no generation is triggered; drive the branch with `POST .../messages` and `POST .../generate`. It starts without an actor, because [single session per actor](#single-session-per-actor) allows one open session per (agent, actor) pair and inheriting the parent's actor would make forking impossible for those agents.

Lineage reads back on the session itself (`forked_from_session_id`, `forked_from_position`) and from the parent:

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-session-forks --session-id "$SESSION_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.sessions.listSessionForks({
  path: { session_id: SESSION_ID },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl "$NATURALI_ENGINE_URL/api/v1/sessions/$SESSION_ID/forks" -H "Authorization: Bearer $TOKEN"
```

</TabItem>
</Tabs>

That walks **one level**. Forking a fork is allowed and unbounded; each fork is listed under its own parent. Deleting a parent does not delete its forks; their `forked_from_session_id` becomes `null`.

Forking requires both `agents:GetSession` and `agents:CreateSession`.

### Auto-Generate

When `auto_generate` is `true`, `POST .../messages` saves the user message **and** triggers LLM generation in the same request; the response body is the [generated turn](#generated-turn) instead of the saved user message. `auto_generate` defaults to `false` and can be set at creation or toggled via [`PATCH /sessions/{session_id}`](/docs/api/sessions/update-session).

The explicit `POST .../generate` endpoint works regardless of this setting.

`POST .../generate` on a session with no message yet answers `400 NO_MESSAGE_TO_ANSWER`, in either `wait` mode, and records no generation.

Whichever request starts the turn — `.../messages` (auto-generated or debounced) or `.../generate` — its `builtin` calls run as that request's caller, capped by the agent's [`policy_ids`](./agents.md#execution-identity), and the generation records that caller as its [`acted_as`](./generations.md#acting-principal). A `.../tool-outputs` request resumes it under that authority held to its own ([a resume only narrows](./generations.md#acting-principal)).

### Message Delay (Debounce)

When `message_delay_seconds` is set, `POST .../messages` does **not** trigger LLM generation immediately. A timer starts and resets with each new message; the LLM is called once the delay elapses with no new messages. With `message_delay_seconds: 3`, three rapid messages ("What's the" / "weather in" / "Paris?") each reset the timer; after 3 seconds of silence the LLM is called once with all three in context.

`POST .../messages` always returns immediately with the saved user message; generation fires asynchronously after the delay. `message_delay_seconds` has no effect when `auto_generate` is `false` or when a generation is already in progress.

### Context window

A generation sends the conversation's most recent messages and drops the oldest: the session's `max_context_messages` when set, else the agent's [`max_context_messages`](./agents.md#context-window-limiting), else the whole history. The agent's instructions are not counted. The value is a positive integer; `0` or a negative is `400 VALIDATION_FAILED`. A [fork](#forking) keeps its parent's value.

The window also bounds what a turn has read for a provenance guardrail: `runtime.generations.*` start from the counts of the messages sent, so content an earlier turn read keeps holding a guarded write until its messages leave the window ([What the turn has read](./guardrails.md#what-the-turn-has-read)).

### Single Session Per Actor

When the parent agent has `single_session_per_actor: true`, creating a session with an `actor_id` returns `409 Conflict` if an open session for that actor already exists. The error body includes `meta.session_id` with the existing session's ID. See [Single Session Per Actor](./agents.md#single-session-per-actor).

### Idempotency

Channels like WhatsApp use at-least-once webhook delivery, so the same inbound message may arrive multiple times. Pass `idempotency_key` in the `POST .../messages` body to deduplicate:

```json
{
  "message": "Hello",
  "idempotency_key": "wamid.HBgLNTUxMTk4..."
}
```

- **First call** — message is saved and generation is triggered if `auto_generate` is on. Returns `201 Created`.
- **Subsequent calls with the same key** — returns the original message with `200 OK`. No new message or generation is created.

The key is scoped to the session and applies to every variant. `message`, `file_ids`, `document_id` and `tool_context` are the request a key names: reusing a key with any of them changed is `409 IDEMPOTENCY_KEY_REUSED` and saves nothing. The key's format, the `Idempotency-Key` header and how long a key lasts are in [Idempotency](../advanced/idempotency.md).

The saved message carries the key as `idempotency_key` in the session's [conversation messages](./conversations.md#conversation-message), so the transcript row for a provider message is found by its provider id.

### Inactivity TTL

`inactivity_ttl_seconds` expires a session after a period of inactivity:

- **`0` (default)** — the session never expires.
- **Positive integer** — the session expires if no user message has been added for that many seconds since `last_activity_at`.

When a session exceeds its TTL, its `status` is lazily updated to `expired` the next time it is fetched or listed. Once expired, `POST .../generate` returns `410 Gone` with error code `SESSION_EXPIRED`; open a fresh session to continue.

The TTL can be updated at any time via `PATCH .../sessions/{session_id}`; the inactivity clock continues from the last `last_activity_at`, so the change takes effect on the next fetch.

### Tool Context

Sessions support the same `tool_context` mechanism as direct agent generations; see the [Tool Context reference](../advanced/tool-context.md) for the key→header rule, validation and security notes.

The bag is **write-only**: it is accepted on create and update, and no read of a session returns it. It is what the session's tools authorize with — often a per-user token — so reading a session is not a way to obtain one. The reserved identity keys below are dropped from a stored bag, in any casing.

It does not outlive the session either: closing or expiring one — a caller-driven `PATCH .../status: "closed"`, or the [inactivity TTL](#inactivity-ttl) expiring it — clears the bag, since a closed session can never dispatch another tool call.

When a generation is triggered through a session, the server injects these keys into `tool_context`:

| Injected key        | Forwarded header                              | Value                                                  |
| ------------------- | --------------------------------------------- | ------------------------------------------------------ |
| `actor_id`          | `X-Naturali-Engine-Context-actor_id`          | Public ID of the session's actor; omitted if not set   |
| `actor_external_id` | `X-Naturali-Engine-Context-actor_external_id` | External ID of the session's actor; omitted if not set |
| `session_id`        | `X-Naturali-Engine-Context-session_id`        | Public ID of the session; always present               |

These three keys are always taken from the session and actor: a caller-provided `actor_id`, `actor_external_id` or `session_id`, in the session's stored `tool_context` or a per-request one, is ignored. Any other key still wins in the usual way (a per-request value overrides the session's stored value).

`actor_external_id` carries the actor's `external_id` to every `http` and `mcp` tool the agent calls; see [Actors](./actors.md#external_id-and-idempotent-creation) if that value holds PII.

### Background Generation

`POST .../generate` runs in the background by default and returns `202 Accepted` once the turn's generation record exists; poll [`GET /generations/{generation_id}`](/docs/api/generations/get-generation) for it. A refusal before the record (a closed or expired session, a generation already in progress) is the same error as with `?wait=true`. Pass `?wait=true` to block until the generation settles and receive the [generated turn](#generated-turn). See [Synchronous & Asynchronous Execution](../advanced/sync-and-async.md) for the platform-wide `wait` contract. The default `202` body:

```json
{
  "status": "accepted",
  "session_id": "sess_V1StGXR8Z5jdHi6B",
  "generation_id": "gen_V1StGXR8Z5jdHi6B",
  "trace_id": "trace_V1StGXR8Z5jdHi6B"
}
```

When a new generation request arrives while a previous one is in flight, the server **cancels the previous generation** and starts a fresh one, so the model always sees the complete message history. The cancelled generation fails with `GENERATION_ABORTED` ([Generations](./generations.md#lifecycle)).

A session's generations, the one in flight included, are listed by [`GET /generations?session_id=`](/docs/api/generations/list-generations).

### Streaming a turn

`"stream": true` in the body answers Server-Sent Events instead of the `202`. It implies waiting: with `?wait=false` it is `400 VALIDATION_FAILED`.

```
event: accepted
data: {"status":"accepted","session_id":"sess_...","generation_id":"gen_...","trace_id":"trace_..."}

id: 3
event: progress
data: {"seq":3,"type":"generations.tool_call_started","step_index":0,"tool_call_id":"call_...", ...}

data: {"choices":[{"delta":{"content":"The refund "}}]}

data: {"choices":[{"delta":{"content":"was approved."}}]}

id: 9
event: progress
data: {"seq":9,"type":"generations.completed", ...}

data: [DONE]
```

- The `accepted` frame is the `202` body. The frames after it are the generation's [events](./generations.md#following-a-generation): one per step and tool call starting and ending, each ended step with its content, until the generation settles.
- The answer's text arrives as the model writes it, in frames with no `event` name and no `id`: `{"choices":[{"delta":{"content":"..."}}]}`, the [agent stream](./agents.md#streaming)'s delta chunk. Every delta precedes the `generations.completed` row, and a turn that cites sources streams its text without the citation markup, so the deltas add up to the stored assistant message.
- The deltas need only the grant that started the turn (`agents:SendSessionMessage` on the session), whether an actor token, an API key or a user. A delta is transient: a reconnect on the events route resumes the rows, not the text; read the reply from the session's conversation.
- Step content is trace detail: it needs `traces:GetTrace` on the turn's trace; without it every `step` is `null`.
- A stream closes after 5 minutes with an `end` event carrying `reason: "max_lifetime"`, `generation_id` and `after_seq`; continue on [`GET /generations/{generation_id}/events`](/docs/api/generations/list-generation-events) from that `after_seq`.
- The tool call has no `stream`; it waits for the reply.

### Debugging (Session, Generation, Trace)

Each call to `POST .../generate` returns `generation_id` and `trace_id`. Store these alongside `session_id`:

- [`GET /api/v1/sessions/{session_id}/messages`](/docs/api/sessions/list-session-messages) returns the session's message timeline — see [Debug Session, Generation, and Trace History - Step 4 (Retrieve the full session message timeline)](/docs/tutorials/debug-session-generation-trace-history#step-4---retrieve-the-full-session-message-timeline).
- [`GET /api/v1/traces/{trace_id}`](/docs/api/traces/get-trace) returns the execution trace.
- [`GET /api/v1/traces/{trace_id}/tree`](/docs/api/traces/get-trace-tree) returns the full trace tree for nested agent calls.

See [Traces](./traces.md#debugging-joins-trace-generation-session) for the full correlation strategy.

### Webhook Events

Dispatched to project webhooks as sessions change state. `sessions.created`, `sessions.updated` and `sessions.deleted` carry the session as [`GET /api/v1/sessions/{session_id}`](/docs/api/sessions/get-session) answers it, `usage` included; a deletion carries it as it stood. A [tag](#tags) write is a `sessions.updated`.

| Event type                    | Trigger                                             |
| ----------------------------- | --------------------------------------------------- |
| `sessions.created`            | A new session is created                            |
| `sessions.updated`            | A session's `name`, `status`, or `tags` are changed |
| `sessions.deleted`            | A session is deleted                                |
| `sessions.generation_started` | LLM generation has started for a session            |

Every session event names the session in `resource_id`, under its agent in its name. A session turn settles as a [generation event](./agents.md#webhook-events) (`generations.completed`, `generations.failed`, `generations.requires_action`) whose record's `session_id` names the session. Permissions are namespaced under `agents:` since each session belongs to an agent.

### Who may fork a session

[Forking](#forking) reads a session's full history as well as creating a new
session, so it checks **both** `agents:GetSession` and `agents:CreateSession` —
each against the _parent_ session's SRN,
`srn:project/<project_id>/agent/<agent_id>/session/<session_id>`. The fork's own id does not exist yet,
and the parent is the resource whose history the call reaches, so
`agents:CreateSession` alone is never a way to read a history
[`GET /api/v1/sessions/{session_id}`](/docs/api/sessions/get-session) would refuse. A fork onto another agent (`target_agent_id`) also
needs `agents:CreateSession` on that agent's sessions,
`srn:project/<project_id>/agent/<agent_id>/session`.

```json
{
  "statement": [
    {
      "effect": "Allow",
      "action": ["agents:GetSession", "agents:CreateSession"],
      "resource": [
        "srn:project/proj_V1StGXR8Z5jdHi6B/agent/agent_V1StGXR8Z5jdHi6B/session/sess_V1StGXR8Z5jdHi6B"
      ]
    }
  ]
}
```

## Examples

### Basic session flow

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-session --agent-id agent_01 --name "My Session"
naturali-engine add-session-message --session-id sess_01 --message "Hello!"
naturali-engine generate-session-response --wait true --session-id sess_01
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';
const naturaliEngine = new NaturaliEngineClient({
  baseUrl: 'https://api.example.com',
  token: 'sk_...',
});

const { data: session } = await naturaliEngine.sessions.createSession({
  body: { agent_id: 'agent_01', name: 'My Session' },
});

await naturaliEngine.sessions.addSessionMessage({
  path: { session_id: session.id },
  body: { message: 'Hello!' },
});

const { data: reply } = await naturaliEngine.sessions.generateSessionResponse({
  path: { session_id: session.id },
  query: { wait: true },
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/sessions \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"agent_id": "agent_01", "name": "My Session"}'

curl -X POST https://api.example.com/api/v1/sessions/sess_01/messages \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"message": "Hello!"}'

curl -X POST https://api.example.com/api/v1/sessions/sess_01/generate?wait=true \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>

### List sessions

Filter by agent, actor, or status.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-sessions --agent-id agent_01 --status open
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: sessions } = await naturaliEngine.sessions.listSessions({
  query: { agent_id: 'agent_01', status: ['open'] },
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl "https://api.example.com/api/v1/sessions?agent_id=agent_01&status=open" \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>
