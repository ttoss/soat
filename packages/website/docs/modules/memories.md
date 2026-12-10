---
description: 'Memory stores and the memories they hold: the facts an agent learns, retrieves and writes back.'
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Memories

A **memory** is one fact an agent knows. A **memory store** is the named container that holds many of them.

## Overview

A memory store is a namespace for text content that agents read and write during generation. Each store holds many **memories**, embedded for semantic search via the [Knowledge](./knowledge.md) module.

Agents retrieve relevant memories via `knowledge_config` and write new facts with the built-in `write_memory` tool; a store also decides for itself what completed turns may contribute to it, through its [memory rules](#memory-rules). See [Agent Integration](#agent-integration) and the [Memory & Knowledge Engine](../advanced/memory-and-knowledge-engine.md) deep dive. In the [engine & algorithms pattern](../advanced/engines-and-algorithms.md), the write funnel, embedding, the [assertion ledger](#assertions) and invalidation are the **engine**; the [write algorithm](#write-algorithm) and a rule's [handler](#handlers) are the **algorithms**, with customization seams in the [deep dive](../advanced/memory-and-knowledge-engine.md#extending-the-engine-today).

A memory is **state**. Every write that produced or changed it is an **assertion**: some principal, through some mechanism, claimed a fact. The two are separate records, which is what lets a write that changed nothing still leave a trace. How memories and documents together serve as one record for many writers: [Single Source of Truth](../advanced/single-source-of-truth.md).

> See the [Permissions Reference](../permissions.md) for the IAM action strings for this module.

How authority is formed, stored and narrowed: [The Permission Model](../advanced/permission-model.md).

## Related Tutorials

- [Agent with Persistent Memory - Step 4 (Create a memory store)](/docs/tutorials/memories-agent#step-4--create-a-memory-store)
- [Agent with Persistent Memory - Step 5 (Write memories)](/docs/tutorials/memories-agent#step-5--write-memories)
- [Agent with Persistent Memory - Step 10 (Observe the agent writing to memory)](/docs/tutorials/memories-agent#step-10--observe-the-agent-writing-to-memory)
- [Agent with Persistent Memory - Step 11 (Add a memory rule)](/docs/tutorials/memories-agent#step-11--add-a-memory-rule)
- [Agent with Persistent Memory - Step 13 (Trace a fact back to the conversation it came from)](/docs/tutorials/memories-agent#step-13--trace-a-fact-back-to-the-conversation-it-came-from)
- [Single Source of Truth - Step 8 (Retract a fact)](/docs/tutorials/single-source-of-truth#step-8--retract-a-fact)

## Data Model

### Memory Store

| Field         | Type              | Description                               |
| ------------- | ----------------- | ----------------------------------------- |
| `id`          | `string`          | Public ID (`mstore_` prefix)              |
| `project_id`  | `string`          | ID of the owning project                  |
| `name`        | `string`          | Human-readable name                       |
| `description` | `string \| null`  | Optional description                      |
| `tags`        | `object`  | Optional key-value labels for filtering by category |
| `duplicate_threshold` | `number \| null` | The store's skip cutoff; `null` uses the algorithm constant — see [Where the thresholds come from](#where-the-thresholds-come-from) |
| `supersede_threshold` | `number \| null` | The store's supersede cutoff; `null` uses the algorithm constant |
| `created_at`  | `string`          | ISO 8601 creation timestamp               |
| `updated_at`  | `string`          | ISO 8601 last-updated timestamp           |

### Memory

When a memory is created or updated, its `content` is embedded for semantic similarity search. The text and its vector are stored **once per distinct text per store** and shared: a memory holds no copy of its own, and restating text the store already has costs no embedding call at all.

| Field        | Type     | Description                                             |
| ------------ | -------- | ------------------------------------------------------- |
| `id`         | `string` | Public ID (`mem_` prefix)                               |
| `memory_store_id` | `string` | ID of the parent memory store                      |
| `actor_id`   | `string \| null` | The [actor](./actors.md) the memory belongs to; `null` for none — see [Memories of an end user](#memories-of-an-end-user) |
| `content`    | `string` | Text content of the memory                              |
| `source_type` | `string` | Whether there is a source to point at: `manual` (default) or `conversation` — see [Provenance](#provenance) |
| `source_id`  | `string \| null` | The [conversation](./conversations.md) this fact was learned in when `source_type` is `conversation`; `null` when `manual` |
| `tags`       | `object`   | Per-memory key-value labels for memory-granularity tag filtering in [Knowledge search](./knowledge.md) |
| `metadata`   | `object`   | Caller-owned annotations on the memory — see [Tags and metadata](iam.md#tags-and-metadata)    |
| `invalidated_at` | `string \| null` | When the memory stopped holding, superseded or retracted; `null` means currently valid — see [Temporal invalidation](#temporal-invalidation) |
| `superseded_by_memory_id` | `string \| null` | The memory that replaced this one, when superseded; `null` when a retraction withdrew it |
| `version`    | `integer` | Write version, starting at 1 and incremented on every update — see [Concurrent writes](#concurrent-writes) |
| `created_at` | `string` | ISO 8601 creation timestamp                             |
| `updated_at` | `string` | ISO 8601 last-updated timestamp                         |

### Memory Assertion

One row per write attempt, append-only, whatever the write resolved to.

| Field        | Type     | Description                                             |
| ------------ | -------- | ------------------------------------------------------- |
| `id`         | `string` | Public ID (`massert_` prefix)                           |
| `memory_store_id` | `string` | ID of the store written to                         |
| `memory_id`  | `string \| null` | The memory the write resolved into: the new memory for `created` and `superseded`, the memory that matched for `skipped`, the memory withdrawn for `retracted` |
| `superseded_memory_id` | `string \| null` | The memory this assertion retired, on a `superseded` outcome |
| `content`    | `string` | The text **as asserted**, which is not always the memory's text — a `skipped` assertion records what was claimed |
| `mechanism`  | `string` | Which door the write came through: `tool`, `rule`, `api` or `formation` (open set) — see [Mechanism](#mechanism) |
| `rule_id`    | `string \| null` | The [memory rule](#memory-rules) whose firing wrote this (`mrule_` prefix); set only for `rule`. `null` once that rule is deleted |
| `generation_id` | `string \| null` | The turn that asserted the fact; `null` on the `api` and `formation` doors |
| `principal_type` | `string` | [Principal](./audit-log.md#principals) that claimed it: `user` or `api_key` on the `api` and `formation` doors, `agent` on the agent doors |
| `principal_id` | `string` | The principal's public ID                             |
| `acts_for` | object \| null | `{ type, id }` the principal [acts for](./audit-log.md#acting-for-a-principal); `null` when none |
| `outcome`    | `string` | `created`, `superseded`, `skipped` or `retracted` (open set) |
| `similarity` | `number \| null` | The cosine the outcome was decided against — the top match's, or the declared target's when `declared` is true; `null` when there was nothing to compare against, and on a retraction, which compares nothing |
| `declared`   | `boolean` | Whether the caller named the memory this write replaced (`supersedes`) instead of the thresholds choosing one |
| `created_at` | `string` | ISO 8601 creation timestamp                             |

`mechanism` and `outcome` are open sets: a minor release may add a value, so a client must tolerate one it does not know.

## Key Concepts

### What belongs in a memory

A memory is a **fact the agent learns about the world** (a customer's shipping
address, a decision a team reached, a constraint discovered while working), retrieved by
semantic similarity and consumed as context.

Retrieval is **approximate**: the shared content row's vector carries an HNSW index, so a
similarity search reads a bounded candidate list rather than scanning every memory. Recall
against the exact top-k is below 1.0, and `min_similarity` thresholds tuned against an
exact scan may select a slightly different set. See
[Ranking is approximate](./knowledge.md#ranking-is-approximate); it applies to memory
search and to the dedup similarity check below alike.

A **correction to the agent's behavior** ("never quote a delivery date without checking
stock") is doctrine, not a fact, and its application must not depend on retrieval rank.
It has two homes:

- **A constraint that must never be violated** — a [guardrail](./guardrails.md) `deny`,
  which refuses the action deterministically.
- **Guidance the model should follow** — the agent's `instructions`, which
  [agent versions](./agents.md#versioning-and-staged-rollout) archive on every write.

When the same correction keeps being made by hand, the
[approvals recurrence view](./approvals.md#recurrence-view) surfaces it.

### Write Algorithm

Every write to a memory store — REST, the agent tool, a post-turn rule, a formation — goes through the same three-outcome algorithm. There is **no model call** anywhere in it.

1. **Resolve the content.** The text is matched against what the store already holds, by a hash of its trimmed, whitespace-collapsed form. A hit reuses the stored row and its vector and reaches no embedder. A miss looks for a stored spelling of the same text once case and punctuation are ignored (NFKC, lowercased, punctuation dropped unless between two digits, so `1.5` stays distinct from `15`): it gets its own row with its own text and reuses that spelling's vector, so it scores `1.0` against it and is `skipped` rather than re-embedded below `supersede_threshold`. Otherwise the text is embedded as written.
2. **Find the top match** — the most similar **currently-valid** memory in that store, by cosine. [Invalidated memories](#temporal-invalidation) are never candidates.
3. **Resolve to one outcome:**

| Similarity range        | Outcome        | What happens                                                                                  |
| ----------------------- | -------------- | --------------------------------------------------------------------------------------------- |
| ≥ `duplicate_threshold` | **skipped**    | The fact is already known. The existing memory is returned unchanged.                           |
| ≥ `supersede_threshold` | **superseded** | The same fact, changed. The match is invalidated and points at a new memory holding the new text. |
| below it                | **created**    | A distinct fact. A new memory is written.                                                       |

Every call records exactly one [assertion](#assertions), whatever the outcome.

On a **supersede**, the retired memory's `tags` and `metadata` are shallow-merged onto the replacement (incoming keys win), so a replacement stays inside every tag-scoped search and policy the original satisfied. The project's [content-bound tag keys](./projects.md#content-bound-tag-keys) are the exception: they judged the retired text, so the replacement carries them only when the write sets them, and a `content` or `metadata` change through [`PUT /api/v1/memories/{memory_id}`](/docs/api/memories/update-memory) removes them the same way. [`PUT /api/v1/memories/:id`](/docs/api/memories/update-memory) replaces `tags`/`metadata` outright; pass `null` (or `{}` for tags) to clear.

Below `supersede_threshold`, cosine covers both "same fact, changed" and "related but distinct" (*prefers email* vs *prefers Portuguese*), and embeddings sit close on negations. `created` is the outcome there because a near-duplicate stays searchable while a wrongly retired fact does not.

#### Declaring the supersede

The bands retire a contradiction only when the two texts are near-identical. *The office is in Lisbon* and *We closed the Lisbon office* contradict each other and score nowhere near `supersede_threshold`, so both would stay live and searchable. Lowering the threshold to catch that would start retiring merely-related facts.

`supersedes` on [`POST /api/v1/memories`](/docs/api/memories/create-memory) names the memory a write replaces. The declaration **outranks the bands in both directions**: the named memory is retired and the outcome is `superseded` whether the two texts score above `duplicate_threshold` or far below `supersede_threshold`. A declaration is not a similarity question, so the top-match search is not run at all — nothing else in the store is touched.

| The declaration | Result |
| --- | --- |
| A still-valid memory in the same store, and the caller may update it | `200`, `superseded` — the target is retired and the response is the replacement |
| A memory in another store | `400 VALIDATION_FAILED` |
| A memory already superseded | `400 VALIDATION_FAILED` — no chaining; supersede the replacement instead |
| No memory with that id | `404 RESOURCE_NOT_FOUND` |

Authorization is the write grant **plus** the target's: `memories:CreateMemory` on the store's memory collection, and `memories:UpdateMemory` on the memory named — evaluated through the same two tag bags [`PUT /api/v1/memories/{memory_id}`](/docs/api/memories/update-memory) uses, so `iam:ResourceTag` conditions apply to the target as on any update. A declaration therefore says no more, and does no more, than updating that memory directly would.

The replacement inherits the retired memory's `tags` and `metadata` exactly as a threshold supersede does, and the [assertion](#assertions) records `declared: true` with the cosine to the target — which decides nothing here, and is the number that says how far apart the two statements were.

### Where the thresholds come from

Three layers, resolved request → store → constant, each value independently; the first non-null wins.

| Layer | Where | Scope |
| --- | --- | --- |
| Per-request | `duplicate_threshold` / `supersede_threshold` on [`POST /api/v1/memories`](/docs/api/memories/create-memory) | that one call |
| Store default | `duplicate_threshold` / `supersede_threshold` on the memory store, settable on create, update and as a formation resource property | the corpus's dedup policy |
| Algorithm constant | built in | `0.95` / `0.90` |

Only the `api` door takes per-request values. The [`write_memory` tool](#write_memory-tool) and a [memory rule](#memory-rules) always use the store's effective pair: a writer that could loosen the corpus's dedup policy from the side would make the store-level default meaningless. A formation sets store defaults through the store resource, never per memory.

**Invariant:** the *effective* pair must satisfy `supersede_threshold < duplicate_threshold`. Equal makes `superseded` unreachable; inverted swallows `skipped`. Both are rejected with `400 VALIDATION_FAILED`, on the store write and on the request — and on the request the check runs against the effective pair, so a body overriding only one value cannot invert it against the store's other one. Each value is bounded to `[0, 1]`.

#### Response `action` Field

The response always includes an `action` field alongside the memory:

| `action`     | HTTP status | Meaning                                                                 |
| ------------ | ----------- | ----------------------------------------------------------------------- |
| `created`    | `201`       | New memory written                                                       |
| `superseded` | `200`       | The match was invalidated and replaced; the **replacement** is returned   |
| `skipped`    | `200`       | The fact was already known; the existing memory is returned unchanged     |

### Assertions

A memory row is **state**. The write that produced it is an **event**, recorded separately: one `memory_assertion` per write attempt, appended whatever the outcome, including the writes that changed nothing. The change to the memory and its assertion commit together: no read sees a memory created, superseded or retracted without the assertion that records it, and a write whose assertion fails changes nothing.

An assertion names the content as asserted (not always the memory's text), the outcome and the similarity that chose it, whether the supersede was `declared` by the caller rather than chosen by the thresholds, the principal who claimed the fact, the mechanism it came through, and — for anything an agent wrote — the generation it happened in.

#### Mechanism

`mechanism` answers *through which door*, never *who*:

| `mechanism` | The write |
| --- | --- |
| `tool` | the agent's [`write_memory`](#write_memory-tool) call, mid-turn |
| `rule` | a [memory rule](#memory-rules) firing on a finished turn, named by `rule_id` |
| `api` | [`POST /api/v1/memories`](/docs/api/memories/create-memory) |
| `formation` | a `memory` resource in an applied [formation](./formations.md) |

The *who* is `principal_type` / `principal_id`. On both agent doors the principal is the **agent whose turn it was**: a rule decides what the corpus accepts, but the agent is who said the thing. The generation's own `started_by` names whoever asked for the turn, which is a different question again.

#### Reading the ledger

- [`GET /api/v1/memories/{memory_id}/assertions`](/docs/api/memories/list-memory-assertions) — one memory's full history, oldest first, skips included. A `superseded` assertion also names the memory it retired, so the chain reads in both directions. A retired memory keeps its own assertions.
- [`GET /api/v1/memory-stores/{memory_store_id}/assertions`](/docs/api/memory-stores/list-memory-store-assertions) — the store's ledger, newest first, filterable by `mechanism`, `outcome`, `generation_id` and a `from`/`to` range on `created_at`. This is the volume question as a query.
- [`GET /api/v1/generations/{generation_id}/memory-assertions`](/docs/api/generations/list-generation-memory-assertions) — every write one turn made, oldest first: the rows behind the generation's per-rule [`extraction` counts](#what-a-firing-records), plus the `write_memory` calls the summary never saw.

The memory and store listings are gated on `memories:ListMemoryAssertions`, against the store's SRN like every other item read. The generation listing is gated on `generations:GetGeneration`.

Validity — `invalidated_at` and `superseded_by_memory_id` — is on the memory, not on the assertion: it is the filter on every read, and one memory has one answer however many writes reached it. `superseded_memory_id` is read back from the memory, and is unique because a write supersedes exactly its top match; a `retracted` assertion leaves it null, because the memory it retired is the one `memory_id` already names.

### Provenance

`source_type` answers one question: **is there a source to point at?**

| `source_type`  | `source_id`                        | Written by |
| -------------- | ---------------------------------- | ---------- |
| `conversation` | the conversation's public ID       | a [memory rule](#memory-rules) firing on a conversation turn |
| `manual`       | `null`                             | [`POST /api/v1/memories`](/docs/api/memories/create-memory), the [`write_memory` tool](#write_memory-tool), and a rule firing on a bare agent generation |

It deliberately does **not** describe the write *mechanism*. A fact the `write_memory`
tool wrote during a generation that belongs to no conversation reads `manual`, because
there is nothing to name — not because a human typed it.

Provenance is recorded when the memory is created and never rewritten. A turn that replaces
the fact supersedes it with a new memory carrying its own provenance. Which door a write came
through, and which turn made it, are on the [assertion](#assertions) instead.

`source_id` is a loose pointer, not a foreign key: deleting the conversation leaves the id
in place. The fact *was* learned there, and the record of where it came from outlives its
source.

See [Agent with Persistent Memory - Step 13 (Trace a fact back to the conversation it came from)](/docs/tutorials/memories-agent#step-13--trace-a-fact-back-to-the-conversation-it-came-from).

### Temporal invalidation

A memory that no longer holds is **retired rather than rewritten**: superseding sets
`invalidated_at` and points `superseded_by_memory_id` at the replacement, and
[retracting](#retraction) sets `invalidated_at` with nothing to point at.

Invalidated memories are excluded from:

- memory listing ([`GET /api/v1/memories`](/docs/api/memories/list-memories)) unless `include_invalidated=true` is passed
- [write deduplication](#write-algorithm) — a retired fact is never a match candidate, so
  restating superseded knowledge creates a new memory
- [Knowledge search](./knowledge.md), so a retired fact is never injected into a generation

They stay readable by ID ([`GET /api/v1/memories/{memory_id}`](/docs/api/memories/get-memory)),
with their original text and their own [assertions](#assertions), for audit.

A supersede and a retraction are the two ways a memory reaches that state — the first
because the fact changed, whether the thresholds chose the memory or the caller
[declared it](#declaring-the-supersede), the second because it stopped holding with nothing
taking its place. `DELETE` remains the way to remove a memory outright.

### Retraction

[`POST /api/v1/memories/{memory_id}/retract`](/docs/api/memories/retract-memory) withdraws a
fact. The memory leaves every default read at once, because a retraction is an invalidation
and validity is already the filter each of them applies — there is no second exclusion to
keep in sync.

What tells a retraction from a supersede is what it leaves behind: `superseded_by_memory_id`
stays `null`, and the [ledger](#assertions) gets an assertion with outcome `retracted`
naming who withdrew the fact. Restating the fact later lands as a new memory, since dedup
only ever matches a valid one.

The write claims the memory's `version`, so it takes `expected_version` or `If-Match` like
[any other write](#concurrent-writes). A memory that is already invalidated — retracted, or
superseded by a later write — answers `409 MEMORY_ALREADY_INVALIDATED`.

### Write events

Every door that stores or changes a memory emits an event with the memory as `data`, so a [trigger](./triggers.md#event-triggers) reacts to a memory whichever door wrote it:

| Event | Fires when |
| --- | --- |
| `memories.created` | A memory is stored: the API, the [`write_memory` tool](#write_memory-tool), a [memory rule](#memory-rules), a formation. A supersede announces its replacement |
| `memories.updated` | A memory's content, metadata or tags change |
| `memories.retracted` | A memory is [retracted](#retraction) |

A deduplicated write (`skipped`) stores nothing and emits nothing. Payloads: [Webhook events](../webhook-events.md).

### Concurrent writes

[`PUT /api/v1/memories/{memory_id}`](/docs/api/memories/update-memory) may name the version it is
changing, either `expected_version` in the body or an `If-Match` header, and is refused with
`409 VERSION_CONFLICT` when the memory has moved on since — see [Concurrent Writes](../advanced/concurrent-writes.md).
A caller that states nothing still gets the version bump: two writers racing on the same memory
serialize, and the loser sees the conflict rather than silently overwriting the winner. A
[retraction](#retraction) claims the same counter, so it is refused the same way.

### Pinning a call to a store

`memory_store_id` in the query string, the parameter that scopes [`GET /api/v1/memories`](/docs/api/memories/list-memories), also pins every `/memories/{memory_id}` route — get, [`PUT`](/docs/api/memories/update-memory), delete, retract, assertions and tags. A memory of another store is `404`, as if it did not exist. A [builtin tool](./tools.md) presetting `memory_store_id` therefore confines an agent to that store on every memory action.

### Memories of an end user

A store is project configuration and belongs to no one; each memory in it may belong to one [actor](./actors.md). A memory written with `actor_id` on [`POST /api/v1/memories`](/docs/api/memories/create-memory) belongs to that actor, one of the store's project (`400 ACTOR_NOT_FOUND` otherwise). `actor_id` is set on create only; a replacement written by a supersede belongs to the same actor. Deleting an actor leaves its memories with `actor_id: null`.

A write compares, supersedes and creates among the memories of its own actor only, or among the memories of no actor when it names none: the same fact known for one actor is `created` for another, and `supersedes` naming another actor's memory is `400`.

Every read of a store narrows to one actor when the call names `actor_id`:

| Read | `actor_id` |
| --- | --- |
| [`GET /api/v1/memories`](/docs/api/memories/list-memories) | query; lists that actor's memories |
| every `/memories/{memory_id}` route | query; a memory of another actor, or of none, is `404` as if it did not exist |
| [`POST /api/v1/knowledge/search`](/docs/api/knowledge/search-knowledge) | body; searches that actor's memories, documents are not narrowed |
| [`GET /api/v1/memory-stores/{memory_store_id}/export`](/docs/api/memory-stores/export-memories) | query; exports that actor's memories |
| [`GET /api/v1/memory-stores/{memory_store_id}/assertions`](/docs/api/memory-stores/list-memory-store-assertions) | query; the writes that resolved into that actor's memories |

Without it, every actor's memories are read, unless the request [serves an actor](./actors.md#work-an-actors-turn-starts): every read above then narrows to that actor, every `/memories/{memory_id}` route answers `404` for another actor's memory or one of none, and an `actor_id` naming another actor, on a read or on a write (a write naming none included), is `400 ACTOR_MISMATCH`. A repeated `actor_id` is `400`. A [builtin tool](./tools.md#builtin) whose [`preset_parameters`](./tools.md#pinning-to-a-per-run-value-context) pin `actor_id` to `{{context:actor_id}}` confines an agent to the memories of the end user it serves.

An agent's own memory follows the turn's actor, the [session](./sessions.md)'s or the [playbook case](./playbooks.md#cases-of-an-end-user)'s, with no tool to configure: retrieval from `memory_store_ids` reads that actor's memories only, `write_memory` writes memories of that actor, and a [memory rule](#memory-rules) writes the facts of a conversation turn as memories of the conversation's actor, which for a session's turn is the session's actor. A turn with no actor of its own runs for the actor its work serves: a task, orchestration run or generation a turn of an actor starts serves that actor ([Work an actor's turn starts](./actors.md#work-an-actors-turn-starts)). A turn serving no actor reads and writes memories of no actor only. An [orchestration](./orchestrations.md) `knowledge` node reads the memories of the actor its run serves, and of no actor when it serves none.

### NDJSON export

[`GET /api/v1/memory-stores/{memory_store_id}/export`](/docs/api/memory-stores/export-memories) streams one store's memories as newline-delimited JSON, oldest first, one memory object per line.

- Invalidated memories — retracted or superseded — are left out unless `include_invalidated=true`, so the file holds what the store currently asserts.
- `?tags=` narrows it exactly as it narrows the listing, and a policy condition on a memory's own tags applies the same way.
- The response streams and pages internally.
- Authorized by `memories:ExportMemories`, separate from `memories:ListMemories`.

### Tag Filtering

Tags are free-form strings attached to a memory store at creation or update time.

```json
POST /api/v1/memory-stores
{
  "project_id": "proj_abc",
  "name": "Customer Preferences",
  "tags": { "domain": "customer", "system": "crm" }
}
```

Tags are key-value pairs, the same shape documents, actors, files, conversations and sessions carry, and the shape the IAM `iam:ResourceTag/<key>` condition reads.

The `tags` query parameter on [`GET /api/v1/memory-stores`](/docs/api/memory-stores/list-memory-stores) filters by pair, written `key:value` in the query string:

```bash
# every pair must match, exactly and case-sensitively
GET /api/v1/memory-stores?tags=domain:customer&tags=system:crm
```

The split is on the **first** colon, so a value may contain colons of its own (`url:https://example.com`). Repeat the parameter for several pairs; **all** must be present. A value with no colon is rejected rather than guessed at.

The tag map is also its own sub-resource — [`GET /api/v1/memory-stores/:id/tags`](/docs/api/memory-stores/get-memory-store-tags), [`PUT /api/v1/memory-stores/:id/tags`](/docs/api/memory-stores/replace-memory-store-tags) (replace) and [`PATCH /api/v1/memory-stores/:id/tags`](/docs/api/memory-stores/merge-memory-store-tags) (merge) — the same three routes every tagged resource exposes. All three return the tag map, not the store. See [IAM — Tags](./iam.md#tags).

### Names

A memory is `srn:project/<project_id>/memory_store/<memory_store_id>/memory/<memory_id>` and a rule `srn:project/<project_id>/memory_store/<memory_store_id>/memory_rule/<memory_rule_id>`, so a grant or `Deny` on a store reaches its memories and rules. A route on one memory or rule checks the action on its name; a listing compiles the same check, so a memory is read by id exactly when [`GET /api/v1/memories`](/docs/api/memories/list-memories) shows it. A store listing reaching nothing answers as a read of the store: `404` or `403`, or an empty page to a caller who may read the store. A create is checked on the collection under its store, `…/memory_store/<memory_store_id>/memory` or `…/memory_rule`, the name a formation create asks on; a grant or `Deny` on the store reaches it.

### Tag Conditions

A policy condition on `iam:ResourceTag/<key>` reads these tags, so access can be granted by attribute rather than by id. Both bags take part, at the level that owns them:

| Surface | What the condition reads |
|---|---|
| [`GET /api/v1/memory-stores`](/docs/api/memory-stores/list-memory-stores), and every single-store route | the store's own tags |
| [`GET /api/v1/memories`](/docs/api/memories/list-memories), and the store's [export](/docs/api/memory-stores/export-memories) | each memory as a single memory reads it: its store's tags and its own, both permitting |
| A single memory, and the memory tag sub-routes | the memory's own tags **and** its store's — both must permit |
| [Knowledge search](./knowledge.md) and `similar_to_memory_id` | the same pair, compiled into the query and read per memory across stores: a memory is returned only when its store's tags and its own both permit |

A memory is therefore never more visible than the store holding it: a condition that hides a store hides its memories, whatever they carry. A resource with no tag at all satisfies `StringNotEquals` — an absent key is not the excluded value — so untagged stores and memories stay visible under a `StringNotEquals` rule.

Walk it end to end in [Tag-Based Access Control](../tutorials/tag-based-access-control.md).

### Memory-Level Tag Filtering

Memories carry their own `tags` (and optional `metadata`), independent of the store's tags. [`GET /api/v1/memories`](/docs/api/memories/list-memories) filters them with the same `?tags=key:value` parameter, and [`GET /api/v1/memories/:id/tags`](/docs/api/memories/get-memory-tags), [`PUT /api/v1/memories/:id/tags`](/docs/api/memories/replace-memory-tags) and [`PATCH /api/v1/memories/:id/tags`](/docs/api/memories/merge-memory-tags) manage the bag without touching `content`. `tags` in [Knowledge search](./knowledge.md) and an agent's `knowledge_config.tags` match at **memory granularity**: a memory is returned when its parent store's tags contain the pairs (store-level, all its memories returned) **or** its own tags do (only that memory returned). A single store can thus hold memories for many roles/sources: tag captured rules with `role: traffic-manager` and `source: rejected_approval`, then search `tags: { "role": "traffic-manager" }` to read only those.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-memory \
  --memory-store-id mstore_01 \
  --content "Reject refunds above $500 for the traffic-manager role" \
  --tags '{"role": "traffic-manager", "source": "rejected_approval"}' \
  --metadata '{"evidence": "high"}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.memories.createMemory({
  body: {
    memory_store_id: 'mstore_01',
    content: 'Reject refunds above $500 for the traffic-manager role',
    tags: { role: 'traffic-manager', source: 'rejected_approval' },
    metadata: { evidence: 'high' },
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/memories \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "memory_store_id": "mstore_01",
    "content": "Reject refunds above $500 for the traffic-manager role",
    "tags": { "role": "traffic-manager", "source": "rejected_approval" },
    "metadata": { "evidence": "high" }
  }'
```

</TabItem>
</Tabs>

### Agent Integration

#### Automatic Knowledge Retrieval

Set `knowledge_config` on an agent to have the server search relevant memories before every generation and inject them as a delimited reference-context message (never as `system` content, since memories can be user-derived). See [Knowledge Config](./agents.md#knowledge-config).

#### `write_memory` Tool

Set `write_memory_store_id` in the agent's `knowledge_config` to inject a `write_memory` tool into every generation. The tool accepts a single `content` input, the atomic fact to write. The target store is fixed by `write_memory_store_id`; the agent cannot choose another, and it cannot set thresholds — the store's effective pair applies.

The agent's [`policy_ids`](./agents.md#execution-identity) gate the tool: it must allow `memories:CreateMemory` **and** `memories:UpdateMemory` (a write may supersede) on the target store's memory collection, `srn:project/<project_id>/memory_store/<memory_store_id>/memory` (the name a create asks on), with the store's tags as condition inputs; a grant or `Deny` on the store reaches it. Policies scoped to one store therefore hold even if `write_memory_store_id` is later pointed elsewhere.

Project- and agent-scope [guardrails](./guardrails.md#attachment) gate every `write_memory` call like any other tool call, so a fact read from a document or tool output persists only past them. A held call files an [approval](./approvals.md) whose `proposed_action` is `{ "tool_id": "native:write_memory", "action": "write_memory", "arguments": { "content": "…" } }`. Approving it writes the fact as the agent, under the proposing generation and actor, to the store `write_memory_store_id` names at decision time, held to the agent's `policy_ids` at decision time; the write's output, or the denial, is the decision's `result`. Edited `arguments` must carry a non-empty string `content` (`400 APPROVAL_INVALID_EDIT` otherwise, the approval staying `pending`), and editing them needs the memory-write actions on that store's memory collection ([Approvals — Who may resolve](./approvals.md#who-may-resolve)). Each executed `write_memory` call, an approved one included, records a `tool_execution` [usage](./usage.md#tool-executions) event with `tool_id` `native:write_memory`, so a guard reading `runtime.*.tool_calls` ([Guardrails — Guards and Guardrail Context](./guardrails.md#guards-and-guardrail-context)) counts it: `runtime.guardrails.tool_calls.1h` on a guardrail attached to the agent caps its memory writes, and `runtime.tools.tool_calls.*` counts every agent's writes in the project. A write the agent's `policy_ids` or a guardrail refused records none.

Memories written by the tool carry `source_type: "manual"`: `source_id` is a pointer a client supplies on a hand-written fact, and the tool has none to give. The turn behind the write is on its [assertion](#assertions), with `mechanism: "tool"` and the agent as principal.

```json
{
  "knowledge_config": {
    "memory_store_ids": ["mstore_alice"],
    "write_memory_store_id": "mstore_alice"
  }
}
```

### Memory Rules

A **memory rule** is a store's **ingestion policy**: what a completed agent turn is allowed to contribute to *this* corpus, and who decides. It lives on the destination, because the question it answers — "what feeds this store?" — is a property of the store, not of any one agent.

That makes it the opposite half of the [`write_memory` tool](#write_memory-tool), which is a *capability grant* on an agent and stays where it is:

| | `write_memory` tool | memory rule |
| --- | --- | --- |
| **Who decides** | the agent, mid-turn, at its discretion | the platform, after every completed turn |
| **What it is** | a capability grant — this agent may write there | an ingestion policy — this is what the corpus accepts |
| **Reads** | the agent's whole context | exactly one turn's transcript |
| **Lives on** | the agent | the memory store |

Because a rule belongs to its store, one store can have several (a cheap general one, a strict one for billing turns), one agent can feed two stores under different rules, and "what feeds this store?" is one listing instead of a sweep over every agent in the project.

A rule starts its handler on every event it reads, under the rule's own `policy_ids`, a grant ([Grant and caps](./iam.md#grant-and-caps)): a tool handler's call, and every tool call an agent handler's turn makes, is authorized by that grant alone and acts as the rule (`principal_type: memory_rule`), whoever started the turn it reads. A handler the grant may not start (`tools:CallTool` or `agents:CreateAgentGeneration`) is never called. A rule with empty `policy_ids` is allowed nothing, so its handler contributes nothing until a write gives it some. Every create, update and formation apply of a rule with a handler needs its start action (`agents:CreateAgentGeneration` on the agent, `tools:CallTool` on the tool), even when the write leaves the handler as it is: the [writer rule](./iam.md#the-writer-rule). One the writer lacks is `403 ACTION_NOT_HELD` (`meta.action`, `meta.resource`). Attaching a policy needs a writer who holds every grant it carries inside the project, else `403 POLICY_GRANT_NOT_HELD` (`meta.ungranted`); a create without `policy_ids` is `400 VALIDATION_FAILED`, and deleting a policy one still names is `409 POLICY_HAS_DEPENDENTS`.

#### The rule

| Field | Type | Description |
| --- | --- | --- |
| `id` | `string` | Public ID (`mrule_` prefix) |
| `memory_store_id` | `string` | The destination store, and the rule's owning scope. Deleting the store deletes its rules |
| `project_id` | `string` | The store's project |
| `on` | `string` | The [event](#events) the rule reads |
| `source_agent_ids` | `array \| null` | Agents whose turns it reads; `null` is every agent in the project |
| `agent_id` | `string \| null` | Handler agent — mutually exclusive with `tool_id` |
| `tool_id` | `string \| null` | Handler tool — mutually exclusive with `agent_id` |
| `action` | `string \| null` | Operation id, for a tool handler |
| `preset_parameters` | `object \| null` | Merged into a tool handler's input; the turn's own fields are reserved and win |
| `prompt` | `string \| null` | Replaces the built-in extractor's task instructions |
| `ai_provider_id` | `string \| null` | Provider override for the built-in extractor |
| `model` | `string \| null` | Model override for the built-in extractor |
| `enabled` | `boolean` | A disabled rule is kept and never fires |
| `policy_ids` | `array` | Required on create. The policies the handler acts under |
| `created_at` | `string` | ISO 8601 creation timestamp |
| `updated_at` | `string` | ISO 8601 last-updated timestamp |

Manage them with [`POST /api/v1/memory-rules`](/docs/api/memory-rules/create-memory-rule), [`GET /api/v1/memory-rules`](/docs/api/memory-rules/list-memory-rules) (pass `memory_store_id` to read one store's policy), [`GET /api/v1/memory-rules/{memory_rule_id}`](/docs/api/memory-rules/get-memory-rule), [`PATCH /api/v1/memory-rules/{memory_rule_id}`](/docs/api/memory-rules/update-memory-rule) and [`DELETE /api/v1/memory-rules/{memory_rule_id}`](/docs/api/memory-rules/delete-memory-rule). They are authorized with `memories:{Create,Get,List,Update,Delete}MemoryRule` on the rule's [name](#names) (a create on its store's `memory_rule` collection); a listing drops the rules the caller may not read.

#### Events

| `on` | Fires | Fit |
| --- | --- | --- |
| `generations.completed` | once per completed turn — conversation or bare, streaming or not | turn-level extraction, and the **only** event the built-in extractor may bind to |
| `conversation_messages.generated` | once per persisted assistant reply | conversation-backed only; fine for a custom handler |

`conversation_messages.created` is deliberately not offered: it fires per message, including the user's and before the reply, so a rule bound there would read half a turn.

#### Handlers

A rule's handler decides *what* is worth remembering. It **proposes candidates and never writes**:

```json
{ "facts": [{ "content": "Customer prefers email", "tags": { "kind": "preference" } }] }
```

| Handler | Set | Behaviour |
| --- | --- | --- |
| built-in extractor | neither `agent_id` nor `tool_id` | A tool-less completion over the turn's transcript asking for a JSON array of atomic facts. `prompt`, `ai_provider_id` and `model` tune it |
| agent | `agent_id` | The agent is generated against the transcript and its reply is parsed as the contract above |
| tool | `tool_id` (+ `action`) | The tool is called with `{ event, rule_id, agent_id, generation_id, conversation_id, transcript }` plus `preset_parameters`, and its output is parsed as the contract above |

A tool handler runs server-side, so a rule naming a `client` tool, or a `builtin` or `mcp` tool with no `action` (a `builtin` one may name it in `preset_parameters`), is `400 MEMORY_RULE_VALIDATION_FAILED`.

Because the write algorithm has [no model call in it](#write-algorithm), an agent handler and a tool handler behave identically once they return — a tool handler is not a degraded path.

The server then runs each candidate through the standard [write algorithm](#write-algorithm) on the store's effective thresholds, against the project's `storage_bytes` quota, and appends one [assertion](#assertions). **A handler can propose garbage and cannot corrupt the store.** Anyone who wants to bypass the algorithm still has [`POST /api/v1/memories`](/docs/api/memories/create-memory).

The three fields that configure the built-in extractor cannot be combined with a handler: a handler makes its own model call, or none, so they would be accepted and ignored.

Provider resolution for the built-in extractor: `ai_provider_id` → the source agent's pinned provider → the agent's [`model_route_id`](./model-routes.md) → the project's [`default_model_route_id`](./model-routes.md#project-default-route). Model resolution for the provider cases: the rule's `model` → the override provider's `default_model` (when `ai_provider_id` is set) → the agent's `model` → the agent provider's `default_model`. A provider override falls back to *that* provider's default because the agent's model name is usually meaningless on a different provider. When resolution lands on a route, each target names its own model (so `model` does not apply), the call gets ordered provider failover, and it is metered against the target that served.

The custom `prompt` controls *what* to extract, not the response format; the server always appends the JSON-array contract line and the transcript.

#### What a firing records

- Each write appends an [assertion](#assertions) with `mechanism: "rule"`, the rule's `rule_id`, and the turn's `generation_id`. The principal is the **source agent**.
- Memories from a conversation turn carry `source_type: "conversation"` and its id in `source_id`; a bare agent generation has no conversation, so those read `manual`.
- Rules bound to `generations.completed` record a summary on the originating generation's `extraction` field ([Generations](./generations.md) API), keyed by rule id: `{ "mrule_…": { candidates, created, superseded, skipped } }`. A store can have several rules, so one flat pair of counts could not say which produced them. Firings on `conversation_messages.generated` are visible in the assertion ledger, like every other write.
- A rule never blocks or fails the turn it reads: a handler that throws, times out, or answers with nonsense contributes nothing.

#### Loop guard

A handler agent's own generation completes and emits `generations.completed` like any other, so the dispatcher skips two kinds of turn: one it started itself (the generation is stamped `source: "memory_rule"`), and one by an agent that handles any rule in the project — which is what keeps "test the handler by hand" from becoming an infinite mill. A handler generation also declares the source turn as its initiator, so it inherits that turn's trace lineage and continuation budget.

#### Example

Two rules on one store, different handlers, different selectors — unexpressible when extraction lived on the agent:

```json
{
  "resources": {
    "SupportFacts": { "type": "memory_store", "properties": { "name": "Support facts" } },

    "ExtractionGrant": {
      "type": "policy",
      "properties": {
        "document": {
          "statement": [
            {
              "effect": "Allow",
              "action": ["agents:CreateAgentGeneration"],
              "resource": ["srn:project/proj_V1StGXR8Z5jdHi6B"]
            }
          ]
        }
      }
    },

    "GeneralExtraction": {
      "type": "memory_rule",
      "properties": {
        "memory_store_id": { "ref": "SupportFacts" },
        "on": "generations.completed",
        "source_agent_ids": [{ "ref": "SupportAgent" }],
        "model": "<cheap-model>",
        "policy_ids": [{ "ref": "ExtractionGrant" }]
      }
    },

    "BillingExtraction": {
      "type": "memory_rule",
      "properties": {
        "memory_store_id": { "ref": "SupportFacts" },
        "on": "generations.completed",
        "source_agent_ids": [{ "ref": "BillingAgent" }],
        "agent_id": { "ref": "StrictBillingExtractor" },
        "policy_ids": [{ "ref": "ExtractionGrant" }]
      }
    }
  }
}
```

See [Agent with Persistent Memory - Step 11 (Add a memory rule)](/docs/tutorials/memories-agent#step-11--add-a-memory-rule).

## Examples

### Create a memory store

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-memory-store \
  --project-id proj_ABC \
  --name "Customer Preferences" \
  --tags '{"domain": "customer", "system": "crm"}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';
const naturaliEngine = new NaturaliEngineClient({ baseUrl: 'https://api.example.com', token: 'sk_...' });

const { data, error } = await naturaliEngine.memoryStores.createMemoryStore({
  body: {
    project_id: 'proj_ABC',
    name: 'Customer Preferences',
    tags: { domain: 'customer', system: 'crm' },
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/memory-stores \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "project_id": "proj_ABC",
    "name": "Customer Preferences",
    "tags": { "domain": "customer", "system": "crm" }
  }'
```

</TabItem>
</Tabs>

### Write a memory

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-memory \
  --memory-store-id mstore_01 \
  --content "Customer prefers email over phone calls"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.memories.createMemory({
  body: { memory_store_id: 'mstore_01', content: 'Customer prefers email over phone calls' },
});
if (error) throw new Error(JSON.stringify(error));
// data.action is "created", "superseded", or "skipped"
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/memories \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"memory_store_id": "mstore_01", "content": "Customer prefers email over phone calls"}'
```

</TabItem>
</Tabs>
