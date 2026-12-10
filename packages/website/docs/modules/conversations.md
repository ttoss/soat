---
description: "Multi-party dialogues that group ordered, role-tagged messages with optional actor authorship within a naturali engine project."
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Conversations

A Conversation is a multi-party dialogue within a project: ordered messages, each with a `role` (`user` or `assistant`) and an optional authoring [Actor](./actors.md).

## Overview

Each message references a [Document](./documents.md), has a `role`, and optionally an [Actor](./actors.md) author. Ids are prefixed `conv_`; the internal primary key is never returned.

> See the [Permissions Reference](../permissions.md) for the IAM action strings for this module.

## Related Tutorials

- [Chat with an LLM - Step 7 (View the conversation history)](/docs/tutorials/chat-with-llm#step-7--view-the-conversation-history)
- [Connect Third-Party LLMs - Step 6 (Start a conversation)](/docs/tutorials/connect-third-party-llms#step-6--start-a-conversation)
- [Debug Session, Generation, and Trace History - Step 4 (Retrieve the full session message timeline)](/docs/tutorials/debug-session-generation-trace-history#step-4---retrieve-the-full-session-message-timeline)

## Data Model

### Conversation

| Field        | Type   | Description                                                        |
| ------------ | ------ | ------------------------------------------------------------------ |
| `id`         | string | Public identifier prefixed with `conv_`                            |
| `project_id` | string | ID of the owning project                                           |
| `name`       | string | Optional human-readable title for the conversation                 |
| `status`     | string | Conversation status: `open` or `closed`; any other value is `400 VALIDATION_FAILED` |
| `actor_id`   | string | Optional ID of the Actor who **owns** this conversation (nullable) |
| `retrieval`  | string | `embed`, `none`, or `null` to inherit the project — see [Retrieval](#retrieval) |
| `tags`       | object | Free-form string tags                                              |
| `created_at` | string | ISO 8601 creation timestamp                                        |
| `updated_at` | string | ISO 8601 last-updated timestamp                                    |

`actor_id` is the conversation **owner** (typically the external contact who initiated it, e.g. a WhatsApp contact), set at creation and distinct from message authorship; other actors can still send messages. List distinct participants with [`GET /actors?conversation_id=...`](/docs/api/actors/list-actors).

A [session](./sessions.md)'s conversation is owned by the session's actor, and by no one when the session has none; `actor_id` is set on create only, so an update naming it is `400 VALIDATION_FAILED`.

### Conversation Message

| Field         | Type           | Description                                                                                                                |
| ------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `document_id` | string         | ID of the Document attached as a message                                                                                   |
| `role`        | string         | Role of the message: `user` or `assistant`; any other value, `system` included, is `400 VALIDATION_FAILED` |
| `actor_id`    | string \| null | Optional ID of the Actor who authored the message; `null` for messages not tied to an actor                                |
| `agent_id`    | string \| null | Optional ID of the Agent that generated this message; `null` for non-generated messages                                    |
| `position`    | integer        | Zero-based position of the message in the conversation                                                                     |
| `metadata`    | object | Caller-owned annotations on the message (e.g. `phone`, `channel`), stored as sent. Never read by the platform and never part of the model's input — see [Tags and metadata](iam.md#tags-and-metadata) |
| `content`     | string         | Full text content of the message (read from the underlying document)                                                       |
| `file_ids`    | string[]       | Files a `user` turn sends the model natively, in order; `[]` when none (see [Files in a turn](#files-in-a-turn)) |
| `citations`   | array \| null  | The verified citations of the turn that produced an `assistant` message; `null` on any other message (see [Citations](#citations)) |
| `idempotency_key` | string \| null | The idempotency key the message was posted with ([session messages](./sessions.md) take one); `null` when none was sent. A channel that posts each inbound message under its provider's message id finds that message's row by this key |

The pair `(conversation_id, position)` is uniquely indexed. See [Message ordering](#message-ordering) for insertion semantics.

## Key Concepts

### Actors, Agents, and Chats

[Actors](./actors.md) track authorship; generation is triggered by passing `agent_id` to [`POST /conversations/:id/generate`](/docs/api/conversations/generate-conversation-message) and needs no actor. Linking and deletion rules: [Agent and Chat Linking](./actors.md#agent-and-chat-linking). Deleting an Actor is **blocked** while any conversation message references it.

### Messages

Messages are ordered Document references with a `role` and optional `actor_id`. A document may appear once per conversation; adding it twice returns `409 Conflict`.

`role: "system"` is refused with `400 VALIDATION_FAILED`: stored history feeds [agent generations](./agents.md#instructions), so a system entry would let conversation data rewrite the agent's prompt. System content belongs in the agent's `instructions` or the [actor persona](./actors.md).

Listed messages carry the document's full `content`, `role`, `actor_id`, `idempotency_key`, and `agent_id` (set on `assistant` messages produced by [`POST /conversations/:id/generate`](/docs/api/conversations/generate-conversation-message), `null` otherwise). They come in `position` order, ascending by default; `?order=desc` reads the transcript from its end. Example: [Chat with an LLM - Step 7 (View the conversation history)](/docs/tutorials/chat-with-llm#step-7--view-the-conversation-history).

Removing a message also deletes its Document and File, and deleting a conversation deletes every turn it holds. A document a [forked session](./sessions.md#forking) still references stays until the last message referencing it goes.

Each message emits a [webhook event](./webhooks.md) named by its `document_id`: `conversation_messages.created` when added, `conversation_messages.generated` when an agent's reply is saved, and `conversation_messages.deleted` when removed. `data` is the message as [listed](/docs/api/conversations/list-conversation-messages), with `conversation_id` beside it; a generated reply adds `generation_id` and `trace_id`, and a deletion carries the message as it stood.

### Citations

An `assistant` message produced by a turn whose agent cites ([`citation_config`](./agents.md#citations)) stores that turn's `output.citations`, `quoted_text` included, as `citations`; each `answer_span` points into the message's `content`. `[]` means the turn cited and nothing verified; `null` means no citing turn produced the message. A [forked session](./sessions.md#forking) keeps them.

### Files in a turn

A `user` message added with `file_ids` sends each [file](./files.md) to the model in its own media type whenever the turn is replayed into a generation, after the message's text, as an agent's [`file` part](./agents.md#file-parts) does.

- Each file must be in the conversation's project (another project's answers `404 RESOURCE_NOT_FOUND`), and the writer needs `files:DownloadFile` on it.
- `file_ids` on an `assistant` message is `400 VALIDATION_FAILED`.
- A [single-use file](./files.md#single-use-files) is `400 VALIDATION_FAILED`: every later turn would send it again.
- The message stores the ids, not the bytes. A generation reads each file as its caller, and a model whose provider [declares](./ai-providers.md#input-modalities) it cannot read one refuses the turn with `400 INPUT_MODALITY_UNSUPPORTED`.

### Retrieval

Each message is stored as a [Document](./documents.md) under
`/.system/conversations/{conversation_id}/{document_id}.txt` — see
[the reserved root](./files.md#the-reserved-system-root). `retrieval` decides
whether those turns are embedded for vector search:

| Value | Effect |
| --- | --- |
| `none` | Turns are stored and chunked, so they stay readable by id, in the message list, and through the full-text channel of [knowledge search](./knowledge.md). No embedding is made or billed. |
| `embed` | Turns are embedded as well, so the vector channel ranks them. |
| `null` | Inherits the project's `default_conversation_retrieval` (itself `none` by default). |

A turn is embedded because someone asked for the conversation to be
retrievable, never merely because it was said. Setting `retrieval` to `embed`
on [`PATCH /conversations/{conversation_id}`](/docs/api/conversations/update-conversation)
embeds the turns already in the conversation, so the whole conversation becomes
retrievable rather than only what is said next; setting it back to `none` stops
new turns being embedded and leaves the vectors already paid for in place.

Either way a message document is the runtime's: it is read-only through the
document API, and an unfiltered document list or a bare knowledge query leaves
it out unless the request names `/.system/conversations/`.

### What a turn is stamped with

Every message [document](./documents.md) carries the provenance of the turn in
its tags, written by the platform:

| Key | Value |
| --- | --- |
| `system.conversation` | This conversation's id |
| `system.actor` | The conversation's **owner** (`actor_id`), absent when it has none |
| `system.agent` | The [agent](./agents.md) that generated the message, absent on a user turn |
| `system.role` | `user` or `assistant` |

`system.actor` is the owner rather than the message's author, because the owner
is stable for the whole conversation and is what an isolation rule names;
per-message authorship stays on the message's own `actor_id`.

These keys are read-only. A write naming any key starting with `system.` — on a
create, a tag sub-endpoint or a [formation](./formations.md) template — is
refused with `400 RESERVED_TAG_KEY`: a caller who could set `system.actor`
could make their own rows answer to another actor's filter.

They are ordinary tags otherwise, so one filter selects an actor's turns:

```json
{ "query": "refund policy", "tags": { "system.actor": "actor_V1StGXR8Z5jdHi6B" } }
```

Naming a `system.*` key is also what reaches
[the reserved root](./files.md#the-reserved-system-root), so the filter needs no
`document_paths` beside it. A [memory](./memories.md) a
[memory rule](./memories.md#memory-rules) extracted from a conversation carries
the same `system.conversation` and `system.actor`, so that one filter returns
the actor's raw turns and the facts distilled from them together. To fence one
actor's turns from another, put the same key in an IAM condition — see
[IAM — Tags](iam.md#tags).

### Tags

Key-value string pairs managed via the tag sub-endpoints and matched by `iam:ResourceTag/<key>`. [`GET /api/v1/conversations`](/docs/api/conversations/list-conversations) filters by pair with `?tags=key:value` (repeatable, all must match). See [IAM — Tags](iam.md#tags).

Tool-call chains (invocations and results alongside the final text) are preserved internally so later turns see the full exchange; this state is separate from `metadata` and never returned.

#### Message ordering

No two messages share a slot:

- **Append** (default): omitted `position` writes at `MAX(position) + 1`.
- **Insert between**: a colliding `position` shifts that message and all after it up by one in a single transaction.
- **Concurrent writes** to one conversation are serialized: each resolves its `position` in turn, so every one is stored. A write that still finds its `position` taken answers `409 CONVERSATION_POSITION_CONFLICT` and stores nothing; retry it.

### Generating the Next Message

Any [Agent](./agents.md) can generate the next message from the history. Provider-backed example: [Connect Third-Party LLMs - Step 6 (Start a conversation)](/docs/tutorials/connect-third-party-llms#step-6--start-a-conversation).

```
POST /api/v1/conversations/:id/generate?wait=true
{ "agent_id": "agent_...", "stream": false }
```

By default the call runs in the background and returns `202 Accepted` once the turn's generation record exists (`{ "status": "accepted", "conversation_id": "conv_...", "generation_id": "gen_...", "trace_id": "trace_..." }`); poll [`GET /generations/{generation_id}`](/docs/api/generations/get-generation) for the generation and [`GET /conversations/:id/messages`](/docs/api/conversations/list-conversation-messages) for the reply. The agent is resolved **synchronously**, so an unknown `agent_id` is a `404`, and one the caller may not run (`agents:CreateAgentGeneration` on it) is a `403`. It is one of the conversation's project's own agents or one another project [shares](./shares.md#using-a-shared-agent) with it; a shared agent's turn is recorded and metered in the conversation's project.

A conversation with no message to answer is refused with `400 NO_MESSAGE_TO_ANSWER` before any generation is recorded, in either mode.

A generated reply keeps the turn's tool calls, tool results and reasoning, and the next turn replays its text, tool calls and tool results as model input, but not its reasoning. The [vendor options](./generations.md#vendor-options) that replay needs are stored beside the message and never served.

`?wait=true` blocks and returns the result inline; it is required to observe `requires_action` (client tools). See [Synchronous & Asynchronous Execution](../advanced/sync-and-async.md) for the platform-wide `wait` contract.

Flow (with `?wait=true`):

1. Load messages ordered by `position`.
2. Compose the system prompt from the agent's `instructions`, plus a line naming the agent and telling it to reply as itself, without a speaker label.
3. Map `role: 'assistant'` messages to assistant turns; all others to user turns, prefixed `[<speaker name>]: `. A message's `metadata` is not part of the turn — the model sees `message` and nothing else the caller attached.
4. Dispatch to the Agents module, including agent tools and the `requires_action` client-tool flow.
5. On `completed`, a new Document is attached as the next message with `role: 'assistant'`. The response includes:
   - **`content`** — the generated text (always a `string`).
   - `message` — the persisted `ConversationMessageRecord` (`document_id`, `role`, `actor_id`, `agent_id`, `position`, `content`, `idempotency_key`); `agent_id` is the generating agent.
   - `generation_id` and `trace_id`.
   - `model` — the model used.

   <Tabs groupId="client">
   <TabItem value="cli" label="CLI" default>

   ```bash
   naturali-engine generate-conversation-message \
     --conversation-id conv_01 \
     --agent-id agent_01 \
     --wait true
   ```

   </TabItem>
   <TabItem value="sdk" label="SDK">

   ```ts
   const { data, error } = await naturaliEngine.conversations.generateConversationMessage({
     path: { conversation_id: 'conv_01' },
     query: { wait: true },
     body: { agent_id: 'agent_01' },
   });
   if (error) throw new Error(JSON.stringify(error));
   // data.content is always the AI-generated text when data.status === 'completed'
   const responseText = data?.content;
   ```

   </TabItem>
   <TabItem value="curl" label="curl">

   ```bash
   curl -X POST "https://api.example.com/api/v1/conversations/conv_01/generate?wait=true" \
     -H "Authorization: Bearer <token>" \
     -H "Content-Type: application/json" \
     -d '{ "agent_id": "agent_01" }'
   ```

   </TabItem>
   </Tabs>

6. On `requires_action` (client tools), no message is persisted yet. Submit outputs via [`POST /agents/:id/generate/:generation_id/tool-outputs`](/docs/api/agents/submit-agent-tool-outputs). When the turn completes, its reply is stored right after the last message the turn read and emits `conversation_messages.generated`, as in step 5; that route answers the generation, not the stored message.

The turn's `builtin` calls run as the caller of `generate`, capped by the agent's [`policy_ids`](./agents.md#execution-identity), and the generation records that caller as its [`acted_as`](./generations.md#acting-principal).

#### Concurrency

Nothing serializes generate calls on one conversation. Each turn reads the history as it stands when it starts, so concurrent turns answer the same history, and stores its reply right after the last message it read, so a message added while it runs stays after the reply. Message writes to one conversation are serialized, so a reply and the messages added while it ran are all stored (see [Message ordering](#message-ordering)).

#### Streaming

`"stream": true` answers Server-Sent Events, the [session stream](./sessions.md#streaming-a-turn)'s shape with `conversation_id` in the `accepted` frame: the turn's progress rows and the answer's text deltas. It implies waiting: with `?wait=false` it is `400 VALIDATION_FAILED`.

### Tool Context

[`POST /api/v1/conversations/:id/generate`](/docs/api/conversations/generate-conversation-message) accepts `tool_context`, forwarded verbatim to the agent generation; see [Tool Context](../advanced/tool-context.md).

### Filtering by Actor

[`GET /conversations?actor_id=...`](/docs/api/conversations/list-conversations) lists the conversations the actor **owns** (their `actor_id`). Message authorship does not match: list a conversation's participants with [`GET /actors?conversation_id=...`](/docs/api/actors/list-actors).

A request that [serves an actor](./actors.md#work-an-actors-turn-starts) reaches that actor's conversations only: another actor's conversation, or one with no actor, is `404` on every `/conversations/{conversation_id}` route, a listing returns the actor's own, and a create or a listing whose `actor_id` names another actor (a create naming none included) is `400 ACTOR_MISMATCH`. A create's `actor_id` must be an actor of the conversation's project (`400 ACTOR_NOT_FOUND`).

### Status

`open` or `closed`, default `open`; change via [`PATCH /conversations/:id`](/docs/api/conversations/update-conversation).

## Examples

### Create a conversation and add a message

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-conversation --project-id proj_ABC --name "Support Thread"
naturali-engine add-conversation-message \
  --conversation-id conv_01 \
  --message "Hello, I need help." \
  --role user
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

const { data: conv } = await naturaliEngine.conversations.createConversation({
  body: { project_id: 'proj_ABC', name: 'Support Thread' },
});

const { data: msg } = await naturaliEngine.conversations.addConversationMessage({
  path: { conversation_id: conv.id },
  body: { message: 'Hello, I need help.', role: 'user' },
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/conversations \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"project_id": "proj_ABC", "name": "Support Thread"}'

curl -X POST https://api.example.com/api/v1/conversations/conv_01/messages \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"message": "Hello, I need help.", "role": "user"}'
```

</TabItem>
</Tabs>

### Generate the next message

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine generate-conversation-message --wait true \
  --conversation-id conv_01 \
  --agent-id agent_01
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
// SDK
const { data: reply } = await naturaliEngine.conversations.generateConversationMessage({
  path: { conversation_id: 'conv_01' },
  query: { wait: true },
  body: { agent_id: 'agent_01' },
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/conversations/conv_01/generate?wait=true \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"agent_id": "agent_01"}'
```

</TabItem>
</Tabs>
