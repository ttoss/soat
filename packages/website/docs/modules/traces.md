---
description: "Traces record the full execution history of agent generations — every reasoning step and tool call."
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Traces

Traces record the full execution history of agent generations, including every reasoning step and tool call.

## Overview

Every agent generation records a trace: the model's steps, tool invocations, inputs, outputs and errors. Each step is stored as its own JSON file in the project's file storage, and the trace row in the database indexes them. Parent-child links reconstruct a multi-agent run's tree; see the [Trace Ancestry Model](#trace-ancestry-model).

> See the [Permissions Reference](../permissions.md) for the IAM action strings for this module.

## Related Tutorials

- [Debug Session, Generation, and Trace History - Step 5 (Inspect traces for each generation)](/docs/tutorials/debug-session-generation-trace-history#step-5---inspect-traces-for-each-generation)
- [Multi-Agent Sonnet with Nested Agent Calls - Step 12 (Inspect the trace tree)](/docs/tutorials/multi-agent-orchestration#step-12--inspect-the-trace-tree)
- [Deploy a Multi-Agent App with Agent Formation - Step 9 (Inspect the trace tree)](/docs/tutorials/formations#step-9--inspect-the-trace-tree)
- [Data Retention and Zero-Retention - Step 4 (Purge the trace on request)](/docs/tutorials/data-retention-and-zero-retention#step-4--purge-the-trace-on-request)

## Data Model

| Field             | Type           | Description                                                                            |
| ----------------- | -------------- | -------------------------------------------------------------------------------------- |
| `id`              | string         | Public identifier for the trace                                                        |
| `project_id`      | string         | Project the trace belongs to                                                           |
| `agent_id`        | string         | Agent that produced the trace                                                          |
| `file_id`         | string \| null | ID of a single file holding the trace's steps as one JSON array, when it has one; `null` when each step is its own file ([Step Storage](#step-storage)) |
| `step_count`      | number         | Number of reasoning steps recorded, across every generation grouped under the trace    |
| `parent_trace_id` | string \| null | ID of the immediate parent trace; `null` when this trace is itself the root            |
| `root_trace_id`   | string \| null | ID of the root trace in a multi-agent call tree; `null` when this trace is itself the root |
| `error`           | object \| null | Why a generation in this trace failed, as a [recorded failure](/docs/api#recorded-failures) `{ code, message, meta? }`; `null` otherwise |
| `content_redacted_at` | string \| null | When the trace's content was purged; `null` while content is intact                |
| `content_redacted_by_principal_type` | string \| null | [Principal](./audit-log.md#principals) that purged the content: `user`, `api_key`, or `system` |
| `content_redacted_by_principal_id` | string \| null | Public ID of that principal — the key's own id for API-key auth     |
| `content_redacted_by_acts_for` | object \| null | `{ type, id }` that principal [acts for](./audit-log.md#acting-for-a-principal); `null` when none |
| `created_at`      | string         | ISO 8601 creation timestamp                                                            |

## Key Concepts

### Generation Failures

When a generation fails (e.g. a provider error), the structured error is recorded on the trace's `error` field and on the generation record, distinguishing failed runs from not-yet-started ones. The steps the turn completed before failing are kept, so a turn whose final answer fails `output_schema` still shows the tool calls it made; a failure before the first step leaves `step_count: 0`.

### Step Storage

Each step is written as it ends, as its own file at `/.system/traces/{trace_id}/{generation_id}/{index}.json` (`index` zero-padded to six digits, counted across the turn, so a resumed turn continues after the steps it spent before the pause). List them with [`GET /files?path_prefix=/.system/traces/{trace_id}/`](/docs/api/files/list-files) and download each through the Files API. A running generation's steps are readable before it settles.

- A write never reads or rewrites another file, so generations sharing a `trace_id` cannot lose each other's steps, on one server or several.
- A provider call retried without tools replaces the abandoned attempt's steps.
- Every write checks the [content mode](#zero-retention-mode) and both redaction markers first; a step ending after a [purge](#content-purge) writes nothing.
- Beside the steps, `system.json` holds what the turn added to its agent's instructions (how to cite, which tools are unavailable), for the generation's [transcript](./generations.md); a turn that added nothing has none. It is content, written, purged and deleted with the steps.

`Error` instances are serialized to plain objects (`message`, `name`, enumerable properties). Each step's `model` and `response.modelId` are dropped: they carry the provider's own model id, not the generation's `model`.

### Reading a Turn Back

A step file is in the `ai` package's own shape. The generation's transcript is an
ordered projection of the same steps into a stable schema:

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine get-generation-transcript --generation_id gen_abc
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

A transcript is scoped to one **turn** (a trace can hold several generations; `status`,
`stop_reason` and `agent_version` are generation fields) and reads back only its own
generation's segment. See [Generations → Transcript](./generations.md#transcript).

### Grouping Generations Under One Trace

[`POST /agents/{agent_id}/generate`](/docs/api/agents/create-agent-generation) accepts a `trace_id`; an existing one groups the new generation with the earlier ones. Use it when several turns are one logical run rather than nested calls.

- **Each grouped generation's steps are its own files**, under `/.system/traces/{trace_id}/{generation_id}/`; the trace's steps are their concatenation.
- **`step_count` counts them all**; each generation's [transcript](./generations.md#transcript) counts its own.
- **Sub-agent calls are not grouping**; they get their own trace linked through `parent_trace_id` / `root_trace_id` (see [Trace Ancestry Model](#trace-ancestry-model)).

Read one grouped turn via its [transcript](#reading-a-turn-back).

### Traces of One Actor

[`GET /api/v1/traces?actor_id=`](/docs/api/traces/list-traces) lists the traces with a generation that [actor](./actors.md) started. A sub-agent's generation runs for its parent's actor, so its own trace is listed too. An actor that does not exist in scope yields an empty page.

### Debugging Joins (Trace, Generation, Session)

Generation responses carry `generation_id` + `trace_id`; [`GET /generations?trace_id=`](/docs/api/generations/list-generations) lists a trace's generations. Traces do **not** include `session_id`; capture (`session_id`, `generation_id`, `trace_id`) from generation responses to correlate both ways. See [Debug Session, Generation, and Trace History - Step 5](/docs/tutorials/debug-session-generation-trace-history#step-5---inspect-traces-for-each-generation).

### Content Purge

[`DELETE /traces/{trace_id}/content`](/docs/api/traces/purge-trace-content) deletes the trace's step files **from storage** and clears the content columns. Requires `traces:PurgeTraceContent`.

- **The row survives as a skeleton**: `content_redacted_at`, ids, timestamps and `step_count` remain. Reads return the skeleton, never a 404.
- **The bytes are deleted.** Row changes commit, then storage objects are deleted; a failed object delete is logged for reconciliation, not rolled back.
- **It cascades** to every descendant trace and their generations.

Idempotent: re-purging leaves the original `content_redacted_at` untouched. The usage and audit ledger is untouched: each cascaded generation keeps `action_id`, `trigger_id`, `orchestration_run_id`, `node_id`, `agent_version`, `routing`, status and timestamps. Per-generation operation: [Generations](./generations.md#content-purge).

### Retention Policy

`trace_content_retention_days` on a [project](./projects.md) makes a daily sweep content-purge every trace older than the window. The sweep also runs once at server startup.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine update-project --project_id proj_abc --trace_content_retention_days 90
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.projects.updateProject({
  path: { project_id: 'proj_abc' },
  body: { trace_content_retention_days: 90 },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X PATCH https://api.example.com/api/v1/projects/proj_abc \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{ "trace_content_retention_days": 90 }'
```

</TabItem>
</Tabs>

- **Opt-in.** `null` (default) disables retention; clear with `--trace_content_retention_days null`.
- **Same purge path** as [`DELETE /traces/{id}/content`](/docs/api/traces/purge-trace-content): cascade, byte deletion, `content_redacted_at`, audit entries and `traces.content_purged` events.
- **Scoped to the project, not the agent**, so a window cannot conflict across a nested call.
- **A run is purged as a unit.** The sweep selects root traces; a root crossing the window takes its subtree.
- **Auditable.** Stamped `content_redacted_by_principal_type: "system"`, `content_redacted_by_principal_id: "retention_sweep"`.

Already-redacted traces are excluded from the due set.

### Zero-Retention Mode

Zero-retention never writes content. Set `trace_content_mode` to `none` on a [project](./projects.md) (every agent in it) or a single [agent](./agents.md#zero-retention):

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine update-project --project_id proj_abc --trace_content_mode none   # whole project
naturali-engine patch-agent --agent_id agent_xyz --trace_content_mode none          # one agent
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
// whole project
const project = await naturaliEngine.projects.updateProject({
  path: { project_id: 'proj_abc' },
  body: { trace_content_mode: 'none' },
});
if (project.error) throw new Error(JSON.stringify(project.error));

// one agent
const { data, error } = await naturaliEngine.agents.patchAgent({
  path: { agent_id: 'agent_xyz' },
  body: { trace_content_mode: 'none' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
# whole project
curl -X PATCH https://api.example.com/api/v1/projects/proj_abc \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{ "trace_content_mode": "none" }'

# one agent
curl -X PATCH https://api.example.com/api/v1/agents/agent_xyz \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{ "trace_content_mode": "none" }'
```

</TabItem>
</Tabs>

**The project is a floor; the agent may only tighten**: `full` under a `none` project is refused with `400`. An agent's `null` (default) inherits the project.

What is **not written** is exactly the field set a [content purge](#content-purge) clears:

| Record | Not written |
| --- | --- |
| Trace | the step files (no `File` row, no bytes), `error` |
| Generation | `metadata`, `error`, `extraction`, `pending_state`, `input_messages` |

The skeleton is still written: ids, timestamps, `status`, `stop_reason`, `step_count`, and every usage-attribution column, so metering, cost, quotas and audit are unchanged. Rows carry `content_redacted_at` with `content_redacted_by_principal_id: "zero_retention"`.

**Trade-off:** `pending_state` (the message history of a generation paused on a client tool) is content and is not persisted, so **a generation paused across a server restart cannot be recovered**. If that matters, use [retention](#retention-policy) instead.

### Who may act on a trace

Every route that acts on one trace is authorized against **that trace's** SRN,
`srn:project/<project_id>/trace/<trace_id>`, not against the project. A policy may therefore name the traces it
covers:

```json
{
  "statement": [
    {
      "effect": "Allow",
      "action": ["traces:GetTrace", "traces:GetTraceTree"],
      "resource": ["srn:project/proj_V1StGXR8Z5jdHi6B/trace/trace_V1StGXR8Z5jdHi6B"]
    }
  ]
}
```

Refusals keep the shapes [IAM](./iam.md#what-a-denial-looks-like) defines: a read the caller may not perform, and sees through no other read it holds, is `404` (a trace it may not see does not announce itself), a write is `403`. A resource outside a scoped credential's project is `404` to it on every route, and `403 API_KEY_PROJECT_SCOPE` only answers a request that names another project. A write on a resource in a project none of the caller's policies name is `404` too — the same answer their read would get, so a refusal never confirms existence across a tenant boundary.

Listing traces stays project-scoped: [`GET /api/v1/traces`](/docs/api/traces/list-traces) asks whether the caller may list traces in a project at all, so a policy that names individual traces grants no listing.

## Configuration

The retention sweep's schedule (the per-project window is a project field):

| Environment Variable | Required | Description |
| --- | --- | --- |
| `CONTENT_RETENTION_SWEEP_INTERVAL_MS` | No | Sweep interval in milliseconds (default `86400000`, i.e. daily). |
| `CONTENT_RETENTION_SWEEP_DISABLED` | No | Set to `true` to disable the sweep entirely. Projects keep their `trace_content_retention_days`; nothing is purged while it is off. |

## Trace Ancestry Model

Canonical reference for trace relationships.

> **Trace lineage is not a [continuation chain](./chains.md).** Lineage runs
> **inward**, through the calls one turn makes within a single request, bounded
> by `max_call_depth`. A chain runs **forward in time**, through turns resumed
> after their request is gone, bounded by the chain budget. A chain is keyed on
> its root *generation*, not on lineage, because lineage is rewritten by
> unrelated operations (deleting an agent nulls the trace parentage beneath it).

### Field Definitions

| Field             | Meaning                                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `parent_trace_id` | The `id` of the trace that **directly triggered** this generation. Always the immediate parent — never a grandparent or higher node. |
| `root_trace_id`   | The `id` of the **top-level trace** that started the entire tree. Every trace in a tree shares the same value.                       |

### Invariants

1. **Root traces** — `parent_trace_id` and `root_trace_id` are both `null` (iff).
2. **Child traces** — `parent_trace_id` is the immediate parent; `root_trace_id` is the top-level ancestor (never `null` for non-root traces).
3. **Sibling traces** share the same `parent_trace_id` and `root_trace_id`.
4. **Depth-1 children** of the root have `parent_trace_id === root_trace_id`.
5. The [`GET /traces/{id}/tree`](/docs/api/traces/get-trace-tree) endpoint accepts any `id` in the tree and always returns the same full tree rooted at the root trace.

### Concrete Example

Agent A calls Agent B via a tool; Agent B calls Agent C:

```
trace_A   (root)
└── trace_B   (child of A)
    └── trace_C   (child of B)
```

```json
[
  {
    "id": "trace_A",
    "agent_id": "agent_orchestrator",
    "parent_trace_id": null,
    "root_trace_id": null
  },
  {
    "id": "trace_B",
    "agent_id": "agent_researcher",
    "parent_trace_id": "trace_A",
    "root_trace_id": "trace_A"
  },
  {
    "id": "trace_C",
    "agent_id": "agent_summarizer",
    "parent_trace_id": "trace_B",
    "root_trace_id": "trace_A"
  }
]
```

`trace_C`: `parent_trace_id` is `trace_B`, `root_trace_id` is `trace_A`.

### Reconstructing the Tree

**Recommended:** pass any trace ID to the tree endpoint; it returns the nested tree (descendants under `children`) in one call:

```
GET /api/v1/traces/{any_trace_id}/tree
```

Tree nodes carry no generations; list a node's generations with [`GET /api/v1/generations?trace_id=`](/docs/api/generations/list-generations).

Or walk it a level at a time: [`GET /api/v1/traces?parent_trace_id=`](/docs/api/traces/list-traces) pages the direct children of one trace; an id naming no trace the caller can read matches nothing. Or build it client-side: the root has `root_trace_id: null`; group the rest by `parent_trace_id` and attach recursively. A parent's `create-agent-generation` tool result also contains the child's `trace_id`.

## Examples

### List traces

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-traces --project-id proj_abc123
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';
const naturaliEngine = new NaturaliEngineClient({ baseUrl: 'https://api.example.com', token: 'sk_...' });

const { data, error } = await naturaliEngine.traces.listTraces({
  query: { project_id: 'proj_abc123' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl "https://api.example.com/api/v1/traces?project_id=proj_abc123" \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>

### List a trace's direct children

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-traces --parent-trace-id trace_abc123
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.traces.listTraces({
  query: { parent_trace_id: 'trace_abc123' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl "https://api.example.com/api/v1/traces?parent_trace_id=trace_abc123" \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>

### Get the full trace tree

Includes nested sub-agent traces under `children`.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine get-trace-tree --trace-id trace_abc123
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.traces.getTraceTree({
  path: { trace_id: 'trace_abc123' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl https://api.example.com/api/v1/traces/trace_abc123/tree \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>
