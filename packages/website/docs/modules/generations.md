---
description: 'Generation records track individual LLM runs started by agents, including lifecycle status and failure details.'
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Generations

Generation records track individual LLM generation runs started by agents, including their lifecycle status and any failure details.

## Overview

Every agent generation ([`POST /agents/:id/generate`](/docs/api/agents/create-agent-generation), session generation, sub-agent calls) creates a generation record before the model is called. The record tracks the run through its lifecycle and, when the run fails, stores a structured error payload so failed generations are distinguishable from pending ones.

List with [`GET /generations`](/docs/api/generations/list-generations) (filter by `agent_id`, `trace_id`, or `status`); read one with [`GET /generations/:generation_id`](/docs/api/generations/get-generation).

> See the [Permissions Reference](../permissions.md) for the IAM action strings for this module.

How authority is formed, stored and narrowed: [The Permission Model](../advanced/permission-model.md).

## Related Tutorials

- [Debug Session, Generation, and Trace History - Step 3 (Run two generations)](/docs/tutorials/debug-session-generation-trace-history#step-3---run-two-generations-and-capture-generation_id--trace_id)
- [Data Retention and Zero-Retention - Step 5 (Purge a single generation)](/docs/tutorials/data-retention-and-zero-retention#step-5--purge-a-single-generation)
- [Agent Versioning and Canary Rollout - Step 6 (Read which version served a generation)](/docs/tutorials/agent-versioning-and-canary-rollout#step-6--run-traffic-and-read-which-version-served-it)

## Data Model

| Field                                | Type           | Description                                                                                                                                                                     |
| ------------------------------------ | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                 | string         | Public identifier for the generation                                                                                                                                            |
| `project_id`                         | string         | Project the generation belongs to                                                                                                                                               |
| `agent_id`                           | string         | Agent that ran the generation                                                                                                                                                   |
| `trace_id`                           | string         | Trace this generation belongs to                                                                                                                                                |
| `initiator_generation_id`            | string \| null | Generation that started this one (see [Initiated generations](#initiated-generations)); `null` for top-level generations                                                        |
| `chain_id`                           | string \| null | [Continuation chain](./chains.md) this generation belongs to — set on every member including the root; `null` when it is not part of one                                        |
| `session_id`                         | string \| null | [Session](./sessions.md) this generation was dispatched through; `null` when it was started outside one                                                                         |
| `origin_session_id`                  | string \| null | [Session](./sessions.md) whose turn began this generation's chain: the session itself for a session turn, and that session for every generation its tools start, however deep (see [Generations a session started](#generations-a-session-started)); `null` when no session began it |
| `actor_id`                           | string \| null | End-user [actor](./actors.md) the generation is attributed to: the session's, or the one its starting work or On-Behalf-Of assertion serves; `null` when there is none          |
| `started_by_principal_type`          | string \| null | [Principal](./audit-log.md#principals) that started the generation — `user` or `api_key` (see [Starting principal](#starting-principal))                                        |
| `started_by_principal_id`            | string \| null | Public id of that principal — the key's own `key_…` when a key was used, else `user_…`                                                                                          |
| `acted_as`                           | object \| null | `{ principal_type, principal_id, acts_for }` the latest segment's tool calls ran as (see [Acting principal](#acting-principal)); `null` when it ran with none                             |
| `acts_for`                           | object \| null | `{ type, id }` the starter acted for, from its IAM token or `On-Behalf-Of` assertion (see [Starting principal](#starting-principal)); `null` when none                          |
| `status`                             | string         | Lifecycle status: `running`, `requires_action`, `completed`, or `failed`                                                                                                        |
| `started_at`                         | string         | When the generation started; the instant its agent's [instruction tokens](./agents.md#instruction-tokens) rendered                                                              |
| `timezone`                           | string \| null | Timezone the instruction tokens rendered in; `null` for a generation refused before its context was built                                                                       |
| `completed_at`                       | string \| null | When the generation reached a terminal state                                                                                                                                    |
| `last_activity_at`                   | string \| null | Last activity timestamp                                                                                                                                                         |
| `stop_reason`                        | string \| null | Why the generation stopped — see [Stop Reason](./agents.md#stop-reason)                                                                                                         |
| `error`                              | object \| null | Structured error payload recorded when the generation failed (see [Error Recording](#error-recording))                                                                          |
| `metadata`                           | object         | Caller-owned annotations (see [Metadata](#metadata) and [Tags and metadata](iam.md#tags-and-metadata))                                                                          |
| `action_id`                          | string \| null | Logical action label supplied on the generate request                                                                                                                           |
| `trigger_id`                         | string \| null | Trigger that initiated the generation                                                                                                                                           |
| `orchestration_run_id`               | string \| null | Orchestration run that dispatched the generation                                                                                                                                |
| `node_id`                            | string \| null | Node within that run                                                                                                                                                            |
| `node_attempt`                       | number \| null | The node's 1-based retry attempt, so a retried node's generations are told apart (see [Finding an orchestration run's generations](#finding-an-orchestration-runs-generations)) |
| `agent_version`                      | number \| null | Agent config version that served the generation                                                                                                                                 |
| `source`                             | string \| null | `eval` when an [eval run](./evaluations.md) produced this generation, `decider` when a [decider](./deciders.md) question did; `null` for ordinary traffic                       |
| `idempotency_key`                    | string \| null | Key the generation was started under, unique within the project (see [Running a generation at most once](./agents.md#running-a-generation-at-most-once))                        |
| `routing`                            | object \| null | What the [model route](./model-routes.md) did for this generation                                                                                                               |
| `retrieval`                          | array \| null  | What `knowledge_config` retrieval injected — document, version and chunk, or memory — for this turn (see [What retrieval served](#what-retrieval-served))                       |
| `citations`                          | array \| null  | What the answer cited, verified, as pointers; `null` when the turn did not cite (see [What the answer cited](#what-the-answer-cited))                                           |
| `extraction`                         | object \| null | What each [memory rule](./memories.md#memory-rules) wrote for this turn, keyed by rule id (see [`extraction`](#extraction--memory-rule-summary))                                |
| `content_redacted_at`                | string \| null | When the generation's content was purged; `null` while content is intact                                                                                                        |
| `content_redacted_by_principal_type` | string \| null | [Principal](./audit-log.md#principals) that purged the content: `user`, `api_key`, or `system`                                                                                  |
| `content_redacted_by_principal_id`   | string \| null | Public ID of that principal — the key's own id for API-key auth                                                                                                                 |
| `content_redacted_by_acts_for` | object \| null | `{ type, id }` that principal [acts for](./audit-log.md#acting-for-a-principal); `null` when none |
| `created_at`                         | string         | ISO 8601 creation timestamp                                                                                                                                                     |
| `updated_at`                         | string         | ISO 8601 last-update timestamp                                                                                                                                                  |

## Key Concepts

### Starting principal

`started_by_principal_type` / `started_by_principal_id` record who started the generation.
An API-key request records the **key itself** (`key_…`), so the generation names which key
acted rather than only the owning user; a JWT-authenticated request records the user
(`user_…`).

`acts_for` records the opaque principal the starter acted for: the `principal` an
[IAM token](./iam.md#iam-tokens) was minted with, or the one an
[`On-Behalf-Of`](./tools.md#writing-on-behalf-of-a-tool-call) assertion carried. A
generation started on an IAM token names the minting key in `started_by_principal_*` and
the principal it serves (a channel contact, an MCP server, a narrower key of the caller's
own) in `acts_for`, as the [audit log](./audit-log.md) entry for the request does. A
resume keeps the starter's.

A generation also stores the authority it was started under (the starter's grant and
every cap on it: a key's `policy_ids`, an OAuth consent, an IAM token's bound, a
trigger's `policy_ids`, or a [`run_as: agent`](./agents.md#execution-identity) agent's
`policy_ids` alone when one of its actions started it), never a token. Work that resumes after the request is gone (an
[approval continuation](./deciders.md#continuation-identity), possibly days later) runs
under it. A generation started by a [trigger](./triggers.md) names the trigger
(`trigger`); one started by an [OAuth](./oauth.md) token names its user, held to the
consented scope. Both fields are `null` only for a generation started with no authority
(an ingestion converter or a memory rule handler), whose tool calls are refused with
`409 WORK_AUTHORITY_MISSING`.

### Acting principal

`acted_as` records whose authority the generation's tool calls ran as: its starter, or
the agent for a segment of a [`run_as: agent`](./agents.md#execution-identity) agent's
turn.

**A resume only narrows.** A caller who [submits tool outputs](#lifecycle), directly or
through a [session](./sessions.md), needs `generations:ResumeGeneration` on the
generation as well as the agent or session action. The resumed segment runs under the
stored authority held to the submitter's: it can do only what both allow, and the
generation stores that narrower authority for the rest of the turn. A submitter wider
than the starter adds nothing; `acted_as` keeps naming the starter. Under
`run_as: agent` the segment runs under the agent's grant either way.

An [approved tool call](./deciders.md#continuation-identity) runs under the authority
the generation that proposed it stores; the approver's is never used.

### Lifecycle

A generation starts as `running`. It transitions to:

- `requires_action` when a client tool call pauses the run and the caller must submit tool outputs.
- `completed` when the model finishes (the `stop_reason` carries the finish reason).
- `failed` when the run errors, for example when the upstream AI provider returns an error or is unreachable. `stop_reason` is set to `error` and the `error` field carries the failure details.

A generation settles once. The process running it holds a lease that it renews while it works; a write of `completed`, `failed` or `requires_action` lands only while that lease is still its own, and a writer that lost it changes nothing.

- **Deadline.** A running segment (from the start, or from a resume with tool outputs) that runs past `GENERATION_DEADLINE_MS` is cancelled: the model call and every tool call it waits on stop, whatever the tool's type. An `http` or `mcp` request is aborted, a pipeline starts no further step, and a `builtin` action or `write_memory` write not yet started never starts. A `builtin` action already started stops with it wherever it waits on long work: a model call, an embedding, a knowledge search, or a generation it waits on (`create-agent-generation`, a waited conversation turn, a resume with tool outputs). Work the action hands off to outlive it — a generation or turn started without waiting, an event's subscribers, a queued run — goes on, and a started `write_memory` write runs to its end. It fails with `GENERATION_DEADLINE_EXCEEDED`.
- **Abandoned by its caller.** A segment stops when what waits on it stops waiting: a `builtin` action's segment that was cancelled, or a session turn superseded by a newer request. The model call and every tool call it waits on stop as at a deadline, and the generation fails with `GENERATION_ABORTED`, never with a provider error.
- **Model call timeout.** One model call longer than `GENERATION_MODEL_CALL_TIMEOUT_MS` is aborted and fails the generation.
- **A process that stopped.** When the process running a generation stops renewing its lease, a sweep fails it with `GENERATION_INTERRUPTED` once the lease lapses. Like any other settle, this frees the session and tells a parent waiting on a [nested generation](./agents.md#a-nested-generation-that-outlives-the-call).
- **Refused turns.** A turn refused by the call depth or chain limit is recorded as a generation that completes at once, with `stop_reason` `depth_guard` or `chain_limit`.

The durations are set per deployment ([configuration](../self-hosting/configuration.md#agent-generation)).

### Error Recording

When a generation fails, the failure is persisted on both the generation record and its trace: `status` becomes `failed`, `stop_reason` is `error`, and `error` carries a [recorded failure](/docs/api#recorded-failures) `{ code, message, meta? }`.

`code` is the mapped error's — most notably `AI_PROVIDER_ERROR`: the upstream AI provider returned an error (e.g. exhausted credits, rate limit) or is unreachable — and `GENERATION_FAILED`, keeping the thrown message, for a failure with no code of its own. A segment cancelled for a reason of its own records that reason whatever the cancelled call threw: `GENERATION_DEADLINE_EXCEEDED`, `GENERATION_INTERRUPTED` or `GENERATION_ABORTED`. A transcript's failed tool call reads the same way: its code when the tool raised one, else `TOOL_CALL_FAILED` with the fields the thrown error carried in `meta`.

### Provider Error Surfacing (`AI_PROVIDER_ERROR`)

Generation endpoints return HTTP `502` with the `AI_PROVIDER_ERROR` code when the upstream AI provider fails:

```json
{
  "error": {
    "code": "AI_PROVIDER_ERROR",
    "message": "Provider returned 402: insufficient credits",
    "meta": {
      "provider_status_code": 402,
      "generation_id": "gen_abc123",
      "trace_id": "trace_xyz789"
    }
  }
}
```

`meta.provider_status_code` is the status the provider answered with, and `meta.provider_response_body` its raw response body, each present when the provider sent one; a network fault carries neither. `meta` also carries the `generation_id` and `trace_id` of the failed run for inspection via [`GET /generations/:generation_id`](/docs/api/generations/get-generation) and [`GET /traces/:trace_id`](/docs/api/traces/get-trace).

On a provider another project [shares](./shares.md) with the caller's, the same failure is `502 SHARED_AI_PROVIDER_ERROR` with the message `The shared AI provider failed to answer.` and neither `provider_status_code` nor `provider_response_body`: the vendor's answer, the credential and the account behind it are the sharing project's.

### A replay the provider refuses (`REPLAY_REFUSED`)

A turn that replays a conversation (a session or conversation turn) and that the provider refuses answers `502` `REPLAY_REFUSED` instead of `AI_PROVIDER_ERROR`, on the project's own provider, through a forwarded alias and through a shared provider alike. A refusal is a non-retryable `4xx`; a rate limit, timeout or `5xx` stays `AI_PROVIDER_ERROR` (`SHARED_AI_PROVIDER_ERROR` on a shared provider).

```json
{
  "error": {
    "code": "REPLAY_REFUSED",
    "message": "The AI provider refused the replayed history (conversation positions 0 to 2).",
    "meta": {
      "cause": "history_refused",
      "replayed_window": { "first_position": 0, "last_position": 2 },
      "generation_id": "gen_abc123",
      "trace_id": "trace_xyz789"
    }
  }
}
```

| `meta.cause`       | Provider status                                                        | What to do                                                                                                             |
| ------------------ | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `history_refused`  | `400` not naming the context window                                    | [Fork the session](/docs/api/sessions/fork-session) before the message the provider objects to, or start a new session |
| `context_too_long` | `413`, or a `4xx` saying the prompt exceeds the model's context window | Lower the session's `max_context_messages`, fork, or start a new session                                               |
| `request_refused`  | any other `4xx`                                                        | Read the failed generation                                                                                             |

`meta.replayed_window` names the first and last conversation `position` the turn sent. The cause comes from the provider's status and error text: neither reaches the response or the record, so a grantee of a shared provider learns the cause and nothing of the publisher's vendor. A continuation of a paused turn ([`POST /sessions/:session_id/tool-outputs`](/docs/api/sessions/submit-session-tool-outputs)) is refused the same way and names the window the paused turn replayed, also after a restart.

### Metadata

`metadata` is a **caller-owned** bag, returned verbatim, for per-run audit attribution (e.g. the ticket or case an AI action belongs to). What knowledge the turn read is not the caller's to record: the server writes it to [`retrieval`](#what-retrieval-served).

- **At create time** — pass a `metadata` object on [`POST /agents/:id/generate`](/docs/api/agents/create-agent-generation).
- **After creation** — [`PATCH /generations/:generation_id`](/docs/api/generations/update-generation) with a `metadata` object. Keys are **shallow-merged** over the existing metadata, so repeated patches accumulate.

PATCH requires `generations:UpdateGeneration`; the create path requires `agents:CreateAgentGeneration`.

**No key is reserved.** Every piece of server-owned state (`action_id`, `trigger_id`, `orchestration_run_id`, `node_id`, `agent_version`, `routing`, `extraction`, `retrieval`) is a field of its own, so nothing written into `metadata` can reach it; a caller key spelled `action_id` is just an annotation.

Internal recovery state (used to resume a `requires_action` generation after a server restart) is stored in its own column and is never exposed through the API.

#### `extraction` — memory-rule summary

Every [memory rule](./memories.md#memory-rules) bound to `generations.completed` that fired for this turn records what it wrote, keyed by the rule's id:

```json
{
  "mrule_V1StGXR8Z5jdHi6B": {
    "candidates": 3,
    "created": 2,
    "superseded": 1,
    "skipped": 0
  }
}
```

A store can have several rules, so one flat pair of counts could not say which produced them. Absent when no rule fired. Rules bound to `conversation_messages.generated` are visible only in [`GET /api/v1/generations/{generation_id}/memory-assertions`](/docs/api/generations/list-generation-memory-assertions), which lists the rows behind every count either way.

### Recorded input

A generation also stores the messages it was asked to answer, resolved (file and document
references inlined) but without the agent's own instructions or knowledge injections,
which are config recoverable from `agent_version`.

A [conversation](./conversations.md) turn stores no copy of the conversation: it records
the messages it read, and its input is rebuilt from them — the agent's participant framing,
named from `agent_version`, then those messages as the conversation holds them. Once one of
them is deleted, or a message is inserted among them, the turn's input can no longer be
rebuilt: [the transcript](#transcript) answers `input: null` and curation answers
`409 GENERATION_INPUT_NOT_REPRODUCIBLE`.

The record is served by [the transcript](#transcript), not the generation response, and
exists so a real turn can be promoted into an evaluation fixture with
[`create-dataset-item-from-generation`](./evaluations.md#curating-items-from-production).
It is **content**, not skeleton: never written under zero-retention, cleared by a purge,
swept by retention. A generation whose input is gone can no longer be curated and answers
`409 GENERATION_CONTENT_UNAVAILABLE`.

### What retrieval served

An agent with a [`knowledge_config`](./agents.md#knowledge-config) retrieves before the model is called, and `retrieval` records what that injected, in injection order:

```json
"retrieval": [
  {
    "source_type": "document",
    "document_id": "doc_V1StGXR8Z5jdHi6B",
    "document_version": 3,
    "chunk_id": "dchunk_V1StGXR8Z5jdHi6B",
    "page": null,
    "similarity_score": 0.82
  },
  {
    "source_type": "memory",
    "memory_store_id": "mstore_V1StGXR8Z5jdHi6B",
    "memory_id": "mem_V1StGXR8Z5jdHi6B",
    "similarity_score": 0.74
  }
]
```

Together with `agent_version`, it answers "which playbook version produced this action". `document_version` is the durable pointer: a document edited between two turns leaves each citing the version it read, and [the document's versions](./documents.md#versioning) keep that text. `chunk_id` stops resolving once the document is re-chunked. The array order is the rank. `similarity_score` is raw cosine, [the number that keeps its meaning once stored](./knowledge.md#relevance-scoring); `null` when the turn had no query or the search answered from the lexical channel alone.

`null` means no retrieval ran — no `knowledge_config`, or neither a query nor a filter to search with. `[]` means it ran and matched nothing.

It is written by the server when the turn starts and cannot be set by a caller. Being pointers and no text, it is not content: it survives a [purge](#content-purge) and is written even on a zero-retention agent.

### What the answer cited

A turn with [`citation_config`](./agents.md#citations) on records what its answer cited, verified: each entry of `output.citations` without its `quoted_text`.

```json
"citations": [
  {
    "origin": "retrieval",
    "document_id": "doc_V1StGXR8Z5jdHi6B",
    "document_version": 3,
    "chunk_id": "dchunk_V1StGXR8Z5jdHi6B",
    "file_id": null,
    "page": 12,
    "page_end": 12,
    "source_span": { "start": 2, "end": 26 },
    "answer_span": { "start": 10, "end": 31 },
    "verification": "runtime"
  }
]
```

`null` means the turn did not ask for citations; `[]` means it is still running, or its answer cited nothing that verified. `source_span` locates the quote in the chunk while `chunk_id` resolves. Being pointers, it survives a [purge](#content-purge).

### Vendor options

A model's answer carries vendor-specific state its next call needs back: a reasoning signature, an item id, encrypted reasoning. The runtime stores it beside the turn's messages and rejoins it only when it builds a model call, so `output.response_messages`, the [transcript](#transcript), the stored trace steps, stream frames, webhooks and a `builtin` read of any of them carry no `providerOptions`, for every provider.

A vendor binds reasoning to the prompt it was issued under, so a later turn of a session replays a finished turn without its reasoning: its text, tool calls and tool results reach the model, its reasoning and the vendor state paired with it do not. Editing an agent's instructions therefore never stops its open sessions from answering. Within one turn, each step still sends the previous step's reasoning back.

### Transcript

[`GET /generations/{generation_id}/transcript`](/docs/api/generations/get-generation-transcript) reads one turn back step by step: what it
was asked, each model step with its tool calls and results, and how it ended.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine get-generation-transcript --generation-id gen_abc
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.generations.getGenerationTranscript({
  path: { generation_id: 'gen_abc' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl https://api.example.com/api/v1/generations/gen_abc/transcript \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>

The transcript is **assembled at read time** from the generation record, its step
files in the trace and its [progress rows](#progress-rows); there is no transcript table, so
it always reflects the current records. A step file is written when its step ends, so a
running turn's `steps` are the steps ended so far.

Requires `traces:GetTrace` in addition to `generations:GetGeneration`, since the response
merges content from both resources.

`input` is what the model was asked: the system prompt exactly as the model received it, as
`system` messages, then the caller's messages. The prompt is the `instructions` of the
generation's `agent_version`, with their tokens rendered at its `started_at` and timezone,
plus the caller's own system messages (a conversation participant's framing) and what the
turn adds to them (how to cite, which tools are unavailable). What the turn adds is stored
with the trace's steps, so zero retention never writes it and
[`DELETE /traces/{trace_id}/content`](/docs/api/traces/purge-trace-content) erases it.
Knowledge a turn injects is not part of `input`; the generation's `retrieval` records what
it read.
A conversation turn's messages are rebuilt from the conversation
([recorded input](#recorded-input)); `input` is `null` once they can no longer be.

Each entry in `steps` carries `index`, `text`, `finish_reason`, `tool_calls`,
`tool_results` and `usage`. `args` on a call and `result` on a result are tool-owned
payloads, passed through exactly as recorded.

The stored steps are **projected**, never forwarded; their on-disk shape belongs to the
`ai` package.

`in_flight_tool_calls` lists, for a `running` turn, the tool calls started and not ended:
`tool_call_id`, `step_index` and `started_at`. It is empty in every other status. Being ids
and times, it is present under zero retention too; the call's name and arguments arrive
with its step.

Two states return `200` with a skeleton rather than an error, so a caller never has to
distinguish "no content" from "no such generation":

| State                         | `status`                     | `input` / `output` | `steps`                | `content_redacted_at`           |
| ----------------------------- | ---------------------------- | ------------------ | ---------------------- | ------------------------------- |
| Still running or paused       | `running`, `requires_action` | `null`             | the steps ended so far | `null`                          |
| Never stored (zero-retention) | terminal                     | `null`             | `[]`                   | set, principal `zero_retention` |
| Erased by a purge or sweep    | terminal                     | `null`             | `[]`                   | set, purging principal          |

`step_count` survives all three, being a counter rather than content. It counts **this
turn's** steps: when a `trace_id` groups several generations, the trace's own `step_count`
covers every one of them, while each transcript reports only its own slice — see
[Traces → Grouping Generations Under One Trace](./traces.md#grouping-generations-under-one-trace).

A purged generation returns the skeleton even though its step files in the trace may still
exist (see the warning under [Content Purge](#content-purge)); the redaction marker
governs the whole transcript.

### Progress rows

While a turn runs, the server records what happens as ordered rows, one instrumentation
point for every way a tool is bound (stored, inline, `builtin`, `mcp`, knowledge and
`write_memory`):

| Type                                                                         | Written                                                               | Fields                                                |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------- |
| `generations.started`                                                        | with the generation record                                            | —                                                     |
| `generations.step_started`, `generations.step_ended`                         | as a model step starts and ends                                       | `step_index`                                          |
| `generations.tool_call_started`                                              | before the tool runs                                                  | `step_index`, `tool_call_id`                          |
| `generations.tool_call_ended`                                                | when the call ends                                                    | `step_index`, `tool_call_id`, `status`, `duration_ms` |
| `generations.sub_generation_started`                                         | in the parent's rows, when a `builtin` call starts another generation | `tool_call_id`, `child_generation_id`                 |
| `generations.completed`, `generations.failed`, `generations.requires_action` | with the settle                                                       | `status`                                              |

A tool call's `status` says what answered it:

| `status`              | Meaning                                                            |
| --------------------- | ------------------------------------------------------------------ |
| `executed`            | the tool ran and returned                                          |
| `failed`              | the tool ran and threw, or answered an error relayed as its result |
| `blocked`, `tripwire` | a [guardrail](./guardrails.md) stopped it; the tool did not run    |
| `pending_approval`    | a guardrail routed it to an approval; the tool did not run         |
| `denied`              | the agent's authority refused it; the tool did not run             |

Rows hold ids, indexes, statuses and durations, never a tool's name, arguments, result or
an error: none is content, so they survive a [purge](#content-purge) and are written on a
zero-retention agent. `child_generation_id` is recorded whether or not a reader of the
parent may read the child.

### Following a generation

[`GET /generations/{generation_id}/events`](/docs/api/generations/list-generation-events) reads the [progress rows](#progress-rows) after `after_seq`, in `seq` order. Each `generations.step_ended` row carries the step it ended in `step`, shaped as a [transcript](#transcript) step; every other row has `step: null`.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-generation-events --generation-id gen_abc --after-seq 3
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.generations.listGenerationEvents({
  path: { generation_id: 'gen_abc' },
  query: { after_seq: 3 },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -N "https://api.example.com/api/v1/generations/gen_abc/events?stream=true" \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>

- **As a page**, the answer is a list page (`limit`, `cursor`, `next_cursor`) carrying the generation's `status`. While it is `running`, read on with the last row's `seq` as `after_seq`.
- **As a stream**, `stream=true` answers Server-Sent Events: one `event: progress` frame per row, `id` its `seq`, until the generation settles (`completed`, `failed` or `requires_action`) or stops running, then `data: [DONE]`. A row written on another server reaches the stream at once. A stream closes after 5 minutes with `event: end` and `{"reason": "max_lifetime", "generation_id": "...", "after_seq": N}`; reconnect from that `after_seq`, or let an `EventSource` send `Last-Event-ID`, which the route reads as `after_seq`. Tool calls have no stream: their schema omits `stream` and `Last-Event-ID`.
- **Access** is checked on every request, reconnects included. Step content and tool names are the trace's, so the route needs `traces:GetTrace` beside `generations:GetGeneration`, and answers `403` without it. `progress_only=true` asks for the rows alone, which `generations:GetGeneration` allows. Content is re-read on every read: once a [purge](#content-purge) erases it, or under zero retention, `step` is `null`.

A [session](./sessions.md#streaming-a-turn) or [conversation](./conversations.md) turn started with `stream: true` serves the same stream.

### What the turn cost, and what it cost to ask

Two different figures, deliberately kept apart.

`usage` is what the provider **reported and was billed for** — token counts and `cost_usd`, in the [shape every usage surface uses](./usage.md#one-shape-at-every-altitude). Present on the single-generation read, omitted from the listing (it is a query per row), and `null` until the turn is metered.

`tool_surface` is what naturali engine **sent**: how many tool definitions the turn carried and how large they were.

| Field              | Meaning                                                                                                                                                  |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tools`            | Tools resolved for the turn, before any per-step narrowing by [`step_rules`](./agents.md#step-rules)                                                     |
| `bytes`            | Serialized length of the definitions — name, description, input schema — in canonical JSON, not the provider's wire format, so two agents are comparable |
| `estimated_tokens` | `bytes` over a measured bytes-per-token ratio                                                                                                            |

It answers the one question the meter cannot. A provider reports totals, and the tool block is a constant inside them — byte-identical on every step of a turn — so it cannot be recovered by differencing steps either. An agent bound to a large MCP catalogue can spend most of its prompt describing tools it never calls, and without this nothing says so.

:::warning[`tool_surface` is not a meter]
`estimated_tokens` is an estimate and is never priced. `usage` and the [usage events](./usage.md) are the billing record.
:::

`null` means the surface was never measured: the path resolves none. That is **not** `{"tools": 0}`, which is a measured agent with nothing bound; reading the two as one would make an unmeasured row look tool-less.

Being three integers and no text, `tool_surface` is not content: it survives a [purge](#content-purge) and is written even on a zero-retention agent.

### Content Purge

[`DELETE /generations/{generation_id}/content`](/docs/api/generations/purge-generation-content) clears the generation's content — `metadata`, `error`, `extraction`, the recorded input messages, and the internal recovery state of a paused run — and stamps `content_redacted_at`. It requires the `generations:PurgeGenerationContent` action.

The usage and audit skeleton is preserved (the billing ledger outlives the erasure): ids, timestamps, status, stop reason, and every attribution field (`action_id`, `trigger_id`, `orchestration_run_id`, `node_id`, `node_attempt`, `agent_version`, `routing`, `retrieval`, `citations`). A purged generation reads back as that skeleton, not a 404.

The operation is idempotent: a second purge succeeds and leaves the original `content_redacted_at` untouched.

:::warning
A generation purge does **not** delete the parent trace's step files, which hold this generation's content alongside its siblings'. To erase a run's content completely, purge the trace — [`DELETE /traces/{trace_id}/content`](/docs/api/traces/purge-trace-content) deletes the step files from storage and cascades the content purge to every generation in the tree. See [Traces](./traces.md#content-purge).
:::

### Automatic content lifecycle

Two project settings turn the manual purge into a policy:

- **[Retention](./traces.md#retention-policy)** — `trace_content_retention_days` on the project runs a daily sweep that purges content past the window, through this same purge path.
- **[Zero-retention](./traces.md#zero-retention-mode)** — `trace_content_mode: "none"` on the project or the agent means the content columns are never written. The generation is still created and metered; it reads back as a skeleton stamped `content_redacted_by_principal_id: "zero_retention"` from the moment it exists.

### Initiated generations

`initiator_generation_id` names the generation that started this one; top-level generations leave it `null`. It is set on:

- a **sub-agent invocation** — an agent calling another agent through a builtin tool, directly or in a [pipeline](./tools.md#pipeline) step, in the same project. It opens no [continuation chain](./chains.md): `max_call_depth` bounds it;
- an **approval continuation** — the turn that resumes after an [approval](./deciders.md#approvals) settles, in a session or standalone;
- a **client-tool re-handoff** — the generation an approved [client tool](./tools.md#client) call is handed back to the caller on;
- a **memory-rule handler turn** — the agent a [memory rule](./memories.md#memory-rules) runs on a finished turn.

Intermediate steps of multi-step reasoning composed by the calling application are ordinary generations of their own, not `metadata` on or children of the calling generation.

### Finding an orchestration run's generations

An [orchestration](./orchestrations.md) run's [node executions](./orchestrations.md#node-executions) record what each node received and produced but carry **no generation id**. The pointer runs the other way: a generation dispatched by an agent node stores `orchestration_run_id`, `node_id` and `node_attempt` as attribution columns, next to `action_id` and `trigger_id`. Filter the list endpoint:

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
# every generation the run produced
naturali-engine list-generations --orchestration-run-id run_abc123

# just one node's — one row per attempt if the node was retried
naturali-engine list-generations --orchestration-run-id run_abc123 --node-id summarize
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
// every generation the run produced
const all = await naturaliEngine.generations.listGenerations({
  query: { orchestration_run_id: 'run_abc123' },
});
if (all.error) throw new Error(JSON.stringify(all.error));

// just one node's — one row per attempt if the node was retried
const node = await naturaliEngine.generations.listGenerations({
  query: { orchestration_run_id: 'run_abc123', node_id: 'summarize' },
});
if (node.error) throw new Error(JSON.stringify(node.error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
# every generation the run produced
curl "https://api.example.com/api/v1/generations?orchestration_run_id=run_abc123" \
  -H "Authorization: Bearer <token>"

# just one node's — one row per attempt if the node was retried
curl "https://api.example.com/api/v1/generations?orchestration_run_id=run_abc123&node_id=summarize" \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>

`node_attempt` distinguishes the generations of a **retried** node: one node execution record and one generation per attempt, matched exactly on `node_attempt`.

From a generation reached this way, the rest of the graph is reachable: `trace_id` opens the [trace](./traces.md) for that turn, `initiator_generation_id` walks down into any [generations it started](#initiated-generations), `chain_id` opens the [continuation chain](./chains.md) it belongs to (filtering generations by that id returns every member), and `session_id` / `actor_id` name the [session](./sessions.md) and end user it ran for, the same pair its usage event is attributed to.

`session_id` and `actor_id` also **filter** the listing, so the turns behind a conversation's or an end user's [cost](./usage.md#end-user-attribution) are one call away:

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-generations --session-id sess_abc123
naturali-engine list-generations --actor-id actor_abc123
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const bySession = await naturaliEngine.generations.listGenerations({
  query: { session_id: 'sess_abc123' },
});
if (bySession.error) throw new Error(JSON.stringify(bySession.error));

const byActor = await naturaliEngine.generations.listGenerations({
  query: { actor_id: 'actor_abc123' },
});
if (byActor.error) throw new Error(JSON.stringify(byActor.error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl "https://api.example.com/api/v1/generations?session_id=sess_abc123" \
  -H "Authorization: Bearer <token>"
curl "https://api.example.com/api/v1/generations?actor_id=actor_abc123" \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>

An id naming nothing in scope yields an empty page, never an unfiltered one.

### Generations a session started

`session_id` names the session a turn runs in, so a generation a session turn's tool starts (a sub-agent, directly or in a [pipeline](./tools.md#pipeline) step) has `session_id: null`. `origin_session_id` names the session that began the chain instead: the session's own turns carry their `session_id` there, and every generation their tools start carries it on, however deep. Filter by it to list everything one session set off:

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-generations --origin-session-id sess_abc123
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const started = await naturaliEngine.generations.listGenerations({
  query: { origin_session_id: 'sess_abc123' },
});
if (started.error) throw new Error(JSON.stringify(started.error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl "https://api.example.com/api/v1/generations?origin_session_id=sess_abc123" \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>

### Tool context

The generation-creation endpoints ([`POST /agents/{agent_id}/generate`](/docs/api/agents/create-agent-generation), and the session and conversation generate endpoints) accept an optional `tool_context` object. Its entries are forwarded as `X-Naturali-Engine-Context-*` request headers on every `http`, `mcp` and `builtin` tool call the generation makes; an invalid key is rejected with `400 INVALID_TOOL_CONTEXT_KEY` before the provider is called. It is not persisted on the Generation record. See the [Tool Context reference](../advanced/tool-context.md).

### Who may act on a generation

Every route that acts on one generation — read it, attach metadata, purge its
content, or read its transcript — is authorized against **that generation's**
SRN, `srn:project/<project_id>/generation/<generation_id>`, not against the project. A
policy may therefore name the generations it covers:

```json
{
  "statement": [
    {
      "effect": "Allow",
      "action": ["generations:GetGeneration", "generations:UpdateGeneration"],
      "resource": ["srn:project/proj_V1StGXR8Z5jdHi6B/generation/gen_V1StGXR8Z5jdHi6B"]
    }
  ]
}
```

The [transcript](#transcript) projects the generation **and** its [trace](./traces.md), so it checks both: `generations:GetGeneration` against the generation and `traces:GetTrace` against the trace it was recorded on. A grant naming only one of them does not reach it.

Refusals keep the shapes [IAM](./iam.md#what-a-denial-looks-like) defines: a read the caller may not perform, and sees through no other read it holds, is `404` (a generation it may not see does not announce itself), a write is `403`. A resource outside a scoped credential's project is `404` to it on every route, and `403 API_KEY_PROJECT_SCOPE` only answers a request that names another project. A write on a resource in a project none of the caller's policies name is `404` too — the same answer their read would get, so a refusal never confirms existence across a tenant boundary. The trace half of a transcript is `403` rather than `404`: the generation read has already succeeded by then, so there is nothing left to conceal.

Listing generations stays project-scoped: [`GET /api/v1/generations`](/docs/api/generations/list-generations) asks whether the caller may list generations in a project at all, so a policy that names individual generations grants no listing.

## Examples

### List generations

Filter by `agent_id`, `trace_id`, `initiator_generation_id`, `origin_session_id`, `playbook_case_id` (the generations whose tool calls wrote a [playbook case](./playbooks.md#entries)), `chain_id`, `orchestration_run_id`, `node_id`, or `status`.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-generations --trace-id trace_abc123 --status failed
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';
const naturaliEngine = new NaturaliEngineClient({
  baseUrl: 'https://api.example.com',
  token: 'sk_...',
});

const { data, error } = await naturaliEngine.generations.listGenerations({
  query: { trace_id: 'trace_abc123', status: ['failed'] },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl "https://api.example.com/api/v1/generations?trace_id=trace_abc123&status=failed" \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>

### Get a generation

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine get-generation --generation-id gen_abc123
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.generations.getGeneration({
  path: { generation_id: 'gen_abc123' },
});
if (error) throw new Error(JSON.stringify(error));
// data.status is "running", "requires_action", "completed", or "failed"
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl https://api.example.com/api/v1/generations/gen_abc123 \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>

### List a generation's memory writes

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-generation-memory-assertions --generation-id gen_abc123
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.generations.listGenerationMemoryAssertions({
  path: { generation_id: 'gen_abc123' },
});
if (error) throw new Error(JSON.stringify(error));
// data.data is oldest first; follow data.next_cursor for the rest
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl https://api.example.com/api/v1/generations/gen_abc123/memory-assertions \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>

### Attach audit metadata

Merge caller-supplied metadata onto a generation for per-run audit attribution.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine update-generation --generation-id gen_abc123 \
  --metadata '{"team":"payments","ticket_id":"OPS-4821"}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.generations.updateGeneration({
  path: { generation_id: 'gen_abc123' },
  body: { metadata: { team: 'payments', ticket_id: 'OPS-4821' } },
});
if (error) throw new Error(JSON.stringify(error));
// data.metadata.ticket_id === "OPS-4821"
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X PATCH https://api.example.com/api/v1/generations/gen_abc123 \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"metadata":{"team":"payments","ticket_id":"OPS-4821"}}'
```

</TabItem>
</Tabs>
