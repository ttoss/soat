---
description: 'Store documents with per-chunk embedding vectors for semantic search across project content in naturali engine.'
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Documents

The Documents module stores documents with per-chunk embedding vectors for semantic search across project content.

## Overview

A Document is backed by a [File](./files.md) and scoped to a project. Its content is split into **DocumentChunks**, each with its own embedding vector, for cosine-similarity search without an external vector database.

Two creation paths:

- **Plain text** ([`POST /documents`](/docs/api/documents/create-document)): inline content, a single chunk unless `chunk_strategy` splits it. Returns `201 Created`.
- **File ingestion** ([`POST /documents/ingest`](/docs/api/documents/ingest-document)): an uploaded file is parsed and chunked **asynchronously**; see [Async File Ingestion](#async-file-ingestion) and [File Ingestion and Chunking](#file-ingestion-and-chunking).

Ids are prefixed `doc_`; the internal primary key is never returned.

A corpus many agents write into is covered end to end in [Single Source of Truth](../advanced/single-source-of-truth.md).

See the [Permissions Reference](../permissions.md) for the IAM action strings for this module.

## Related Tutorials

- [Agent Builtin Tools and Preset Parameters - Step 4 (Create documents)](/docs/tutorials/agent-builtin-tools#step-4--create-documents)
- [Multi-Agent Sonnet with Nested Agent Calls - Step 4 (Create a shared document)](/docs/tutorials/multi-agent-orchestration#step-4--create-a-shared-document-for-the-poem)
- [Orchestrate a Sonnet - Step 4 (Create the poem document)](/docs/tutorials/orchestrate-a-sonnet#step-4--create-the-poem-document-and-a-fixed-write-tool)
- [Single Source of Truth - Step 4 (A stale write is refused)](/docs/tutorials/single-source-of-truth#step-4--the-second-writer-is-refused-re-reads-and-lands)
- [Single Source of Truth - Step 6 (Withdraw and restore)](/docs/tutorials/single-source-of-truth#step-6--withdraw-the-report-then-bring-it-back)
- [Single Source of Truth - Step 7 (Relate two reports)](/docs/tutorials/single-source-of-truth#step-7--say-what-a-report-was-produced-from)

## Data Model

### Document

| Field            | Type           | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`             | string         | Public identifier prefixed with `doc_`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `file_id`        | string         | ID of the underlying File record                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `project_id`     | string         | ID of the owning project                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `path`           | string \| null | Logical path within the project (e.g. `/reports/q1.txt`). Also used as the resource ID segment in path-based SRNs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `filename`       | string         | Original filename; the leaf of `path` when only `path` is given on create                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `content_type`   | string         | Media type of the source file the document was ingested from (e.g. `application/pdf`). Absent when the underlying file is gone.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `size`           | number         | File size in bytes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `status`         | string         | Ingestion lifecycle state: `pending` → `processing` → `ready` \| `failed`, plus `withdrawn`. Plain-text documents are always `ready`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `version`        | number         | Content version, starting at `1` — see [Versioning](#versioning)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `title`          | string \| null | Human-readable title (auto-set to filename for PDF ingestion)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `metadata`       | object         | Caller-supplied JSON, read by the server only to judge it against the project's [metadata schemas](#metadata-schemas) — see [Tags and metadata](iam.md#tags-and-metadata). Stored as JSON, so the structure written is the structure held; `null` on an update clears it. Key casing is preserved verbatim — unlike other response fields, `metadata` keys are not converted between `snake_case` and `camelCase`. Ingestion progress (`chunk_count`, `total_pages`) and failure info (`error`) live on [`GET /documents/:id/status`](/docs/api/documents/get-document-status) instead — see [Polling Ingestion Status](#polling-ingestion-status). |
| `tags`           | object         | Key-value string tags                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `content`        | string \| null | The document's text exactly as written; for an ingested binary (PDF), the extracted text, each window's overlap counted once — only present in [`GET /documents/:id`](/docs/api/documents/get-document) responses                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `chunk_strategy` | string         | The chunk strategy the document was last (re-)ingested with (`page` \| `whole` \| `size`). Absent when the default (`whole`) was used — the key is omitted rather than sent as `null`.                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `chunk_size`     | number         | Window size in characters used when `chunk_strategy` is `size`. Absent otherwise.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `chunk_overlap`  | number         | Overlap in characters between consecutive windows used when `chunk_strategy` is `size`. Absent otherwise.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `created_at`     | string         | ISO 8601 creation timestamp                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `updated_at`     | string         | ISO 8601 last-updated timestamp                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

### DocumentChunk (internal)

Chunks are not exposed directly; they are used for embedding-based search. `content` on [`GET /documents/:id`](/docs/api/documents/get-document) is the stored text, not the chunks.

| Field         | Type           | Description                                          |
| ------------- | -------------- | ---------------------------------------------------- |
| `chunk_index` | number         | Zero-based position of the chunk within the document |
| `page_number` | number \| null | Source page number (PDF ingestion only)              |
| `content`     | string         | Text of this chunk                                   |
| `embedding`   | vector         | pgvector embedding — stored but never returned       |

### Path Field

`path` defaults to `/<filename>`, or to `/<document_id>.txt` for a document created from inline content with neither a `path` nor a `filename` — a document with no path is reachable only by its id, since a prefix filter is a `LIKE` and never matches null. That document's `filename` is the same leaf, so the key and the download name agree. A create with `path` and no `filename` takes `filename` from the path's leaf: `/reports/q1.txt` gives `q1.txt`.

Paths are absolute (start with `/`) and normalized (`.` resolved); a `..` segment in `path`, `filename` or an ingestion `path_prefix` returns `400 VALIDATION_FAILED`. `project_id + path` is unique. [`PATCH /documents/{document_id}`](/docs/api/documents/update-document) accepts `path` to move a document, and `null` to clear it — a cleared document is reachable by id alone.

A path another file in the project holds is `409 NAME_CONFLICT` on create, on ingest and on a move, the same answer the files API gives. A refused move changes nothing, content included.

### Platform-written documents

A document the platform writes on your behalf — today, each
[conversation](./conversations.md) message — is filed under
[the reserved root](./files.md#the-reserved-system-root) at
`/.system/conversations/{conversation_id}/{document_id}.txt`.

It is read-only: `PATCH`, a path move and a tag write are refused with
`400 RESERVED_PATH`, and the owning module deletes it. A read by `id` returns
it as normal, but a list or a [knowledge search](./knowledge.md) leaves it out
unless the request names a directory inside the root.

Writing your own document under `/.system/` is refused with the same code, and
so is any tag key starting with `system.` — those record which conversation,
actor, agent and role a row came from, and are the platform's to write
(`400 RESERVED_TAG_KEY`). See
[what a turn is stamped with](./conversations.md#what-a-turn-is-stamped-with).

### Listing a Directory

[`GET /api/v1/documents`](/docs/api/documents/list-documents) accepts `path_prefix` to return one directory:

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-documents --project-id proj_ABC --path-prefix /reports/
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.documents.listDocuments({
  query: { project_id: 'proj_ABC', path_prefix: '/reports/' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl "https://api.example.com/api/v1/documents?project_id=proj_ABC&path_prefix=/reports/" \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>

The prefix is a **path boundary, not a substring**: `/reports` matches `/reports/q1.txt`, never `/reports-archive/q1.txt`. `reports`, `/reports` and `/reports/` are the same filter; `%` and `_` are literal. `/` selects the whole project apart from the reserved root, which only a prefix naming it returns. The filter runs in SQL with the policy filter, so pagination stays accurate per group.

## Key Concepts

### Async File Ingestion

The source `file_id` must be a file of the project the document is filed into; a file of another project answers `400 FILE_NOT_FOUND`, the same body as an id that names no file.

[`POST /api/v1/documents/ingest`](/docs/api/documents/ingest-document) returns `202 Accepted` by default; the document is created with `status: pending` and extraction + embedding run in the background. Poll [`GET /api/v1/documents/:id`](/docs/api/documents/get-document) until `status` is `ready` or `failed`.

`?wait=true` blocks until completion and returns `201 Created` with `status: ready` (or `failed`). Both answers carry `chunk_count`, the chunks indexed when the response was built: the final count under `?wait=true`, usually `0` on a `202`. See [Synchronous & Asynchronous Execution](../advanced/sync-and-async.md) for the platform-wide `wait` contract. A file larger than `SYNC_INGESTION_MAX_BYTES` (default 10 MB) is rejected with `413 FILE_TOO_LARGE_FOR_SYNC`; ingest it in background mode instead.

### Ingesting for an end user

[`POST /api/v1/documents/ingest`](/docs/api/documents/ingest-document) and [`POST /api/v1/documents/:id/ingest`](/docs/api/documents/reingest-document) accept `session_id` or `actor_id`. The [converter](./ingestion-rules.md)'s generation or tool call and every chunk embedding are then metered against that end user, as a session's turns are ([End-user attribution](./usage.md#end-user-attribution)):

| Body         | Metered against                                                                                  |
| ------------ | ------------------------------------------------------------------------------------------------ |
| `session_id` | the session and its actor                                                                        |
| `actor_id`   | the actor, no session                                                                            |
| both         | the session and its actor; `actor_id` must be that session's actor, else `400 VALIDATION_FAILED` |
| neither      | no end user                                                                                      |

An id not in the document's project is `400 SESSION_NOT_FOUND` or `400 ACTOR_NOT_FOUND`. The end user is kept across an async converter's callback.

### Tags

Key-value string pairs set at creation or ingestion, or via the tag sub-endpoints, and matched by `iam:ResourceTag/<key>`. [`GET /api/v1/documents`](/docs/api/documents/list-documents) filters by pair with `?tags=key:value` (repeatable, all must match); [Knowledge search](./knowledge.md) applies the same pairs to chunks. See [IAM — Tags](iam.md#tags).

The project's [content-bound tag keys](./projects.md#content-bound-tag-keys) are removed by a write that changes the content, `title`, `path` or `metadata` (moving the backing file included), by a re-ingest, and by a version restore that changes them, unless the write itself sets them.

Which field goes in `tags` and which in `metadata`: [IAM — Choosing a bag](iam.md#choosing-a-bag).

### Pinning a call to a directory

`path_prefix` in the query string pins a write or by-id call to one directory, by the same path-boundary rule as [the listing filter](#listing-a-directory). It is accepted by [`POST /api/v1/documents`](/docs/api/documents/create-document) and every `/documents/{document_id}` route. [`POST /api/v1/documents/ingest`](/docs/api/documents/ingest-document) takes `path_prefix` in its body as the directory it files into, so one value confines everything a caller does with documents:

| Case                                                              | Answer                             |
| ----------------------------------------------------------------- | ---------------------------------- |
| A document outside the pin, by id (including a relation's target) | `404`, as if it did not exist      |
| A create or `PATCH` that would file the document outside it       | `400 DOCUMENT_PATH_OUTSIDE_PREFIX` |
| A create with no path, whose default lands at the root            | `400 DOCUMENT_PATH_OUTSIDE_PREFIX` |
| No `path_prefix`                                                  | unpinned                           |

A [builtin tool](./tools.md) presetting `path_prefix` confines an agent to that directory: the model cannot choose a path outside it, nor a wider prefix, and `ingest-document` files into it.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-document --path-prefix /people/actor_V1StGXR8Z5jdHi6B/ \
  --project-id proj_ABC --path /people/actor_V1StGXR8Z5jdHi6B/notes.txt --content "..."
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.documents.createDocument({
  query: { path_prefix: '/people/actor_V1StGXR8Z5jdHi6B/' },
  body: {
    project_id: 'proj_ABC',
    path: '/people/actor_V1StGXR8Z5jdHi6B/notes.txt',
    content: '...',
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST "https://api.example.com/api/v1/documents?path_prefix=/people/actor_V1StGXR8Z5jdHi6B/" \
  -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
  -d '{"project_id":"proj_ABC","path":"/people/actor_V1StGXR8Z5jdHi6B/notes.txt","content":"..."}'
```

</TabItem>
</Tabs>

### Polling Ingestion Status

[`GET /documents/:id`](/docs/api/documents/get-document) returns the full chunk content, which can be megabytes. [`GET /api/v1/documents/:id/status`](/docs/api/documents/get-document-status) returns only the lifecycle fields:

```json
{
  "id": "doc_V1StGXR8Z5jdHi6B",
  "status": "processing",
  "chunk_count": 7,
  "total_chunks": 12,
  "total_pages": 12,
  "progress": 58,
  "error": null
}
```

Field semantics (they change with `status`):

| Field          | Meaning                                                                                                                                                                                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status`       | `pending` → `processing` → `ready` \| `failed`                                                                                                                                                                                                          |
| `chunk_count`  | Chunks **currently indexed** — a live count. It is `0` while `pending`, grows during `processing`, and equals the final total once `ready`.                                                                                                             |
| `total_chunks` | Planned total number of chunks, known once chunking begins (`null` until then). The denominator for `progress`. Equals `chunk_count` once `ready`, for a document created from content as for an ingested file.                                         |
| `total_pages`  | Source pages extracted. `null` until extraction has run (i.e. until `ready`/`failed`); `null` is not the same as zero pages.                                                                                                                            |
| `progress`     | Percentage `chunk_count / total_chunks`. `0` while `pending`, climbs while `processing` (capped at `99`), `100` when `ready`, `null` when `failed` or not yet computable.                                                                               |
| `error`        | Why the ingestion failed, as a [recorded failure](/docs/api#recorded-failures) `{ code, message, meta? }` — `code` is for example `FILE_PARSE_FAILED`, `INGESTION_TIMEOUT` or `INGESTION_FAILED`. Only set when `status` is `failed`; otherwise `null`. |

### Ingestion Events

Every path that settles an ingestion (pipeline, async converter callback, stall
sweeper) emits a terminal event on the project event bus, deliverable through a
[webhook](./webhooks.md):

| Event                     | Emitted when                                                      | Extra `data` field                                                                                       |
| ------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `documents.ingested`      | The document reached `status: ready` and its chunks are queryable | `chunk_count` — the final number of chunks indexed                                                       |
| `documents.ingest_failed` | The ingestion settled in `status: failed`                         | `error` — the same object [`GET /documents/:id/status`](/docs/api/documents/get-document-status) reports |

Both carry the document in `data` in REST shape. A re-ingest emits a fresh event
each time it settles; a document stuck in `processing` emits nothing until the
stall sweeper fails it (see [Stuck Ingestion Recovery](#stuck-ingestion-recovery)).

### Stuck Ingestion Recovery

A document left in `processing` (or `pending`) by a dead worker is **self-recovered**: when read via [`GET /documents/:id`](/docs/api/documents/get-document) or [`GET /documents/:id/status`](/docs/api/documents/get-document-status) after no progress for `INGESTION_STALL_TIMEOUT_MS` (default 5 minutes), it transitions to `failed` with `error.code` `INGESTION_TIMEOUT`. Re-process it with the re-ingest endpoint below.

### Re-ingesting a Document

[`POST /api/v1/documents/:id/ingest`](/docs/api/documents/reingest-document) re-runs ingestion against the stored source file: chunks are discarded and the document reset to `status: pending`. Use it to recover a failed document or re-chunk with a different `chunk_strategy`. It accepts the same `chunk_strategy` / `chunk_size` / `chunk_overlap` fields and `?wait=` toggle as [`POST /documents/ingest`](/docs/api/documents/ingest-document), returning `202` (default) or `201` (`?wait=true`).

**Lifecycle states:**

| Status       | Meaning                                                                                                                                   |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `pending`    | Enqueued; background worker has not started yet                                                                                           |
| `processing` | Actively extracting pages, chunking, and generating embeddings                                                                            |
| `ready`      | Fully indexed; content and chunk embeddings are available for search                                                                      |
| `failed`     | Processing encountered an error. The `error` field on [`GET /documents/:id/status`](/docs/api/documents/get-document-status) describes it |
| `withdrawn`  | Taken out of listings and knowledge search, with its chunks dropped — see [Withdrawal](#withdrawal)                                       |

`error.code` values: `FILE_PARSE_FAILED` (no extractable text and no matching converter rule), `FILE_NOT_FOUND`, `INGESTION_TIMEOUT` (see [Stuck Ingestion Recovery](#stuck-ingestion-recovery)), `INGESTION_FAILED` (any other failure, its message kept); with an [Ingestion Rule](./ingestion-rules.md), also `CONVERTER_FAILED`, `CONVERTER_OUTPUT_INVALID`, and `CONVERSION_TIMEOUT`.

Embedding concurrency is bounded (default 5 simultaneous requests).

### Versioning

A document's content and annotations are versioned by the same append-only archive as [agent versions](./agents.md#versioning-and-staged-rollout). Version 1 is written on create; every write that **changes** the content, `title`, `path`, `metadata`, `tags` or chunk configuration increments `version` and archives the state it replaced. Re-writing the state the document already holds archives nothing, so two version numbers never denote the same content — which is what lets a run cite a version to say what it read. A [knowledge search](./knowledge.md) result carries the `document_version` its chunk belongs to, and a generation records it for every chunk its agent's retrieval injected ([`retrieval`](./generations.md#what-retrieval-served)).

A write may name the version it is changing (`expected_version`, or an `If-Match` header) and is refused with `409 VERSION_CONFLICT` when the document has moved on — see [Concurrent Writes](../advanced/concurrent-writes.md). A refused write leaves the document exactly as it was — stored text, search chunks and path — and so does the loser of two concurrent writes that read the same version.

| Operation                   | Endpoint                                                                                                          |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| List versions, newest first | [`GET /api/v1/documents/{document_id}/versions`](/docs/api/documents/list-document-versions)                      |
| Fetch one version           | [`GET /api/v1/documents/{document_id}/versions/{version}`](/docs/api/documents/get-document-version)              |
| Roll back to a version      | [`POST /api/v1/documents/{document_id}/versions/{version}/restore`](/docs/api/documents/restore-document-version) |

**Restore appends.** Restoring v1 of a document at v2 writes v1's content as **v3**, so a run citing v2 still resolves. It runs through the ordinary update path, so the content is re-chunked and re-embedded; restoring the state the document already holds is a no-op.

A snapshot is the whole state, not a diff. What a restore has to reproduce is what a run read, which is a read _by version_, and a diff chain would have to be replayed to answer that.

### Withdrawal

[`POST /api/v1/documents/{document_id}/withdraw`](/docs/api/documents/withdraw-document) takes a document out of every default read while keeping its history. The withdrawal is archived as a **tombstone version** carrying no content, so one mechanism answers what a document holds now and there is no second lifecycle flag for a reader to miss.

- It leaves [`GET /api/v1/documents`](/docs/api/documents/list-documents); `?include_withdrawn=true` shows it again.
- Its chunks are **dropped from the index**, so it leaves knowledge search entirely. A withdrawn document therefore costs a live search nothing, and `include_withdrawn` has no meaning there.
- It stays readable by id, which is what makes its history readable and its restore possible.
- Withdrawing an already-withdrawn document is `409 DOCUMENT_ALREADY_WITHDRAWN`.

Restoring any content version brings it back: the content is re-chunked, the document returns to listings and search, and a `documents.restored` event fires. Restoring the tombstone itself is `400` — it holds no content, so restore the version before it.

Withdrawal does not apply under `/.system/`: a [platform-written document](#platform-written-documents) keeps the owning module's lifecycle. `DELETE` stays what it is — permanent, and it removes the backing file.

### Metadata schemas

A project may declare what a document's `metadata` must satisfy under a path prefix, so a corpus many writers share reads as structured data rather than as whatever each writer happened to attach. The declaration is a [metadata schema](./metadata-schemas.md):

```json
POST /api/v1/metadata-schemas
{
  "project_id": "proj_abc",
  "resource_type": "document",
  "path_prefix": "/reports",
  "schema": {
    "type": "object",
    "required": ["quarter"],
    "properties": {
      "quarter": { "type": "string", "enum": ["Q1", "Q2", "Q3", "Q4"] },
      "owner": { "type": "string" }
    }
  }
}
```

A write that stores metadata violating the declaration in force is refused with `400 VALIDATION_FAILED`, and `error.meta` names the `metadata_schema_id`, the `resource_type` and the `path_prefix` that refused it. Every door is judged the same way — [`POST /api/v1/documents`](/docs/api/documents/create-document), [`PATCH /api/v1/documents/{document_id}`](/docs/api/documents/update-document), a `document` resource in a [formation](./formations.md), and a [restore](#versioning), which is a write like any other and can be refused by a declaration written after the version it restores.

- **A prefix is a path boundary.** `/reports` governs `/reports/q1.txt` and never `/reports-archive/q1.txt`.
- **The longest matching prefix decides**, and it decides alone: a nested prefix replaces the outer rule rather than adding to it, which is what lets one corner of a corpus be different.
- **No bag is an empty bag.** A create that omits `metadata` is judged as `{}`, so a `required` field refuses it, exactly as the dry run below reports. Clearing metadata with `"metadata": null` is judged the same way. [`POST /api/v1/documents/ingest`](/docs/api/documents/ingest-document) carries no bag: the document it files is judged when metadata is first written to it.
- **A move is a write.** Repathing a document into a prefix whose schema its metadata — or its lack of any — does not satisfy is refused; a write that touches neither `path` nor `metadata` is not re-judged, so tightening a schema does not freeze the documents already stored.
- **The reserved root cannot be governed.** A `/.system` prefix is refused at declaration — a [platform-written document](#platform-written-documents) carries no caller metadata.

[`POST /api/v1/metadata-schemas/validate`](/docs/api/metadata-schemas/validate-metadata) answers what a write would be told without writing, which is what a batch import wants before it starts.

### Relations

A document can say what it is to another document: [`POST /api/v1/documents/{document_id}/relations`](/docs/api/documents/create-document-relation) asserts a typed edge, and [`GET /api/v1/documents/{document_id}/relations`](/docs/api/documents/list-document-relations) pages the edges that document asserts.

| Type           | What the asserting document claims      |
| -------------- | --------------------------------------- |
| `derived_from` | It was produced from the other document |
| `supersedes`   | It replaces the other document          |
| `cites`        | It refers to the other document         |

The kinds are a declared set, not free text: a corpus many agents write into is read by consumers that act on an edge, and `derived-from`, `derivedFrom` and `derived from` are three edges to a reader and one to whoever typed them.

- **An edge is owned by the document it leaves.** Asserting one is a write of that document (`documents:UpdateDocument`) and leaves the other untouched, so an agent can record what its own report derives from without making another report claim anything.
- **Both documents live in one project.** An edge that left the project would be visible from one end and invisible from the other, since every surface that reads it is project-scoped.
- **Asserting the same edge twice is `409`.** An edge is a fact; the second assertion is the same fact.
- **`?related_to=doc_…` finds neighbours on either side** — what a document points at, and what points at it. A document with no relations narrows the listing to nothing.
- [`GET /api/v1/documents/{document_id}/relations`](/docs/api/documents/list-document-relations) lists the edges a document asserts, oldest first, in the [list envelope](../api/index.md#pagination) (`limit` default 50, max 100). A single-document read carries no edges.
- [`DELETE /api/v1/documents/{document_id}/relations/{relation_id}`](/docs/api/documents/delete-document-relation) retracts an edge; both documents stay as they are.

### NDJSON export

[`GET /api/v1/documents/export`](/docs/api/documents/export-documents) streams a project's documents as newline-delimited JSON, oldest first, one document object per line — the corpus as a file, for archiving it or moving it into another system.

- `project_id` names the project, or a [project-bound credential](./projects.md#project-selection) implies its own; `path_prefix` narrows it exactly as it narrows the listing.
- The rows are the rows [`GET /api/v1/documents`](/docs/api/documents/list-documents) returns for the same caller: a policy that hides a document hides it here, and withdrawn documents and the reserved `/.system/` root are left out.
- The response streams and pages internally, so a project's size is not the request's size.
- Authorized by `documents:ExportDocuments`, separate from `documents:ListDocuments`.

The export is not an MCP tool (an unbounded stream has no JSON projection); tools use the paged `list-documents`.

### Metadata filters

[`GET /api/v1/documents`](/docs/api/documents/list-documents) narrows by the bag with `?metadata=`, a JSON object url-encoded into one parameter. [Knowledge search](./knowledge.md) reads the same object in its request body, and [`GET /api/v1/tasks`](/docs/api/tasks/list-tasks) the same parameter, so a filter written for one holds for the others.

```
?metadata={"quarter":"Q1","revision":{"gte":3,"lt":11},"status":{"in":["draft","final"]}}
```

| Form                                                         | Meaning                                                                                                         |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `"field": value`                                             | The bag holds that field with exactly that value                                                                |
| `{ "in": [...] }`                                            | Any one of the listed values                                                                                    |
| `{ "gt": v }`, `{ "gte": v }`, `{ "lt": v }`, `{ "lte": v }` | Ordering; bounds on one field combine                                                                           |
| `{ "prefix": "text" }`                                       | A string starting with `text`, read literally (`%` and `_` are characters, not wildcards); combines with bounds |

- **The match is exact.** `{"revision": 3}` and `{"revision": "3"}` are different filters, which is why the filter travels as JSON rather than as `key:value` pairs.
- **Ordering compares by the operand's type.** `gt`/`gte`/`lt`/`lte` order the field against the value given: a number orders numerically, a string lexicographically. Any field, any scope. An operand with no ordering — a boolean, `null`, a list, an object — is `400 VALIDATION_FAILED` with `error.meta.field` naming it.
- **A prefix matches only text.** Its operand must be a string, or the filter is `400 VALIDATION_FAILED`; a field holding a number or a boolean is left out, never converted.
- **A range never matches another type.** A document whose field holds text is not below every number; it is not comparable, so it is left out of both directions rather than failing the query.
- **A filter narrows what the caller may already see.** It is applied on top of the [IAM](./iam.md) policy, never instead of it.

### File Ingestion and Chunking

[`POST /api/v1/documents/ingest`](/docs/api/documents/ingest-document) ingests a file uploaded via [`POST /api/v1/files/upload`](/docs/api/files/upload-file). Format is detected from `content_type`:

| Content type                    | How the source text is extracted                                                                                                                                                                               |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `application/pdf`               | Parsed page-by-page; blank pages are dropped. If no text is extracted (e.g. a scanned PDF), ingestion falls back to a converter tool when an [Ingestion Rule](./ingestion-rules.md) matches `application/pdf`. |
| `text/plain`                    | Read as a single source page                                                                                                                                                                                   |
| `text/markdown`                 | Read as a single source page                                                                                                                                                                                   |
| other (`image/*`, `audio/*`, …) | Converted to text by the tool named in the matching [Ingestion Rule](./ingestion-rules.md), then chunked normally                                                                                              |

A content type with no built-in extractor and no matching [Ingestion Rule](./ingestion-rules.md) is rejected with `UNSUPPORTED_FILE_TYPE` (`400`).

Ingestion produces text for retrieval. For a model to read the original file (an image as an image, audio as audio), send it as a [`file` part](./agents.md#file-parts) of a generation instead.

`file_id` is unique across documents; ingesting an already-ingested file returns `409 FILE_ALREADY_INGESTED`. A file with a [lifetime](./files.md#lifetime) is never ingested: `409 FILE_NOT_INGESTIBLE`. Use [Re-ingesting a Document](#re-ingesting-a-document) to re-chunk or recover it; upload a new copy to ingest the same source under another path.

Extracted text is split by `chunk_strategy`:

- **`chunk_strategy: page`** (default): one chunk per source page with `page_number` set (PDF only; non-paged sources yield one chunk).
- **`chunk_strategy: whole`**: a single chunk, source text joined by newlines.
- **`chunk_strategy: size`**: fixed-size character windows with overlap, `chunk_size` (default `1000`) and `chunk_overlap` (default `200`). Page attribution is dropped.

[`POST /api/v1/documents`](/docs/api/documents/create-document) accepts the same options with default strategy `whole`.

Embeddings are computed concurrently across chunks; an embedding failure is non-fatal and the chunk is stored without a vector. `chunk_count` on [`GET /documents/:id/status`](/docs/api/documents/get-document-status) can differ from `total_pages`: `whole` gives `1`, `size` depends on text length.

The last-used `chunk_strategy` / `chunk_size` / `chunk_overlap` are persisted on the document, so a [Formation](./formations.md) `document` resource re-plan converges to a no-op. Changing a formation document's `chunk_strategy` re-chunks the stored text on the next `update-formation`.

### Path-Based SRNs

Policies can target documents by `path`; the server evaluates **both** the id-based and path-based SRN. Worked example: [Agent Builtin Tools and Preset Parameters — Step 4 (Create documents)](/docs/tutorials/agent-builtin-tools#step-4--create-documents):

| SRN form                                     | Matches                                      |
| -------------------------------------------- | -------------------------------------------- |
| `srn:project/proj_ABC/document/doc_XYZ`      | Specific document by ID                      |
| `srn:project/proj_ABC/path/reports/q1.txt`   | Document at the exact path `/reports/q1.txt` |
| `srn:project/proj_ABC/path/reports/*`        | All documents under `/reports/`              |
| `srn:project/proj_ABC/path/reports/*.pdf`    | PDFs directly in `/reports/`                 |
| `srn:project/proj_ABC/path/reports/**/*.pdf` | PDFs at any depth under `/reports/`          |
| `srn:project/proj_ABC/document`              | All documents in the project (id wildcard)   |
| `*`                                          | All resources in the project                 |

Globs, `**`, encoded segments and `iam:ResourceType` on a path follow [IAM — Pattern Matching](./iam.md#pattern-matching). A write is checked on the document collection and the path it writes: a grant on `srn:project/proj_ABC/path/reports/*` admits writes under `/reports/` and refuses the rest, and a grant on `srn:project/proj_ABC/document` admits a write anywhere.

| Write                                                                                                                                                                    | Checked on                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| [`POST /documents`](/docs/api/documents/create-document) (`documents:CreateDocument`)                                                                                    | `path`, else `/` + `filename`; neither: `srn:project/proj_ABC/document`                                                |
| [`POST /documents/ingest`](/docs/api/documents/ingest-document) (`documents:IngestDocument`)                                                                             | `path_prefix` + `/` + the source file's `filename`; a source file that does not exist: `srn:project/proj_ABC/document` |
| [`PATCH /documents/{document_id}`](/docs/api/documents/update-document) with `path` (`documents:UpdateDocument`)                                                         | the document, and the destination `path`; `null`: `srn:project/proj_ABC/document`                                      |
| [`POST /documents/{document_id}/versions/{version}/restore`](/docs/api/documents/restore-document-version) (`documents:RestoreDocumentVersion`)                          | the document, and the restored version's `path`; none: `srn:project/proj_ABC/document`                                 |
| A `document` resource in a [formation](./formations.md#a-formation-only-does-what-the-caller-could-do-directly) (`documents:CreateDocument`, `documents:UpdateDocument`) | as the create and move above, on the declared `path`                                                                   |

A path the server refuses to read (a `..` segment, the reserved root) is checked on `srn:project/proj_ABC/document` before it is refused.

List and search apply policy filters in SQL, so pagination counts are accurate. SRN syntax: [IAM Reference](iam.md).

### Project ID Resolution

`project_id` is optional; when omitted, accessible projects are resolved from the caller's policies (an API key is scoped to its project). A supplied `project_id` the policies do not grant returns `403 Forbidden`. See [IAM — Authorization Model](iam.md#authorization-model).

## Configuration

| Environment Variable         | Required | Description                                                                                                                                                   |
| ---------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FILES_STORAGE_DIR`          | Yes      | Directory where `.txt` files are written (shared with Files)                                                                                                  |
| `EMBEDDING_PROVIDER`         | Yes      | Embedding backend: `ollama`, `openai`, or `bedrock`                                                                                                           |
| `EMBEDDING_MODEL`            | Yes      | Model name, e.g. `qwen3-embedding:0.6b`                                                                                                                       |
| `EMBEDDING_DIMENSIONS`       | Yes      | Vector dimensions — must match the model output, e.g. `1024`, and be at most `2000`                                                                           |
| `OLLAMA_BASE_URL`            | No       | Ollama server URL, defaults to `http://localhost:11434`                                                                                                       |
| `SYNC_INGESTION_MAX_BYTES`   | No       | Max file size (bytes) allowed for synchronous ingestion (`?wait=true`). Larger files return `413`. Defaults to `10485760` (10 MB).                            |
| `INGESTION_STALL_TIMEOUT_MS` | No       | How long (ms) a document may stay in `pending`/`processing` with no progress before it is auto-failed with `INGESTION_TIMEOUT`. Defaults to `300000` (5 min). |

Ollama setup: `ollama pull qwen3-embedding:0.6b`, then set `EMBEDDING_PROVIDER=ollama`, `EMBEDDING_MODEL=qwen3-embedding:0.6b`, `EMBEDDING_DIMENSIONS=1024`, and (if not local) `OLLAMA_BASE_URL`.

## Examples

### Create a document

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-document \
  --project-id proj_ABC \
  --filename q1-report.txt \
  --path /reports/q1-report.txt \
  --content "Q1 revenue was \$1.2M..."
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

const { data, error } = await naturaliEngine.documents.createDocument({
  body: {
    project_id: 'proj_ABC',
    filename: 'q1-report.txt',
    path: '/reports/q1-report.txt',
    content: 'Q1 revenue was $1.2M...',
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/documents \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "project_id": "proj_ABC",
    "filename": "q1-report.txt",
    "path": "/reports/q1-report.txt",
    "content": "Q1 revenue was $1.2M..."
  }'
```

</TabItem>
</Tabs>

### Ingest a file

Upload via [`POST /api/v1/files/upload`](/docs/api/files/upload-file), then call [`POST /api/v1/documents/ingest`](/docs/api/documents/ingest-document) with the returned `file_id`. Works for PDFs and `text/*` files alike.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
# Step 1: upload the file (PDF, .txt, or .md). The CLI sends the bytes
# base64-encoded; for a large file, use the presigned-token flow instead
# (see the Files module).
FILE_ID=$(naturali-engine upload-file-base64 \
  --project-id proj_ABC \
  --content "$(base64 -w0 ./report.pdf)" \
  --filename report.pdf \
  --content-type application/pdf | jq -r '.id')

# Step 2: ingest — one chunk per page (default)
naturali-engine ingest-document \
  --project-id proj_ABC \
  --file-id "$FILE_ID" \
  --path-prefix /reports/
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';
const naturaliEngine = new NaturaliEngineClient({
  baseUrl: 'https://api.example.com',
  token: 'sk_...',
});

// Step 1: upload the file
const formData = new FormData();
formData.append('file', pdfBlob, 'report.pdf');
formData.append('project_id', 'proj_ABC');
const { data: file, error: uploadErr } = await naturaliEngine.files.uploadFile({
  body: formData,
});
if (uploadErr) throw new Error(JSON.stringify(uploadErr));

// Step 2: ingest (returns 202 immediately)
const { data, error } = await naturaliEngine.documents.ingestDocument({
  body: {
    file_id: file.id,
    project_id: 'proj_ABC',
    path_prefix: '/reports/',
  },
});
if (error) throw new Error(JSON.stringify(error));
console.log(`Enqueued document ${data.id}, status=${data.status}`);

// Step 3: poll the lightweight status endpoint until ready
let status = data;
while (status.status === 'pending' || status.status === 'processing') {
  await new Promise((r) => setTimeout(r, 500));
  const { data: polled } = await naturaliEngine.documents.getDocumentStatus({
    path: { document_id: data.id },
  });
  status = polled!;
}
if (status.status === 'failed') {
  throw new Error(`Ingestion failed: ${status.error ?? 'unknown'}`);
}
console.log(`Ready — ${status.chunk_count} chunks`);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
# Step 1: upload the file
FILE_ID=$(curl -sX POST https://api.example.com/api/v1/files/upload \
  -H "Authorization: Bearer <token>" \
  -F "file=@report.pdf" \
  -F "project_id=proj_ABC" | jq -r '.id')

# Step 2: ingest
curl -X POST https://api.example.com/api/v1/documents/ingest \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d "{
    \"project_id\": \"proj_ABC\",
    \"file_id\": \"$FILE_ID\",
    \"path_prefix\": \"/reports/\"
  }"
```

</TabItem>
</Tabs>

### Filter a listing by metadata

[`GET /api/v1/documents`](/docs/api/documents/list-documents) takes the filter as one url-encoded JSON object. Ordering operators need the field's type, so `project_id` names the project whose [metadata schemas](./metadata-schemas.md) declare it.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-documents \
  --project-id proj_V1StGXR8Z5jdHi6B \
  --metadata '{"quarter":"Q1","revision":{"gte":3}}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data } = await naturaliEngine.documents.listDocuments({
  query: {
    project_id: 'proj_V1StGXR8Z5jdHi6B',
    metadata: JSON.stringify({ quarter: 'Q1', revision: { gte: 3 } }),
  },
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -G "$NATURALI_ENGINE_BASE_URL/api/v1/documents" \
  -H "Authorization: Bearer $NATURALI_ENGINE_TOKEN" \
  --data-urlencode "project_id=proj_V1StGXR8Z5jdHi6B" \
  --data-urlencode 'metadata={"quarter":"Q1","revision":{"gte":3}}'
```

</TabItem>
</Tabs>
