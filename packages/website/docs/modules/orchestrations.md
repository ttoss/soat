---
description: "DAG-based pipeline definitions that chain agents, tools, and knowledge lookups into repeatable pipelines."
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Orchestrations

DAG-based pipeline definitions for chaining agents, tools, and knowledge lookups into repeatable pipelines.

## Overview

An orchestration is a directed acyclic graph (DAG) of nodes, each one discrete operation. Nodes in the same round run in parallel; edges with activation groups control fan-in. The graph stays deterministic and auditable where an `agent` node reasons internally. See [Orchestrate a Sonnet - Step 6 (Create the orchestration graph)](/docs/tutorials/orchestrate-a-sonnet#step-6--create-the-orchestration-graph).

An orchestration is a pipeline that ends; a [workflow](./workflows.md) is a state graph a task lives in. [Choosing an Automation Model](/docs/advanced/choosing-an-automation-model) compares them, starting with [whether the work needs a graph at all](/docs/advanced/choosing-an-automation-model#step-0--you-may-need-neither); an orchestration is the [graph layer](/docs/agent-system-layers), built last. An orchestration can be a [Formation](./formations.md) resource ([Create an Agent Squad](/docs/tutorials/create-an-agent-squad)) and a [Trigger](./triggers.md) target (`target_type: orchestration`).

> See the [Permissions Reference](../permissions.md#orchestrations) for the IAM action strings for this module.

How authority is formed, stored and narrowed: [The Permission Model](../advanced/permission-model.md).

## Related Tutorials

- [Orchestration Control Flow: Delay, Poll, and Loop](/docs/tutorials/orchestration-control-flow) — `delay`, `poll`, `loop`, and `condition` nodes in one run
- [Conditional Branching in Orchestrations](/docs/tutorials/conditional-orchestration) — branch routing and `skipped` node executions
- [Route Work with a Decider](/docs/tutorials/route-work-with-a-decider) — a `tool` node requests a decision and a `condition` node branches on its answer
- [Orchestrate a Sonnet - Step 6 (Create the orchestration graph)](/docs/tutorials/orchestrate-a-sonnet#step-6--create-the-orchestration-graph)
- [Orchestrate a Sonnet - Step 7 (Start a run)](/docs/tutorials/orchestrate-a-sonnet#step-7--start-a-run)
- [Orchestrate a Sonnet - Step 9 (Inspect the run state)](/docs/tutorials/orchestrate-a-sonnet#step-9--inspect-the-run-state)
- [Create an Agent Squad](/docs/tutorials/create-an-agent-squad) — agents plus a coordinating orchestration as one stack
- [Close the Monthly Books - Step 4 (Validate and create the reconciliation graph)](/docs/tutorials/close-the-monthly-books#step-4--validate-and-create-the-reconciliation-graph) — parallel start nodes, an `activation_group` join, an arithmetic branch

## Data Model

### Orchestration

| Field          | Type           | Description                                      |
| -------------- | -------------- | ------------------------------------------------ |
| `id`           | string         | Public ID (`orch_` prefix)                       |
| `project_id`   | string         | Owning project                                   |
| `name`         | string         | Human-readable name                              |
| `description`  | string \| null | Optional description                             |
| `version`      | integer        | Incremented on every write that changes the graph; prior versions are archived (see [Versioning](#versioning)) |
| `nodes`        | array          | Ordered list of node definitions                 |
| `edges`        | array          | Directed connections between nodes               |
| `state_schema` | object         | Optional JSON Schema describing the run state    |
| `input_schema` | object         | Optional JSON Schema describing the run input    |
| `output_mapping` | object \| null | Optional shape of a completed run's `output`, JSON Logic over the final state (see [Run output](#run-output)) |
| `created_at`   | string         | ISO 8601 creation timestamp                      |
| `updated_at`   | string         | ISO 8601 last-updated timestamp                  |

### OrchestrationRun

| Field              | Type           | Description                                                       |
| ------------------ | -------------- | ----------------------------------------------------------------- |
| `id`               | string         | Public ID (`orch_run_` prefix)                                    |
| `orchestration_id` | string         | Parent orchestration                                              |
| `orchestration_version` | integer | The orchestration version this run executes, fixed when the run started (see [Versioning](#versioning)) |
| `project_id`       | string         | Owning project                                                    |
| `status`           | string         | `queued` \| `running` \| `sleeping` \| `awaiting_input` \| `completed` \| `failed` \| `cancelled` \| `expired` |
| `state`            | object         | Current mutable execution state                                   |
| `active_nodes`     | array          | Node IDs awaiting input or a scheduled wake (populated when `awaiting_input`, or `sleeping` while parked on a `delay`/`poll` wait) |
| `artifacts`        | object         | Outputs keyed by node ID                                          |
| `error`            | object \| null | `{ code, message, meta? }` when `status` is `failed` ([recorded failure](/docs/api#recorded-failures)) |
| `usage`            | object         | What the run cost: token/cost roll-up (`input_tokens`, `output_tokens`, `cached_tokens`, `cache_write_tokens`, `reasoning_tokens`, `cost_usd`) summed across this run's generations **and every run it started** through `loop` / `sub_orchestration` nodes, at any depth (see [Run usage](#run-usage)). Present only on the single-run read; omitted from run lists and every write's response, a start with `wait: true` included |
| `usage_own`        | object         | The same roll-up restricted to **this run's own nodes**, excluding nested runs. Equal to `usage` for a run with no children. Present only on the single-run read, like `usage` |
| `required_action`  | object \| null | Present when status is `awaiting_input` — why the run is parked (see [Human Nodes](#human-nodes) and [Pausing a run](#pausing-a-run)) |
| `pause_requested_at` | string \| null | ISO 8601 instant an operator pause was requested, or `null` when none is in force. Independent of `status` (see [Pausing a run](#pausing-a-run)) |
| `pause_reason`     | string \| null | The reason supplied with the pause, when one was               |
| `trace_id`         | string \| null | Linked observability trace, if any                                |
| `input`            | object \| null | Initial input provided at run creation                            |
| `metadata`         | object | Caller-owned annotations supplied at run creation; never merged into `state` (see [Run Metadata](#run-metadata) and [Tags and metadata](iam.md#tags-and-metadata)) |
| `idempotency_key`  | string \| null | Deduplication key supplied at run creation, unique within the project (see [Starting a run at most once](#starting-a-run-at-most-once)) |
| `output`           | object \| null | What a `completed` run returns: the `output_mapping` result, else the terminal node artifacts keyed by node id (see [Run output](#run-output)); `null` otherwise |
| `parent_orchestration_run_id` | string \| null | The run whose node started this one — set only on a `loop` / `sub_orchestration` child, null for a run a caller started |
| `parent_node_id`   | string \| null | The node within `parent_orchestration_run_id` that started this run |
| `orchestration_run_depth`        | integer        | `loop` / `sub_orchestration` edges between this run and the one a caller started: `0` for a caller-started run, one more than its parent's for a child (see [Nesting depth](#nesting-depth)) |
| `started_at`       | string \| null | ISO 8601 execution start timestamp                                |
| `completed_at`     | string \| null | ISO 8601 terminal timestamp (`completed`/`failed`/`cancelled`/`expired`) |
| `created_at`       | string         | ISO 8601 creation timestamp                                       |
| `updated_at`       | string         | ISO 8601 last-updated timestamp                                   |

### NodeExecution

One record per node attempt, listed oldest first by [`GET /api/v1/orchestration-runs/{orchestration_run_id}/node-executions`](/docs/api/orchestrations/list-orchestration-run-node-executions); a run carries none inline.

| Field          | Type           | Description                                              |
| -------------- | -------------- | -------------------------------------------------------- |
| `node_id`      | string         | ID of the executed node                                  |
| `node_type`    | string \| null | Node type (`agent`, `transform`, …)                      |
| `attempt`      | integer        | 1-based attempt number (a retried node yields one record per attempt) |
| `dispatches`   | integer        | How many times this attempt was dispatched, including the first — above 1 means a redelivered task re-ran the node, and the run paid for the work twice |
| `status`       | string         | `running` \| `completed` \| `failed` \| `requires_action` \| `skipped` (`running` is the transient pre-completion state of a side-effecting node) |
| `input`        | object \| null | Resolved `input_mapping` the node received               |
| `output`       | object \| null | Output artifact the node produced (`null` when failed)   |
| `error`        | object \| null | `{ code, message, meta? }` when `status` is `failed`     |
| `started_at`   | string \| null | ISO 8601 timestamp when the node began executing         |
| `completed_at` | string \| null | ISO 8601 timestamp when the record was written           |
| `created_at`   | string         | ISO 8601 creation timestamp                              |

A record holds external I/O only (resolved input, returned artifact) and no generation id; see [Reaching an agent node's generation](#reaching-an-agent-nodes-generation).

## Key Concepts

### Node Types

| Type           | Description                                                                                                                         |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `agent`        | Invokes a naturali engine [Agent](./agents.md) with a prompt. Uses `agent_id` and `prompt`.                                                    |
| `tool`         | Calls a naturali engine [Tool](./tools.md). Uses `tool_id`, `input_mapping` and optional `on_interrupted` ([Interrupted tool nodes](#interrupted-tool-nodes)). Its artifact is the tool's own result object — see [Node artifacts](#node-artifacts). Gated by [Guardrails](./guardrails.md) at dispatch — see [Guardrail interception](#guardrail-interception-on-tool-nodes).                     |
| `transform`    | Evaluates a [JSON Logic](../advanced/expressions-and-templating.md#json-logic) rule against the current state. Uses `expression`.                                  |
| `knowledge`    | Searches a knowledge source via the [Knowledge](./knowledge.md) module. Uses `input_mapping` with `query` and optional `memoryStoreIds`. |
| `condition`    | Evaluates a JSON Logic rule and emits a string label. Downstream edges use `condition: "<label>"` to select the active branch.      |
| `human`        | Pauses the run and waits for external input. The run enters `awaiting_input` status with `required_action`.                         |
| `approval`     | Proposes a guarded tool call and pauses for a human decision via the [Approvals](./deciders.md#approvals) queue. Uses `tool_id`, `arguments`, and `expires_in`. See [Approval Nodes](#approval-nodes).                         |
| `loop`         | Iterates a state collection, running a sub-orchestration per item. Uses `orchestration_id`, `collection`, `item_variable`, `input_mapping`, `parallelism`, `on_item_error`, `context_keys` and `item_tool_context`. See [Loops](#loops-collection-iteration). |
| `poll`         | Calls a tool on an interval until a JSON Logic exit condition on the response holds. Uses `tool_id`, `exit_condition`, and `interval`. See [Polling](#polling). |
| `delay`        | Waits for a fixed `duration`, then continues. Accepts `5s`/`5m`/`2h`/`500ms` or ISO 8601 (`PT5S`).                                   |
| `emit_event`   | Emits an internal event of type `event_type` carrying the `input_mapping` result as the event `data`. See [Emitting events](#emitting-events). |
| `webhook`      | Pauses awaiting an inbound callback (`mode: "receive"`). The run enters `awaiting_input` with `required_action.type: "webhook_receive"`; resume it via `human-input`. (To send data _out_ of a graph, use `emit_event`.) |
| `sub_orchestration` | Runs another orchestration as a single step. Uses `orchestration_id`; the child's input is the node's `input_mapping` result. The node's artifact is the **child run's `output`** — the child's [`output_mapping`](#run-output) result, or `{ terminalNodeId: terminalArtifact }` when it declares none. `state_mapping` values are JSON Logic, whose `var` reader descends dot-paths, so `{"var": "output.terminalNodeId.someField"}` pulls a deep field directly. |

An orchestration does no more than its writer could. Every create, update, version restore and formation apply needs the start action of every node's target in the graph the write leaves: `agents:CreateAgentGeneration` on an `agent` node's agent, `tools:CallTool` on a `tool`, `poll` or `approval` node's tool, and `orchestrations:StartRun` on a `sub_orchestration` or `loop` node's orchestration. One it lacks is `403 ACTION_NOT_HELD` (`meta.action`, `meta.resource`), asked before the target is looked up. A run checks each start again under the authority it runs under, where the target starts: a child run its authority may not start (`orchestrations:StartRun` on the child) fails the node with `FORBIDDEN`.

### Node artifacts

Every completed node produces an **artifact**: what `state_mapping` reads as `output` and downstream nodes read as [`nodes.<id>`](#the-nodesid-namespace).

| Type | Artifact |
| ---- | -------- |
| `agent` | `{ content, object }` — the text response, and the parsed value when a schema applied (`null` otherwise). See [Agent node output_schema](#agent-node-output_schema). |
| `tool` | **The tool's result object itself**, not a wrapper — a tool returning `{"status":"ok"}` yields `{"status":"ok"}`, read as `{"var": "output.status"}`. Only a **non-object** result (string, number) is wrapped as `{ result }`. A guardrail-blocked call yields `{ status: "blocked", reason }` instead — see [Guardrail interception](#guardrail-interception-on-tool-nodes). |
| `transform` | `{ result }` — the evaluated `expression`. |
| `condition` | No artifact; the node emits a branch label. Its namespace entry is `{ label }`, read as `{"var": "nodes.<id>.label"}`. |
| `knowledge` | `{ results }` — the matched entries. |
| `human`, `webhook` (`mode: "receive"`) | The payload submitted to `submit-human-input`, verbatim. |
| `approval` | `{ decision, decisionId, resolvedByPrincipalType, resolvedByPrincipalId, reason, result, editedArgs }` — see [Approval Nodes](#approval-nodes). |
| `loop` | `{ results, failed_count }` — one entry per item, each the sub-run's `output`. See [Loops](#loops-collection-iteration). |
| `poll` | `{ result, attempts, conditionMet, timedOut }`. See [Polling](#polling). |
| `delay` | `{ waited }` — the `duration` as declared. |
| `emit_event` | `{ emitted, eventType }`. See [Emitting events](#emitting-events). |
| `sub_orchestration` | The child run's `output` — see [Run output](#run-output). |

On a `tool` node returning a JSON object, `{"var": "output.result"}` resolves to `null`; map the field the tool returns.

#### Agent node `output_schema`

An `agent` node's artifact has the same two keys either way, so `{"var": "output.content"}` reads a node whether or not a schema is in play and `{"var": "output.object.<field>"}` reads the structured answer.

`object` is filled from the provider's structured output whenever there is one — the [agent's own `output_schema`](./agents.md) produces it wherever that agent generates, and the node needs to declare nothing. Declaring `output_schema` on the node covers the agent that carries none: the raw text is then parsed as JSON, after stripping one markdown code fence, and `object` is `null` when it does not parse (a `naturali-engine:orchestrations` debug log records why). A node declaring no schema never re-reads the text, so prose that happens to be JSON stays prose.

A mismatch never fails the run. The node-level schema is a parsing aid, not a validation gate: a parsed object is accepted whether or not it satisfies the schema, and one differing from the agent's is not forwarded to the model.

> **Tip:** a `state_mapping` that writes `null` usually read a field the artifact lacks; every artifact is visible under `state.nodes.<id>` in `get-orchestration-run`.

### Guardrail interception on tool nodes

[Guardrails](./guardrails.md) classify a `tool` node's call at dispatch over the **project + tool** scopes (no agent in scope); the strictest [action class](./guardrails.md#action-classes) applies:

- **A / passing B** — the tool runs with the (cleaned) `input_mapping` result.
- **C (human sign-off)** — the run parks on the node (`required_action.type: "approval"`) and files an [approval decision](./deciders.md#approvals) with the frozen arguments, like an [approval node](#approval-nodes). Approval re-dispatches the tool and follows its success edge; rejection/expiry never runs it: a matching `condition: "rejected"` / `"expired"` edge follows, and with none the run fails (`ORCHESTRATION_APPROVAL_REJECTED` / `ORCHESTRATION_APPROVAL_EXPIRED`), as for an [approval node](#approval-nodes).
- **D / tripwire** — a routable **`blocked`** outcome: a `{ status, reason }` artifact plus a `blocked` (or `tripwire`) branch label for an edge with `condition: "blocked"`. An unlabeled success edge does not follow a blocked node.

Guardrails attach to the [tool](./tools.md) (or the project) via `guardrail_ids`; there is no per-node guardrail field.

### Loops (collection iteration)

A `loop` node runs a **sub-orchestration once per item** of an array in run state (`poll` repeats until a condition instead).

| Field | Default | Purpose |
| --- | --- | --- |
| `orchestration_id` | — (required) | Public ID of the orchestration to run for each item (same field the `sub_orchestration` node uses) |
| `collection` | `state.items` | State path to the array to iterate; a path without the `state.` prefix is normalised to one. A missing or non-array value yields zero iterations |
| `item_variable` | `item` | Each element is passed as the sub-run's **input** under this key; run input is seeded under the `input` namespace, so the sub-graph reads it with `{"var": "input.item"}` |
| `input_mapping` | — | Keys added to each child's input beside the item, as JSON Logic over the run state with the item under `item_variable`. See [A child's input](#a-childs-input) |
| `parallelism` | `5` | Items are processed in batches of this size |
| `on_item_error` | `fail` | `fail` fails the node on the first item whose run settles `failed`, `cancelled` or `expired`. `collect` records that item in `results` and carries on |
| `context_keys` | `null` | Allowlist of the run's `tool_context` keys each child inherits; `null` hands down the whole bag, `[]` none. See [Narrowing what a child run inherits](#narrowing-what-a-child-run-inherits) |
| `item_tool_context` | — | Per-item `tool_context` keys for each child, as JSON Logic over the item. See [Per-item tool context](#per-item-tool-context) |

Artifact: `{ results: [...], failed_count }`, one entry per item in order, each the sub-run's `output`. A graph with a `loop` node is exempt from [cycle detection](#static-validation).

With `on_item_error: "collect"`, a failed item's entry is an error in its original position, and `failed_count` counts them, so a following `condition` node can decide what a failure means:

```json
{ "error": { "code": "ORCHESTRATION_NESTED_RUN_FAILED", "message": "..." }, "orchestration_run_id": "..." }
```

A failed child run files no [exception](./exceptions.md): under `collect` its entry in `results` is the record; under `fail` the parent run fails and files the one `run_failed`.

A child run that could not be started at all, such as one past the [nesting depth bound](#nesting-depth), fails the node in either mode.

```json
{
  "id": "summarise_each",
  "type": "loop",
  "orchestration_id": "orch_summariseOne",
  "collection": "state.documents",
  "item_variable": "doc",
  "parallelism": 3,
  "state_mapping": { "state.summaries": { "var": "output.results" } }
}
```

#### A child's input

| Node | Child run's `input` |
| --- | --- |
| `sub_orchestration` | `input_mapping` evaluated against the run state |
| `loop` | `{ <item_variable>: <item> }` plus `input_mapping` evaluated against the run state with the item under `item_variable` |

A `loop` child needs the parent's context (an actor, a date, a setting) beside its item:

```json
{
  "id": "summarise_each",
  "type": "loop",
  "orchestration_id": "orch_summariseOne",
  "collection": "state.input.documents",
  "item_variable": "doc",
  "input_mapping": {
    "actor": { "var": "input.actor" },
    "title": { "var": "doc.title" }
  }
}
```

Each child starts with `{ "doc": <item>, "actor": ..., "title": ... }` and reads `{"var": "input.actor"}`. A mapping key equal to `item_variable` is `400 ORCHESTRATION_VALIDATION_FAILED` (`ITEM_VARIABLE_COLLISION`); [static validation](#static-validation) treats a reference to the item variable as satisfied. A mapping that throws for an item fails that item, as [`item_tool_context`](#per-item-tool-context) does.

#### Per-item tool context

`item_tool_context` gives each child run its own `tool_context` keys, so one run fans out per user and each child's tools read that user's `{{context:*}}`. Each value is JSON Logic over `{ <item_variable>: <item>, "state": <run state> }`:

```json
{
  "id": "sync_each_actor",
  "type": "loop",
  "orchestration_id": "orch_dailySync",
  "collection": "state.actors",
  "item_variable": "actor",
  "context_keys": ["tenant"],
  "item_tool_context": {
    "x_actor": { "var": "actor.id" },
    "x_memory_store": { "var": "actor.memory_store_id" }
  }
}
```

- A child's bag is the inherited one (after `context_keys`) with these keys laid over it; a key replaces an inherited one in any casing.
- A value evaluating to `null` drops the key, the inherited value included, so an item without a value never runs under the parent's.
- A value evaluating to anything but a string or `null` fails that item with `LOOP_ITEM_TOOL_CONTEXT_INVALID`; one whose expression throws, with `EXPRESSION_FAILED`. Every item is evaluated before any child starts: under `fail` the node fails and no child runs; under `collect` the item's entry in `results` is `{ "error": { "code", "message" } }`, with no `orchestration_run_id`, and counts in `failed_count`.
- A key outside the header-name grammar, two keys differing only in case, or a server-reserved key (`session_id`, `actor_id`, `actor_external_id`, `calling_project_id`) is `400 INVALID_TOOL_CONTEXT_KEY` at write time.

### Polling

A `poll` node calls a [Tool](./tools.md) until a [JSON Logic](../advanced/expressions-and-templating.md#json-logic) **exit condition** on its response holds. Each attempt calls `toolId` (resolving `inputMapping` against state, like a `tool` node), then evaluates `exitCondition` against run state plus `response` (latest result) and `attempt` (1-based). Truthy stops; otherwise the run parks and the scheduler drives the next attempt after `interval`, up to `maxIterations` (default 10, ceiling 1000). No request is held open, so there is no wall-clock ceiling; a poll can span days.

Artifact: `{ result, attempts, conditionMet, timedOut }`. On exhaustion the node completes with `conditionMet: false` (branch on it with a `condition` node) unless `failOnTimeout: true`, which fails the run with `ORCHESTRATION_POLL_EXHAUSTED`.

```json
{
  "id": "wait_for_render",
  "type": "poll",
  "tool_id": "tool_renderStatus",
  "input_mapping": { "id": { "var": "jobId" } },
  "exit_condition": { "==": [{ "var": "response.status" }, "completed"] },
  "interval": "5s",
  "max_iterations": 60,
  "state_mapping": { "state.render": { "var": "output.result" } }
}
```

`poll` and `delay` waits run on the background scheduler ([Durable Background Execution](#durable-background-execution)) and survive a restart.

### Emitting events

An `emit_event` node emits an **internal event**, calling no URL; any [webhook](./webhooks.md) subscribed to the event type in the run's project delivers it (signed, retried, tracked, policy-gated), so the graph holds no URL or secret.

- **`event_type`** — e.g. `guardrail.exception`; subscribe with `create-webhook --events "guardrail.exception"` (or a pattern like `guardrail.*`).
- **`input_mapping`** — resolved against run state as the event `data`.

Fire-and-forget: the node completes on emit and the run never blocks on or fails from delivery. Artifact: `{ emitted: true, eventType: "<type>" }`. For a synchronous call whose failure must fail the run, use an `http` [tool](./tools.md) node.

```json
{
  "id": "alert",
  "type": "emit_event",
  "event_type": "guardrail.exception",
  "input_mapping": { "reason": { "var": "state.exception" } }
}
```

The event carries `resource_type: "orchestration_run"` and the run's id as `resource_id` for scoping; envelope and signature in [Delivery](./webhooks.md#delivery).

### Retry Policy

Any node can declare `retry`. On a **transient** error with attempts left, the run parks as `sleeping` and re-executes the node after a backoff on the scheduler (survives a restart, holds no worker). Absent, or `max_attempts <= 1`, is fail-fast.

Retriable: infrastructure errors (network, timeouts, provider SDK throws) and upstream `5xx`. Terminal: `4xx` business errors (validation, not found, conflict), which fail the run at once without consuming attempts — and `OUTPUT_SCHEMA_VALIDATION_FAILED`, whose `502` says the model answered, not that the provider is down: the same answer fails the same schema on a retry. Each attempt writes its own [node execution](#node-executions) record with an incrementing `attempt`.

| Field | Type | Description |
| --- | --- | --- |
| `max_attempts` | integer | Total attempts including the first (default `1`, ceiling `20`). |
| `backoff.strategy` | string | `fixed` (constant `delay_ms`) or `exponential` (doubles per prior attempt). Default `fixed`. |
| `backoff.delay_ms` | integer | Base delay between attempts in ms (default `1000`). |
| `backoff.max_delay_ms` | integer | Cap on the computed backoff delay in ms (default `300000`). |

```json
{
  "id": "call_flaky_api",
  "type": "tool",
  "tool_id": "tool_upstream",
  "retry": {
    "max_attempts": 4,
    "backoff": { "strategy": "exponential", "delay_ms": 1000, "max_delay_ms": 60000 }
  }
}
```

A **retry** (new attempt) is not deduped; a **redelivery** of the same attempt is ([Idempotency](#idempotency-of-node-execution)).

### Error edges

A node that fails once its retries are spent (or on a terminal error) follows an error edge instead of failing the run:

| Edge `condition` | Follows when the node's error `code` is |
| --- | --- |
| `error:<CODE>` | `<CODE>` only, e.g. `error:RESOURCE_NOT_FOUND` |
| `error` | any code |

The node's artifact is `{ error }`, the recorded [error](../error-codes.md) (`code`, `message`, `meta`), read as `{"var": "nodes.<id>.error.code"}` or through `state_mapping`. Its [node execution](#node-executions) stays `failed` and carries the same value as `output`. An unlabeled success edge does not follow a failed node. With no matching edge, the run fails with the node's error.

```json
{
  "nodes": [
    { "id": "load", "type": "tool", "tool_id": "tool_collections", "operation_id": "get-collection-item" },
    { "id": "use", "type": "transform", "expression": { "var": "nodes.load" } },
    { "id": "first_run", "type": "transform", "expression": {} }
  ],
  "edges": [
    { "from": "load", "to": "use" },
    { "from": "load", "to": "first_run", "condition": "error:RESOURCE_NOT_FOUND" }
  ]
}
```

An `error:<CODE>` naming an unknown code is refused on write (`UNKNOWN_ERROR_CODE`, [Static Validation](#static-validation)).

### Durable Background Execution

Runs execute in a **queue-backed durable worker**, detached from the starting request:

- `start-orchestration-run` persists the run, enqueues a `continue` task and returns `status: "queued"`; no node executes in the request. Follow with `get-orchestration-run` or lifecycle [webhook](./webhooks.md) events. By default the worker loop runs inside the API process.
- `delay` and `poll` waits park the run as **`sleeping`** (DB state only, no worker); the scheduler enqueues a `wake` task at the persisted wake time, so `delay: "2h"` survives a restart.
- `human` and `webhook (mode: receive)` nodes park the run as **`awaiting_input`**. `submit-human-input` applies the payload, drives the run inline and returns the settled result; `resume-orchestration-run` carries no `node_id` or payload, so it re-drives from the last checkpoint and re-parks on the same node.
- An **operator** parks a run with [`POST /api/v1/orchestration-runs/{orchestration_run_id}/pause`](/docs/api/orchestrations/pause-orchestration-run) ([Pausing a run](#pausing-a-run)).

**Run identity.** Each run stores the authority it was started under, pinned to the run's project: the starter's grant and every cap on it (a key's `policy_ids`, an OAuth consent, an IAM token's bound), or a trigger's `policy_ids` for a firing nobody called. Every drive, inline, queued, woken, redriven or resumed, runs under it; whoever resumes the run lends it nothing. It is passed in-process as a value: no token is minted for a run's own calls, so none expires under long work.

- **Authority, not a snapshot.** Each grant and cap is read at every call; revoking access affects a run in flight.
- **Never wider than the starting credential.** A key-started run is bounded by the key's policies; revoking the key stops it, with no fallback to the owner's access: every later call is refused.
- **Attributed to its principal.** A key-started run names the key (`key_…`), a firing nobody called names the trigger, in [task history](./workflows.md#transition-history), the [audit log](./audit-log.md), and what a later automation hop inherits.
- **No authority, no calls.** A run that stores none sends no tool call: each is refused with `409 WORK_AUTHORITY_MISSING`.

Nested `loop` / `sub_orchestration` children inherit the parent's authority; a [workflow](./workflows.md)-dispatched agent runs under the task's.

**Queue driver.** `enqueue` / `claim` / `ack` / `extend_lease` / `retry`, selected with `ORCHESTRATION_QUEUE_DRIVER`. Both drivers are at-least-once with lease-based redelivery:

| | `postgres` (default) | `sqs` |
| --- | --- | --- |
| Backing store | `orchestration_run_tasks` table (`SELECT … FOR UPDATE SKIP LOCKED` + lease) | an SQS queue (visibility timeout **is** the lease) |
| Per-project `max_concurrent_runs` | **enforced** at claim time | **not enforced** |
| `oldest_queued_age_seconds`, per-project stats | reported | `null` / empty |

Postgres needs no extra infrastructure. A backoff longer than SQS's 15-minute maximum delay becomes 15 minutes; the persisted `wake_at` still decides whether there is work. An unrecognized `ORCHESTRATION_QUEUE_DRIVER`, or `sqs` without a queue URL, fails with `QUEUE_DRIVER_MISCONFIGURED` (no fallback to Postgres).

A worker holds the lease for as long as its drive takes, re-arming it every third of `ORCHESTRATION_TASK_LEASE_TTL_MS`, so a node slower than one lease is not handed to a second worker. Redelivery is reserved for a worker that stopped; when one does, `dispatches` on the node's execution record counts the side effects the run issued twice.

**Separate worker process.** `node dist/worker.js` runs only the scheduler tick + worker loop (no HTTP listener); set `ORCHESTRATION_WORKER_DISABLED=true` on the request-only API tier. On `SIGTERM`/`SIGINT` it stops claiming, finishes claimed tasks and leaves the rest un-acked for redelivery. It writes a heartbeat file after every **successful** claim (`ORCHESTRATION_WORKER_HEARTBEAT_FILE`); `workerHealthcheck.mjs` exits `0` only while that file is younger than `ORCHESTRATION_WORKER_HEARTBEAT_STALE_MS`.

**Crash recovery.** A `running` run holds a **lease** (`lease_expires_at`), refreshed after every completed round. A reaper reclaims expired leases and enqueues a `continue` task; completed nodes are skipped and only the unfinished frontier re-executes.

**Synchronous (compatibility) mode.** `wait: true` on `start-orchestration-run` blocks until the run is terminal (`completed`/`failed`) or `awaiting_input`. Nested `loop` / `sub_orchestration` runs are driven inline so their output can be aggregated; one that parks [parks its parent](#a-parked-child-parks-its-parent). See [Synchronous vs Asynchronous Execution](../advanced/sync-and-async.md).

**Lifecycle events** ([Webhooks](./webhooks.md)): `orchestration_runs.started`, `orchestration_runs.awaiting_input`, `orchestration_runs.completed`, `orchestration_runs.failed`.

#### Starting a run at most once

Starting a run spends model tokens, so an ambiguous network failure on [`POST /api/v1/orchestration-runs`](/docs/api/orchestrations/start-orchestration-run) is the one worth being able to retry. Pass an `idempotency_key`:

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine start-orchestration-run \
  --orchestration-id "$ORCH_ID" \
  --idempotency-key "dispatch-2026-09-18-activation-42"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.orchestrations.startOrchestrationRun({
  body: {
    orchestration_id: ORCH_ID,
    idempotency_key: 'dispatch-2026-09-18-activation-42',
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/orchestration-runs \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "orchestration_id": "'"$ORCH_ID"'",
    "idempotency_key": "dispatch-2026-09-18-activation-42"
  }'
```

</TabItem>
</Tabs>

The first request under a key starts the run and answers `201`. Every later request carrying the same key answers `200` with that same run, in whatever state it has reached — including a retry that arrives while the original request is still in flight, which is the case a timeout produces. The key is scoped to the project. The key's format, the `Idempotency-Key` header and how long a key lasts are in [Idempotency](../advanced/idempotency.md).

`orchestration_id`, `input`, `tool_context` and `metadata` are the request a key names. Reusing a key with any of them changed is `409 IDEMPOTENCY_KEY_REUSED` and starts nothing — a caller that changed the body and kept the key has a bug, and replaying a run that does something else would hide it. `wait` is not part of that comparison: it says how the caller waits, not what the run is.

A run the platform starts — a [trigger](./triggers.md) firing, a [workflow](./workflows.md) task dispatch, a `loop` / `sub_orchestration` child — carries no key; there is no ambiguous caller timeout to recover from.

#### Idempotency of node execution

Each **side-effecting** node execution (`agent`, `tool`, `emit_event`, `sub_orchestration`, `loop`) is written under a run-scoped idempotency key `{orchestration_run_id}:{node_id}:{attempt}`, inserted `running` **before** the side effect and updated in place after. A **redelivery** of the same `(run, node, attempt)` finds the key `completed` and reuses the stored output; a **retry** (new attempt) is a new key and runs for real.

A worker that crashes between the side effect and marking the key `completed` leaves a `running` key. An `http` tool node forwards its key verbatim as an **`Idempotency-Key`** request header so downstream services can dedupe that window. Pure nodes (`condition`, `transform`, `delay`, `human`, `approval`, `webhook`) are unkeyed.

#### Interrupted tool nodes

What the redelivering worker does with a `running` key on a `tool` node is the node's `on_interrupted`:

| `on_interrupted` | The interrupted execution |
| --- | --- |
| `redeliver` (default) | Is re-executed under the same key. Safe only where the receiving service dedupes on `Idempotency-Key`. |
| `unknown` | Is never re-executed: whether the call took effect is not known. Its [node execution](#node-executions) is marked `failed` with `ORCHESTRATION_NODE_OUTCOME_UNKNOWN` (`meta.node_id`, `meta.idempotency_key`), and the node follows a `condition: "unknown"` edge with the artifact `{ status: "unknown", error }`. With no `unknown` edge the run fails with that code; an `error` edge does not follow it, since an unknown outcome is not a failure. |

```json
{
  "nodes": [
    { "id": "charge", "type": "tool", "tool_id": "tool_payments", "on_interrupted": "unknown" },
    { "id": "receipt", "type": "tool", "tool_id": "tool_mailer" },
    { "id": "reconcile", "type": "human", "prompt": "Check the charge with the provider." }
  ],
  "edges": [
    { "from": "charge", "to": "receipt" },
    { "from": "charge", "to": "reconcile", "condition": "unknown" }
  ]
}
```

`on_interrupted` on another node type, and `retry` beside `on_interrupted: unknown` (a retry makes the call again), are refused on write (`FIELD_NOT_ALLOWED`, [Static Validation](#static-validation)).

### Pinning a run to its orchestration

Every `/orchestration-runs/{orchestration_run_id}` operation takes `orchestration_id`, the filter of [`GET /api/v1/orchestration-runs`](/docs/api/orchestrations/list-orchestration-runs), as a query parameter: given, a run of another orchestration is `404 ORCHESTRATION_RUN_NOT_FOUND`, as if it did not exist. A [builtin tool](./tools.md#builtin) presetting `orchestration_id` therefore reaches only that orchestration's runs.

### Pausing a run

[`POST /api/v1/orchestration-runs/{orchestration_run_id}/pause`](/docs/api/orchestrations/pause-orchestration-run) parks a run in flight at its next **checkpoint**; [`POST /api/v1/orchestration-runs/{orchestration_run_id}/resume`](/docs/api/orchestrations/resume-orchestration-run) re-drives it from there. [`POST /api/v1/orchestration-runs/{orchestration_run_id}/cancel`](/docs/api/orchestrations/cancel-orchestration-run) discards completed work; a pause keeps the checkpoint and defers the rest.

The parked run carries `required_action.type: "paused"` with the operator's `reason`. `pause_requested_at` is set independently of `status`: a `running` run reads as paused until the round in flight reaches its checkpoint.

| The run was… | What pause does |
| --- | --- |
| `running` | The round in flight finishes; the loop parks the **frontier** — the nodes that had not started — at the checkpoint after it. Nothing after that runs |
| `queued` | Parked immediately, with the graph's start nodes as the frontier. Nothing has executed |
| `sleeping` | Parked immediately, **keeping the wake it was due**. The scheduler only claims a `sleeping` run, so the wake finds a parked run and does nothing; resuming puts it back to `sleeping` at the instant it already was |
| `awaiting_input` | The node's own `required_action` stands, unchanged. The pause is still recorded, which is what refuses `submit-human-input` below |

Pausing is **idempotent** (a second pause answers with the run unchanged); a settled run answers `409 ORCHESTRATION_RUN_NOT_PAUSABLE`.

**Only `resume` lifts a pause.** While one is in force, `submit-human-input` answers `409 ORCHESTRATION_RUN_PAUSED` and an [approval](./deciders.md#approvals) answer does not drive the run; answering still records the decision, and resume re-drives the parked node, which opens a fresh one.

**A pause fans out to nested runs; a resume does not.** Every `loop` / `sub_orchestration` descendant parks at its own next checkpoint, and a child started after the pause is born paused. Each descendant is resumed by its own id, reachable through `parent_orchestration_run_id`.

**A pause does not reach work in flight**: the current round's nodes, including a nested child started in it, finish.

**A [project pause](./projects.md#pausing-a-project) pauses every live run the same way**, carrying the project's reason. The project's resume lifts exactly those; resuming one of them on its own while the project is paused answers `409 PROJECT_PAUSED`, and a run paused by an operator before the project keeps its own pause.

### Listing the runs still driving

[`GET /api/v1/orchestration-runs`](/docs/api/orchestrations/list-orchestration-runs) filters on `status` beside `project_id`, `orchestration_id`, `parent_orchestration_run_id` and `nested`. The parameter **repeats**; values are ORed:

```
GET /api/v1/orchestration-runs?status=queued&status=running&status=sleeping&status=awaiting_input
```

The listing is newest-first; without the filter, finding live work means paging every run. There is no `non_terminal` shorthand (a run parked `awaiting_input` spends nothing; which statuses count as live is the caller's call). A value outside the [status enum](#orchestrationrun), empty string included, is a `400 VALIDATION_FAILED`.

### Concurrency limits

- **Per project.** [`max_concurrent_runs`](./projects.md) caps runs actively driven at once, enforced at queue **claim time**: excess tasks stay `queued` (never failed) until a slot frees. `null` (default) is unlimited. A run parked `sleeping` or `awaiting_input` holds no task or slot; a run never blocks on itself. **Postgres** driver only.
- **Global (per worker).** `ORCHESTRATION_WORKER_CONCURRENCY` caps claimed-and-unacked tasks per worker process; `ORCHESTRATION_WORKER_BATCH` is the per-tick claim size, so each tick claims `min(BATCH, CONCURRENCY − in-flight)`. P workers bound global parallelism at `P × CONCURRENCY`.

### Queue metrics

[`GET /api/v1/orchestrations/queue/stats`](/docs/api/orchestrations/get-queue-stats) snapshots waiting vs. claimed task counts, the oldest waiting task's age, and claim-latency percentiles (in-process, rolling 5-minute window). [`GET /api/v1/orchestrations/queue/stats/projects`](/docs/api/orchestrations/list-queue-stats-projects) pages the per-project breakdown, one `{ project_id, queued, claimed }` row per project with queued or claimed work, ordered by project ID. `driver` names the backend; under `sqs`, `oldest_queued_age_seconds` is `null` and the project listing is empty. Both are guarded by `orchestrations:GetQueueStats`.

A project-scoped caller gets project rows for its own projects only, `queue_depth` and `claimed_tasks` summed over them, and `null` for `oldest_queued_age_seconds` and both `claim_latency_ms` percentiles (deployment-wide, not narrowable). A caller granted the action on every project gets deployment-wide figures.

### State and Mappings

- **`input_mapping`** — node input keys resolved against run state before execution; each value is [JSON Logic](../advanced/expressions-and-templating.md#json-logic) ([Input Mapping](#input-mapping-json-logic)).
- **`state_mapping`** — projects the artifact into state after execution. Each **key** is a write path starting with `state.` (normalized if missing). Each **value** is JSON Logic over `{ "output": <the node's artifact>, "state": <run state> }`, the same evaluator as `input_mapping`/`transform`/`condition`. A literal is written as-is; a **dotted** target such as `"state.proposed.action_id"` builds a nested object, read back with `{"var": "proposed.action_id"}`, and no segment may be `__proto__`, `constructor` or `prototype`; `{ "state.count": { "+": [{ "var": "state.count" }, { "var": "output.delta" }] } }` accumulates a total.

  ```json
  { "id": "summarise", "type": "agent", "agent_id": "agent_xyz", "state_mapping": { "state.summary": { "var": "output.content" } } }
  ```

Run **state** = the run input ([Run input](#run-input)) + every upstream `state_mapping` write + every upstream artifact under `nodes.<id>`. `transform` and `condition` evaluate `expression` against full state; other node types receive only their `input_mapping` result; `poll` also evaluates `exit_condition` against state plus `response` and `attempt`.

#### Run output

A completed run's `output` is what a caller, a parent `sub_orchestration` node and a `loop` read. Declare `output_mapping` to own its shape: each key is an output field (a dotted key such as `"summary.title"` builds a nested object; a `__proto__`, `constructor` or `prototype` segment is `400 VALIDATION_FAILED`), each value JSON Logic over `{ "state": <final run state> }` — so `state.input`, every `state_mapping` write and `state.nodes.<id>` are all in reach.

```json
{
  "output_mapping": {
    "first": { "var": "state.first" },
    "last": { "var": "state.nodes.b.result" }
  }
}
```

The run returns `{ "first": "x", "last": "y" }` however the graph is wired inside, so renaming or appending a terminal node changes nothing a consumer reads. Keys are fields, never expressions: `{ "cat": … }` is an output field named `cat`. A missing path maps to `null`; a mapping that throws (`{ "throw": … }`) fails the run with no `output`.

Without `output_mapping`, `output` is the terminal nodes' artifacts keyed by node id — `{ "b": { "result": "y" } }` — which couples readers to node ids and each node type's [artifact](#node-artifacts). `output_mapping` is versioned with the graph, so a run settles with its [pinned version's](#versioning) mapping; `null` on update clears it.

#### The `nodes.<id>` namespace

Every completed node's artifact is recorded at `state.nodes.<nodeId>`, `state_mapping` or not; downstream reads it with `{ "var": "nodes.<nodeId>.<field>" }`:

```json
[
  { "id": "fetch", "type": "tool", "tool_id": "tool_abc" },
  {
    "id": "summarise",
    "type": "agent",
    "agent_id": "agent_xyz",
    "input_mapping": { "prompt": { "var": "nodes.fetch.text" } }
  }
]
```

`nodes` is a reserved top-level state key: [static validation](#static-validation) rejects a `state_mapping` write targeting it, and a `{ "var": "nodes.<id>..." }` reference must name an upstream node. An `input_schema` property named `nodes` is fine, since run input is seeded under `state.input`. A `condition` node's entry is `{ "label": "<emitted label>" }`; other field names are the artifact's own ([Node artifacts](#node-artifacts)).

#### Input Mapping (JSON Logic)

Each `input_mapping` value is [JSON Logic](../advanced/expressions-and-templating.md#json-logic) over run state (same evaluator as `transform` and `condition`):

| Value | Behaviour |
| ----- | --------- |
| String, number, boolean | Passed through as a literal |
| A single-key object whose key names a JSON Logic operator (`var`, `cat`, `if`, `>`, arithmetic, …) | Evaluated against state |
| Any other object or array | Evaluated key by key (item by item for an array), at any depth; keys are copied literally, so a dotted key such as `"post.fields"` stays one key |

```json
"input_mapping": {
  "language": "pt-BR",
  "threshold": 0.8,
  "documentId": { "var": "temaDocumentId" },
  "label": { "cat": ["Tema: ", { "var": "titulo" }] },
  "isLong": { ">": [{ "var": "wordCount" }, 500] },
  "data": { "title": { "var": "titulo" }, "theme": { "var": "tema" } }
}
```

`{"var": "key"}` reads `state.key`. A literal object that looks like JSON Logic goes in `preserve`, which returns its argument unevaluated: `{"preserve": {"var": "x"}}`.

Keys are never paths in `input_mapping`: `"post.fields"` below is the literal key `post.fields` of the tool input, and only its value is evaluated. A single-key object whose key is an operator name is read as an expression, never as data. A dotted key nests only in `state_mapping` and `output_mapping`, where keys are write paths.

A `tool` node calling an `http` GET tool takes each top-level key of its tool input as a query parameter. X's `post.fields` is one such parameter, a comma-separated string:

```json
"input_mapping": {
  "post.fields": { "var": "input.fields" }
}
```

With run input `{ "fields": "created_at,text" }`, the request carries `?post.fields=created_at%2Ctext`. The dotted key is sent as written. Nesting the same key in an object under `query` instead sends one JSON-string parameter.

#### Run input

`input` on [`start-orchestration-run`](#examples) seeds state under the `input` namespace, read with `{"var": "input.key"}`. Keys round-trip **verbatim** (`cycle_task` → `{"var": "input.cycle_task"}`). `input` is always seeded, so `{"var": "input.<name>"}` satisfies [static validation](#static-validation) regardless of `input_schema`; a **flat** `{"var": "<name>"}` is satisfied only by an upstream `state_mapping` write, never by run input.

### Parallel Execution

Nodes active in the same round run concurrently via `Promise.all`; their outputs and state mutations are applied sequentially afterwards. A node with several outgoing edges activates all targets in parallel.

### Activation Groups (Fan-In)

Edges may carry an `activation_group` name and an `activation_condition`:

| `activation_condition` | Behaviour                                                                                                                         |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `all` (default)        | The target node activates only after **every** edge in the group comes from a completed node.                                     |
| `any`                  | The target node activates as soon as **any** edge in the group comes from a completed node. Activated at most once per run.       |

Edges without an `activation_group` always pass through unconditionally.

### Cycle Detection

A cycle check runs at create/update ([Static Validation](#static-validation)) and before a run begins. `loop` nodes and the edges touching them are left out, so their iteration is not a cycle while any other cycle still is. The error names each cycle's nodes. A cycle reaching execution creates the run as `failed` with `error.code: "ORCHESTRATION_CYCLE_DETECTED"`.

### Nesting depth

Cycle detection is intra-graph, so it cannot see a graph naming itself in a `sub_orchestration` node, directly or through two graphs naming each other. Every run carries `orchestration_run_depth`: `0` for a caller-started run, one more than its parent's for a `loop` / `sub_orchestration` child. Starting a child past the bound **fails the run that tried to descend** with `ORCHESTRATION_RUN_DEPTH_LIMIT`, before the child's record exists; `error.meta` names the depth reached, the limit and `limit_source`.

The bound is the **smaller** of two numbers (a project can be stricter than the deployment, never looser):

| Bound | Where | Default |
| --- | --- | --- |
| `MAX_ORCHESTRATION_RUN_DEPTH` | deployment env var | 10 |
| [`max_orchestration_run_depth`](./projects.md) | the project | `null` (defer to the deployment's) |

Both are read when the child starts, not pinned on the root, so lowering the number stops a tree already recursing.

This bounds **recursion**, not total work: a `loop` fans out, so `N` children per level still permits `N^depth` runs; width is bounded by `parallelism` and the project's [`max_concurrent_runs`](#concurrency-limits). Since a child's failure fails its parent (below), the error reaches the run a caller reads.

### A child run's failure fails its parent

A `loop` / `sub_orchestration` child settling **non-success terminal** (`failed`, `cancelled`, `expired`) fails the node that started it and so the parent run, as a [workflow `on_enter` dispatch](./workflows.md) does. The parent's `error.code` is the **child's own code** where it has one; `error.meta` names the child run and node, so `parent_orchestration_run_id` walks down to the failure.

### A parked child parks its parent

A `loop` / `sub_orchestration` child that parks (`awaiting_input`, `sleeping`) parks the parent `awaiting_input` on that node:

```json
{
  "type": "child_run",
  "node_id": "sub",
  "prompt": "Node 'sub' waits for its child runs to settle.",
  "context": { "orchestration_run_ids": ["orr_..."] }
}
```

Resolve the child (its own `submit-human-input`, approval or wake). When every listed child has settled, the parent resumes from the node: it takes the child's `output` (a `loop`, its `results` in item order), or fails as [above](#a-child-runs-failure-fails-its-parent). A `loop` keeps starting its remaining batches while an item is parked.

- `submit-human-input` on the parent's node is `400 ORCHESTRATION_HUMAN_NODE_MISMATCH`: only the children's settle satisfies it.
- A parent [paused](#pausing-a-run) when its child settles stays parked; its `resume` takes the settled outcome instead of starting the child again.

### Static Validation

Graphs are validated **before** persistence: `create-orchestration` / `update-orchestration` reject an invalid graph with `400` (`code: "ORCHESTRATION_VALIDATION_FAILED"`), `error.meta` carrying the `problems` and `warnings` arrays of [validation problems](/docs/api#validation-problems). A `tool`, `poll` or `approval` node's `tool_id` and an `agent` node's `agent_id` must name a resource in the orchestration's own project (`400 TOOL_NOT_FOUND` / `AGENT_NOT_FOUND` with `meta.missing`). A run always belongs to the orchestration's project, whichever projects the caller can reach, and its nodes resolve their references there. `validate-orchestration` runs the same checks without persisting and returns `{ valid, problems, warnings }`.

**Problems (block create/update):**

| `code` | Check | Example |
| ------ | ----- | ------- |
| `MISSING_FIELD` | Node missing its required field | an `agent` node without `agent_id`, a `transform`/`condition` node without `expression`, a `poll` node without `exit_condition` or `interval`, a `tool` or `poll` node naming an `mcp` tool without `operation_id` |
| `TOOL_RUNS_ON_CLIENT` | A `tool` or `poll` node names a `client` tool, which cannot run server-side | |
| `WRONG_FIELD` | A field named for another node type | a `tool` node with `action` instead of `operation_id` |
| `INVALID_VALUE` | A field outside its accepted values | a `loop` node's `on_item_error` other than `fail` / `collect` |
| `FIELD_NOT_ALLOWED` | A field the node cannot take | `on_interrupted` on a node other than `tool`; `retry` beside `on_interrupted: unknown` (at `nodes[i].retry`) |
| `ITEM_VARIABLE_COLLISION` | A `loop` node's `input_mapping` key equal to its `item_variable` | `item_variable: "doc"` with `input_mapping: { "doc": ... }` |
| `INVALID_TYPE` | `nodes` is not an array | |
| `DUPLICATE_NODE_ID` | Duplicate node id | two nodes share `id: "a"` |
| `UNKNOWN_NODE` | Dangling edge | an edge whose `from`/`to` references a node that does not exist |
| `UNKNOWN_ERROR_CODE` | Error edge | an edge `condition: "error:<CODE>"` naming a code that is not an [error code](../error-codes.md) |
| `CYCLE` | Cycle (no `loop` node present) | `a → b → a` |
| `UNWRITTEN_STATE_KEY` | Unsatisfiable `input_mapping` reference | a `{"var": "x"}` whose `state.x` is never written by an upstream node, in a graph that declares an `input_schema` — declaring `x` in the schema does not help, since run input is only readable as `{"var": "input.x"}` |
| `NODE_NOT_UPSTREAM` | Unsatisfiable `nodes.<id>` reference | a `{"var": "nodes.ghost..."}` where `ghost` is not an earlier (upstream) node in the graph — checked regardless of `input_schema` |
| `RESERVED_STATE_KEY` | Reserved `nodes` namespace write | a `state_mapping` key (e.g. `"state.nodes.x"`) targets the engine-owned `nodes` state key |
| `UNSAFE_PATH_SEGMENT` | Prototype path segment | a `state_mapping` key has a `__proto__`, `constructor` or `prototype` segment |

**Warnings (never block):**

| `code` | Check | Example |
| ------ | ----- | ------- |
| `CONDITIONAL_STATE_KEY` | Conditional-branch state read | a node reads `{"var": "branch"}` that an upstream node writes only on one side of a `condition`, so it may be undefined when the node runs |

An unwritten `input_mapping` reference is an **error** only under a declared `input_schema` (a closed input contract); without one a parallel node's `state_mapping` may write the key first, so the graph stays permissive. An unwritten `{"var": "nodes.<id>..."}` reference is always an error.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine validate-orchestration \
  --nodes '[{"id":"a","type":"transform","expression":1,"state_mapping": { "state.step1": { "var": "output.result" } }},
            {"id":"b","type":"transform","expression":1,"input_mapping":{"val":{"var":"step1"}}}]' \
  --edges '[{"from":"a","to":"b"}]'
# → { "valid": true, "problems": [], "warnings": [] }
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.orchestrations.validateOrchestration({
  body: {
    nodes: [
      { id: 'a', type: 'transform', expression: 1, state_mapping: { 'state.step1': { var: 'output.result' } } },
      { id: 'b', type: 'transform', expression: 1, input_mapping: { val: { var: 'step1' } } },
    ],
    edges: [{ from: 'a', to: 'b' }],
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/orchestrations/validate \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "nodes": [
      {"id":"a","type":"transform","expression":1,"state_mapping": { "state.step1": { "var": "output.result" } }},
      {"id":"b","type":"transform","expression":1,"input_mapping":{"val":{"var":"step1"}}}
    ],
    "edges": [{"from":"a","to":"b"}]
  }'
```

</TabItem>
</Tabs>

### Versioning

The graph is versioned by the same append-only archive as [agent versions](./agents.md#versioning-and-staged-rollout) and [guardrail versions](./guardrails.md#versioning). Version 1 is written on create; every write that **changes** the graph increments `version` and archives it as an `OrchestrationVersion`. Versioned surface: `nodes`, `edges`, `state_schema`, `input_schema`, `output_mapping`. Metadata-only edits, structurally identical rewrites and restoring the live version archive nothing. `version_label` on a create or update tags the version that write creates; it is not part of the config.

A write may name the version it is changing (`expected_version`, or an `If-Match` header) and is refused with `409 VERSION_CONFLICT` when the resource has moved on — see [Concurrent Writes](../advanced/concurrent-writes.md).

**A run executes the version it started on.** `start-orchestration-run` stamps `version` onto the run as `orchestration_version`; every later step (wake, resume, redrive) resolves its topology from it. Editing never re-shapes a run in flight; the live graph is a **draft** for runs started from now on. To read a run's topology, fetch the version `orchestration_version` names:

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine get-orchestration-run --orchestration-run-id "$RUN_ID"
# → { "orchestration_version": 3, ... }

naturali-engine get-orchestration-version --orchestration-id "$ORCH_ID" --version 3
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const run = await naturaliEngine.orchestrations.getOrchestrationRun({
  path: { orchestration_run_id: RUN_ID },
});
if (run.error) throw new Error(JSON.stringify(run.error));
// → { orchestration_version: 3, ... }

const { data, error } = await naturaliEngine.orchestrations.getOrchestrationVersion({
  path: { orchestration_id: ORCH_ID, version: 3 },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl https://api.example.com/api/v1/orchestration-runs/$RUN_ID \
  -H "Authorization: Bearer <token>"
# → { "orchestration_version": 3, ... }

curl https://api.example.com/api/v1/orchestrations/$ORCH_ID/versions/3 \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>

Versions: `list-orchestration-versions`, `get-orchestration-version`, `restore-orchestration-version`.

**Restore appends, it does not rewind.** Restoring v1 at v2 writes v1's graph back as **v3**; a run pinned to v2 still resolves its graph. Only the graph rolls back; `name` and `description` are untouched. A restored graph passes the same static validation. Restore does not re-check node references, and a run resolves each one when it reaches the node, so restoring a graph whose target was deleted succeeds and surfaces as a failed run.

Pinning is per run: a `loop` / `sub_orchestration` node starts a **new** child run pinned to the child's version at that moment, so editing a sub-orchestration reaches iterations not yet started. Version parent and child together to freeze a nested pipeline.

### Node Executions

Every node attempt persists a [NodeExecution](#nodeexecution) record: resolved `input_mapping`, `output` artifact, `status`, and on failure the structured `error`, written even when the node throws, so the record shows which node failed, with what input, and why.

[`GET /api/v1/orchestration-runs/{orchestration_run_id}/node-executions`](/docs/api/orchestrations/list-orchestration-run-node-executions) pages them oldest first ([list envelope](../api/index.md#pagination); default `limit` 50, max 100), retries and skipped nodes included. Guarded by `orchestrations:GetRun`; a run read, run list, run write response or `orchestration_runs.*` webhook payload carries none. A node paused for human input is `status: "requires_action"`; when `submit-human-input` satisfies it, the same record becomes `completed` with the payload as `output` (a re-entered pause reuses the record). On completion, nodes never reached (an un-traversed condition branch, an activation group that never fired) are `status: "skipped"` with `null` `input`/`output`/timestamps ([Conditional Branching in Orchestrations](/docs/tutorials/conditional-orchestration)). Reading a finished run: [Orchestrate a Sonnet - Step 9 (Inspect the run state)](/docs/tutorials/orchestrate-a-sonnet#step-9--inspect-the-run-state).

### Run usage

Every generation an `agent` node dispatches meters against the run: its [usage](./usage.md) event carries `orchestration_run_id` and the dispatching `node_id`. `get-orchestration-run` rolls it up as `usage`; the per-event breakdown is [`GET /api/v1/usage/receipt?orchestration_run_id=…`](/docs/api/usage/get-usage-receipt) ([Receipts](./usage.md#receipts-and-reconciliation)). A [trigger](./triggers.md)-started run propagates the trigger id onto every in-run generation's usage event, so spend also rolls up per trigger (`?trigger_id=`).

**Per node.** Each receipt line carries `node_id`: the `llm_tokens` line of an `agent` node's generation and the `compute_execution` line of every node execution.

**Nested runs are metered on the child and roll up to the parent.** A `loop` / `sub_orchestration` child's usage events carry the *child's* `orchestration_run_id`. On the single-run read:

- **`usage`** — subtree included; a `loop` over 100 items reports all 100 children.
- **`usage_own`** — this run's own nodes only.

Children: [`GET /api/v1/orchestration-runs?parent_orchestration_run_id=…`](/docs/api/orchestrations/list-orchestration-runs); each names its starter (`parent_orchestration_run_id`, `parent_node_id`).

:::caution Summing `usage` over a list double-counts
`usage` spans a subtree, so a child's spend appears twice in a list holding it and its parent. Total over caller-started runs only:

```
GET /api/v1/orchestration-runs?nested=false
```

`nested=true` gives the complement — every run started by another run, across all parents.
:::

The [receipt](./usage.md#receipts-and-reconciliation) stays self-only: its lines carry a `node_id`, and a child's nodes belong to another graph.

Usage is metered as each generation settles: read the roll-up from `get-orchestration-run`, not the `start-orchestration-run` response, which can carry `usage: null` even with `wait: true`.

### Reaching an agent node's generation

An `agent` node's [node execution](#node-executions) artifact is the final answer (`{ content, object }`); reasoning, tool calls and token usage live on the [generation](./generations.md), which is stamped with `orchestration_run_id`, `node_id` and `node_attempt`. The generation runs for the actor the run serves: the one whose turn started the run ([Work an actor's turn starts](./actors.md#work-an-actors-turn-starts)), so its `actor_id` and the memories it reads are that actor's. Filter the generations list:

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
# every generation this run's agent nodes produced
naturali-engine list-generations --orchestration-run-id run_abc123

# one node's — one row per attempt if a retry policy re-ran it
naturali-engine list-generations --orchestration-run-id run_abc123 --node-id summarize
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
// every generation this run's agent nodes produced
const all = await naturaliEngine.generations.listGenerations({
  query: { orchestration_run_id: 'run_abc123' },
});
if (all.error) throw new Error(JSON.stringify(all.error));

// one node's — one row per attempt if a retry policy re-ran it
const { data, error } = await naturaliEngine.generations.listGenerations({
  query: { orchestration_run_id: 'run_abc123', node_id: 'summarize' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
# every generation this run's agent nodes produced
curl "https://api.example.com/api/v1/generations?orchestration_run_id=run_abc123" \
  -H "Authorization: Bearer <token>"

# one node's — one row per attempt if a retry policy re-ran it
curl "https://api.example.com/api/v1/generations?orchestration_run_id=run_abc123&node_id=summarize" \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>

`node_attempt` equals the `attempt` on the matching [node execution](#node-executions) record, pairing a [retried](#retry-policy) node exactly.

Each generation carries its own `trace_id` for the full [trace](./traces.md) of that turn. The run's `trace_id` is the trace of its first agent node, later nodes as children, not a per-node handle.

### Run Tool Context

`start-orchestration-run` accepts a `tool_context` bag, the same contract as an [agent generation or session](../advanced/tool-context.md): each key/value pair becomes one prefixed context header on every `http`, `mcp` and `builtin` tool call the run makes, so a per-user credential reaches the tools without living in the graph.

The bag is **write-only**: it is accepted at run start and never returned on a run read, because what it carries is a credential and a run is a record every principal who may read runs can read. It does not outlive the work either — the bag is cleared once the run reaches a terminal state (`completed`, `failed`, `cancelled` or `expired`), the same way an [eval run's](evaluations.md#run-tool-context) is.

It is stored **on the run** and re-read at every step (queued start, scheduler wake, human/approval resume, crash redrive) and inherited in full by `loop` / `sub_orchestration` children unless the node sets [`context_keys`](#narrowing-what-a-child-run-inherits) or, on a `loop`, [`item_tool_context`](#per-item-tool-context). Header name = the deployment's [context prefix](../advanced/tool-context.md#configuring-the-header-prefix) + the key **verbatim**; an invalid or colliding key is `400 INVALID_TOOL_CONTEXT_KEY` at start time, before any run is created; the reserved identity keys (`session_id`, `actor_id`, `actor_external_id`) are stripped. It reaches an `agent` node's generation and a `tool` or `poll` node's direct call; such a tool resolves its `{{context:}}` headers and [`preset_parameters`](../advanced/tool-context.md#pinning-a-parameter-to-the-runs-value) from the run's bag.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine start-orchestration-run \
  --orchestration-id "$ORCH_ID" \
  --tool-context '{"ocaToken":"eyJhbGciOiJIUzI1NiJ9.abc"}' \
  --input '{"question":"what is my balance?"}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.orchestrations.startOrchestrationRun({
  body: {
    orchestration_id: ORCH_ID,
    tool_context: { ocaToken: 'eyJhbGciOiJIUzI1NiJ9.abc' },
    input: { question: 'what is my balance?' },
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/orchestration-runs \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "orchestration_id": "'"$ORCH_ID"'",
    "tool_context": {"ocaToken":"eyJhbGciOiJIUzI1NiJ9.abc"},
    "input": {"question":"what is my balance?"}
  }'
```

</TabItem>
</Tabs>

#### Narrowing what a child run inherits

`context_keys` on a `loop` or `sub_orchestration` node bounds what the child inherits, as [the same field on a tool](tools.md#scoping-which-context-keys-reach-a-tool) bounds what egresses to it:

```json
{
  "id": "enrich",
  "type": "sub_orchestration",
  "orchestration_id": "orch_shared_enrichment",
  "context_keys": ["tenant"]
}
```

A run carrying `{"ocaToken": "…", "tenant": "acme"}` hands that child `tenant` only. Rules match the tool-level allowlist: omitted inherits everything, `[]` nothing, matching is case-insensitive (an entry names a header), and an entry outside the header-name grammar is `400 INVALID_TOOL_CONTEXT_KEY` at write time. A child re-derives `session_id`, `actor_id` and `actor_external_id` per generation regardless of the list.

### Run Metadata

`start-orchestration-run` accepts a `metadata` bag: caller-owned annotations (tenant, dispatch batch, ticket) stored on the run and returned verbatim by every read, the list included. Unlike `input`:

- **Nothing merges it into run state.** No node sees it, no `{ "var": … }` reads it, a strict `input_schema` never has to tolerate it.
- **The server writes nothing here; no key is reserved.** `status`, `orchestration_version`, `trace_id`, `usage`, `artifacts`, `input`, `state` are fields of their own.

It survives every drive (queued start, scheduler wake, human or approval resume, crash redrive). A non-object `metadata` is `400 VALIDATION_FAILED` at start time; no run is created. Unlike `tool_context`, it is **not** inherited by `loop` / `sub_orchestration` children; pass one per child through the graph.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine start-orchestration-run \
  --orchestration-id "$ORCH_ID" \
  --metadata '{"tenant_account_id":"42","dispatch_batch":"nightly-2026-08-25"}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.orchestrations.startOrchestrationRun({
  body: {
    orchestration_id: ORCH_ID,
    metadata: { tenant_account_id: '42', dispatch_batch: 'nightly-2026-08-25' },
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/orchestration-runs \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "orchestration_id": "'"$ORCH_ID"'",
    "metadata": {"tenant_account_id":"42","dispatch_batch":"nightly-2026-08-25"}
  }'
```

</TabItem>
</Tabs>

Filtering runs by a metadata key is not supported; filter client-side.

### Human Nodes

At a `human` node the run pauses and the run read carries `required_action`:

```json
{
  "required_action": {
    "type": "human_input",
    "node_id": "approval",
    "prompt": "Please approve or reject."
  }
}
```

`required_action.type`: `human_input` for a `human` node, `webhook_receive` for a `webhook` node in `mode: "receive"`, `paused` for an [operator pause](#pausing-a-run) (no node; carries a `reason`). The first two resume via [`POST /orchestration-runs/{id}/human-input`](/docs/api/orchestrations/submit-human-input) with the paused `node_id`; webhook-receive nodes have no separate callback endpoint.

### Approval Nodes

An `approval` node proposes a guarded tool call, opens an [approval decision](./deciders.md#approvals) (`source: { type: "orchestration_run", id, node }`) and pauses with `required_action.type: "approval"` (`decision_id`, `expires_at`). It resumes **only** when a person answers that decision with [`POST /api/v1/decisions/{decision_id}/answer`](/docs/api/deciders/answer-decision), or on server-side expiry (an expired decision never executes).

`arguments`, `reasoning`, `evidence` and `predicted_impact` mappings are resolved against run state and **frozen** onto the decision when it opens. The decision (`approved` | `rejected` | `expired`) is the node's branch label:

- Edges labeled `condition: "approved"` / `"rejected"` / `"expired"` route by decision.
- An **unlabeled** edge follows **only on approval**.
- A `rejected` / `expired` decision with no edge matching it fails the run: `status: failed`, `error.code` `ORCHESTRATION_APPROVAL_REJECTED` / `ORCHESTRATION_APPROVAL_EXPIRED`, `error.meta` naming `decision_id` and `node_id`. A parent run, a [workflow `on_enter` dispatch](./workflows.md) and a playbook node read it as any failed run.

### Common Errors

| Code                              | Status | Cause                                                                                       | What to do                                                                                                 |
| ---------------------------------- | ------ | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `ACTION_NOT_HELD`                  | `403`  | The graph names an agent, tool or orchestration the writer may not start                      | Name a target you may start (`meta.action` on `meta.resource`), or have a caller who may write it |
| `ORCHESTRATION_VALIDATION_FAILED`  | `400`  | `create-orchestration`/`update-orchestration` rejected an invalid graph                       | Read `error.meta.problems`, or call `validate-orchestration` first — see [Static Validation](#static-validation) |
| `ORCHESTRATION_CYCLE_DETECTED`     | —      | A cycle reached execution (graphs with a cycle are normally rejected at validation time)      | Remove the cycle, or use a `loop` node if the repetition is intentional — see [Cycle Detection](#cycle-detection) |
| `ORCHESTRATION_NODE_FAILED`        | `422`  | A node could not execute as declared — a missing required field (an `agent` node without `agent_id`, a `delay` without `duration`), or an unsupported result (an `agent` node whose response streamed) | Inspect the failing node's [node execution](#node-executions) record for the exact `error` — see [Node Executions](#node-executions) |
| _the underlying code_              | varies | A node threw while executing. The originating error propagates **unchanged** rather than being wrapped — a referenced `agent_id`/`tool_id` that no longer exists surfaces `RESOURCE_NOT_FOUND`, and a failing `http` tool surfaces that tool's own error | Do not key error handling on `ORCHESTRATION_NODE_FAILED` for these; read the failing node's `error.code` from its [node execution](#node-executions) record |
| `ORCHESTRATION_POLL_EXHAUSTED`     | —      | A `poll` node's `max_iterations` was reached with `failOnTimeout: true`                       | Raise `max_iterations`/`interval`, or handle `conditionMet: false` downstream instead of setting `failOnTimeout` — see [Polling](#polling) |
| `ORCHESTRATION_RUN_DEPTH_LIMIT`    | `409`  | Starting the next `loop` / `sub_orchestration` child would nest past the effective bound — usually a graph naming itself, directly or through a cycle of two graphs | Walk `parent_orchestration_run_id` up from the failed run to find the node that re-enters a graph already in the chain; raise the project's `max_orchestration_run_depth` only if the composition is legitimately that deep — see [Nesting depth](#nesting-depth) |
| `ORCHESTRATION_APPROVAL_REJECTED`  | `422`  | An `approval` node, or a `tool` node a class-C guardrail held, was rejected and no `condition: "rejected"` edge leaves it | Add a `rejected` edge from `error.meta.node_id` to handle the refusal — see [Approval nodes](#approval-nodes) |
| `ORCHESTRATION_NODE_OUTCOME_UNKNOWN` | `422` | A `tool` node with `on_interrupted: unknown` was found interrupted with no recorded result, and no `condition: "unknown"` edge leaves it | Check with the receiving service whether the call under `error.meta.idempotency_key` took effect; add an `unknown` edge from `error.meta.node_id` to route it — see [Interrupted tool nodes](#interrupted-tool-nodes) |
| `ORCHESTRATION_APPROVAL_EXPIRED`   | `422`  | The same node's approval expired undecided and no `condition: "expired"` edge leaves it | Add an `expired` edge from `error.meta.node_id`, or widen the approval window (`expires_in`) — see [Approval nodes](#approval-nodes) |
| `ORCHESTRATION_NESTED_RUN_FAILED`  | `422`  | A `loop` / `sub_orchestration` child settled `failed`/`cancelled`/`expired` carrying no code of its own | Read the child run (`parent_orchestration_run_id` points back at this one) — a child that *does* carry a code fails its parent under that code instead — see [A child run's failure fails its parent](#a-child-runs-failure-fails-its-parent) |
| `IDEMPOTENCY_KEY_REUSED`           | `409`  | An `idempotency_key` was reused with a different `orchestration_id`, `input`, `tool_context` or `metadata`                    | Send the changed request under a new key; repeating the original body under this key replays the run it already names — see [Starting a run at most once](#starting-a-run-at-most-once) |
| `ORCHESTRATION_RUN_NOT_PAUSABLE`   | `409`  | The run has already settled, so there is nothing left to pause                                | Nothing to do — a settled run keeps its result; pause only applies while a run is `queued`, `running`, `sleeping` or `awaiting_input` — see [Pausing a run](#pausing-a-run) |
| `ORCHESTRATION_RUN_PAUSED`         | `409`  | `submit-human-input` was called while an operator pause is in force                           | Resume the run first, then submit the payload — an operator pause is not liftable by satisfying the node behind it — see [Pausing a run](#pausing-a-run) |

**A run stuck non-terminal:** `queued` — no worker claimed its task; confirm one runs (the API process does unless `ORCHESTRATION_WORKER_DISABLED=true`). `sleeping` — a `delay`/`poll` wait or retry backoff (`active_nodes` names the node); resumes on its own. `awaiting_input` — waits for `submit-human-input`, or [`resume-orchestration-run`](#pausing-a-run) when `required_action.type` is `paused`, or the runs in `required_action.context.orchestration_run_ids` when it is `child_run`. `running` too long self-heals: the reaper reclaims the run once its lease is older than `ORCHESTRATION_RUN_LEASE_TTL_MS` ([Durable Background Execution](#durable-background-execution)).

### Who may act on an orchestration

Every route that acts on one orchestration — read it, change it, delete it, read
or restore its [versions](#versioning) — is authorized against **that
orchestration's** SRN, `srn:project/<project_id>/orchestration/<orchestration_id>`,
not against the project; a route acting on one of its **runs** against the run's
name under it, `…/orchestration/<orchestration_id>/orchestration_run/<orchestration_run_id>`
([child resources](./iam.md#resource-types)). A policy may therefore name the
orchestrations it covers:

```json
{
  "statement": [
    {
      "effect": "Allow",
      "action": ["orchestrations:GetRun", "orchestrations:CancelRun"],
      "resource": ["srn:project/proj_V1StGXR8Z5jdHi6B/orchestration/orch_V1StGXR8Z5jdHi6B"]
    }
  ]
}
```

A run's name sits under its orchestration's, so the statement above covers every
run of that orchestration and no run of another; one naming
`…/orchestration_run/<orchestration_run_id>` covers that run alone.

Refusals keep the shapes [IAM](./iam.md#what-a-denial-looks-like) defines: a read the caller may not perform, and sees through no other read it holds, is `404` (`ORCHESTRATION_NOT_FOUND`, or `ORCHESTRATION_RUN_NOT_FOUND` on a run route), a write is `403`. A resource outside a scoped credential's project is `404` to it on every route, and `403 API_KEY_PROJECT_SCOPE` only answers a request that names another project. A write on a resource in a project none of the caller's policies name is `404` too — the same answer their read would get, so a refusal never confirms existence across a tenant boundary.

[`GET /api/v1/orchestrations`](/docs/api/orchestrations/list-orchestrations) asks whether the caller may list in a project at all, so a policy that names individual orchestrations grants no listing. [`GET /api/v1/orchestration-runs`](/docs/api/orchestrations/list-orchestration-runs) is checked on one orchestration's runs with `orchestration_id`, `…/orchestration/<orchestration_id>/orchestration_run`, else on every orchestration's, `…/orchestration/*/orchestration_run`, and shows only the runs evaluation allows. Starting a run ([`POST /api/v1/orchestration-runs`](/docs/api/orchestrations/start-orchestration-run)) is project-scoped for the same reason — it names its orchestration in the body, not in the path.

## Configuration

| Environment Variable | Required | Description |
| --- | --- | --- |
| `MAX_ORCHESTRATION_RUN_DEPTH` | No | `loop` / `sub_orchestration` nesting levels a run tree may reach before the next child is refused (default `10`). A project's `max_orchestration_run_depth` can be stricter, never looser. See [Nesting depth](#nesting-depth). |
| `ORCHESTRATION_SCHEDULER_INTERVAL_MS` | No | Scheduler tick interval in ms (default `5000`). |
| `ORCHESTRATION_RUN_LEASE_TTL_MS` | No | How long a `running` run's lease is valid before the reaper may reclaim it, in ms (default `600000`). Must exceed the longest single round of node execution. |
| `ORCHESTRATION_WORKER_INTERVAL_MS` | No | Worker loop tick interval in ms (default `5000`). |
| `ORCHESTRATION_TASK_LEASE_TTL_MS` | No | How long a claimed queue task's lease is valid before it may be redelivered, in ms (default `60000`). A worker re-arms it every third of this while it drives, so the figure bounds how long a stopped worker's task waits, not how long a node may take. |
| `ORCHESTRATION_WORKER_DISABLED` | No | Set to `true` to keep the API process request-only, leaving the queue to a dedicated worker. |
| `ORCHESTRATION_WORKER_BATCH` | No | Maximum tasks a worker claims per tick (default `10`). |
| `ORCHESTRATION_WORKER_CONCURRENCY` | No | Global cap on simultaneously claimed, unacked tasks per worker process (unset = no cap). See [Concurrency limits](#concurrency-limits). |
| `ORCHESTRATION_QUEUE_DRIVER` | No | Queue backend: `postgres` (default) or `sqs`. An unknown value is rejected at startup. |
| `ORCHESTRATION_QUEUE_SQS_QUEUE_URL` | With `sqs` | The SQS queue URL tasks are published to and received from. |
| `ORCHESTRATION_QUEUE_SQS_REGION` | No | Region for the SQS client (falls back to `AWS_REGION`, then `us-east-1`). |
| `ORCHESTRATION_QUEUE_SQS_ENDPOINT` | No | Override the SQS endpoint (LocalStack / ElasticMQ). Credentials otherwise resolve through the standard AWS provider chain. |
| `ORCHESTRATION_WORKER_HEARTBEAT_FILE` | No | Where a standalone worker publishes its liveness heartbeat. Unset (the default for the in-API worker) writes nothing. |
| `ORCHESTRATION_WORKER_HEARTBEAT_STALE_MS` | No | How old the heartbeat may be before the worker healthcheck fails (default `30000`). Must exceed `ORCHESTRATION_WORKER_INTERVAL_MS`. |

## Examples

### Create a sequential pipeline

`fetch` maps `output.text`, a field of the tool's own result ([Node artifacts](#node-artifacts)); substitute yours.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-orchestration \
  --project-id "$PROJECT_ID" \
  --name "fetch-and-summarize" \
  --nodes '[
    {"id":"fetch","type":"tool","tool_id":"tool_abc","state_mapping": { "state.raw": { "var": "output.text" } }},
    {"id":"summarise","type":"agent","agent_id":"agent_xyz","input_mapping":{"prompt":{"var":"raw"}},"state_mapping": { "state.summary": { "var": "output.content" } }}
  ]' \
  --edges '[{"from":"fetch","to":"summarise"}]'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';
const naturaliEngine = new NaturaliEngineClient({ baseUrl: 'https://api.example.com', token: 'sk_...' });

const { data, error } = await naturaliEngine.orchestrations.createOrchestration({
  body: {
    project_id: 'proj_ABC',
    name: 'fetch-and-summarize',
    nodes: [
      {
        id: 'fetch',
        type: 'tool',
        tool_id: 'tool_abc',
        state_mapping: { 'state.raw': { var: 'output.text' } },
      },
      {
        id: 'summarise',
        type: 'agent',
        agent_id: 'agent_xyz',
        input_mapping: { prompt: { var: 'raw' } },
        state_mapping: { 'state.summary': { var: 'output.content' } },
      },
    ],
    edges: [{ from: 'fetch', to: 'summarise' }],
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/orchestrations \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "project_id": "proj_ABC",
    "name": "fetch-and-summarize",
    "nodes": [
      {
        "id": "fetch",
        "type": "tool",
        "tool_id": "tool_abc",
        "state_mapping": { "state.raw": { "var": "output.text" } }
      },
      {
        "id": "summarise",
        "type": "agent",
        "agent_id": "agent_xyz",
        "input_mapping": {"prompt": {"var": "raw"}},
        "state_mapping": { "state.summary": { "var": "output.content" } }
      }
    ],
    "edges": [{"from": "fetch", "to": "summarise"}]
  }'
```

</TabItem>
</Tabs>

### Start a run

Returns `status: "queued"`; `wait: true` (`--wait`) blocks until the run settles ([Durable Background Execution](#durable-background-execution)).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
# Background (default): returns a queued run immediately
naturali-engine start-orchestration-run \
  --orchestration-id orch_01 \
  --input '{"query": "summarize Q1 revenue"}'

# Synchronous: block until the run completes or pauses
naturali-engine start-orchestration-run \
  --orchestration-id orch_01 \
  --input '{"query": "summarize Q1 revenue"}' \
  --wait
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.orchestrations.startOrchestrationRun({
  // omit `wait` (or pass false) for background execution
  body: { orchestration_id: 'orch_01', input: { query: 'summarize Q1 revenue' }, wait: true },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/orchestration-runs \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"orchestration_id": "orch_01", "input": {"query": "summarize Q1 revenue"}, "wait": true}'
```

</TabItem>
</Tabs>

### List a run's node executions

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-orchestration-run-node-executions --orchestration-run-id run_abc123
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.orchestrations.listOrchestrationRunNodeExecutions({
  path: { orchestration_run_id: 'run_abc123' },
});
if (error) throw new Error(JSON.stringify(error));
// data.data is oldest first, one record per node attempt
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl https://api.example.com/api/v1/orchestration-runs/run_abc123/node-executions \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>

### Pause and resume a run

See [Pausing a run](#pausing-a-run).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine pause-orchestration-run \
  --orchestration-run-id orch_run_01 \
  --reason "credit balance went negative"

naturali-engine resume-orchestration-run --orchestration-run-id orch_run_01
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.orchestrations.pauseOrchestrationRun({
  path: { orchestration_run_id: 'orch_run_01' },
  body: { reason: 'credit balance went negative' },
});
if (error) throw new Error(JSON.stringify(error));

await naturaliEngine.orchestrations.resumeOrchestrationRun({
  path: { orchestration_run_id: 'orch_run_01' },
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/orchestration-runs/orch_run_01/pause \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"reason": "credit balance went negative"}'

curl -X POST https://api.example.com/api/v1/orchestration-runs/orch_run_01/resume \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>

### Parallel fan-out and fan-in

`branch_a` and `branch_b` run concurrently after `start`; `merge` waits for **both** via a shared `activation_group` with `activation_condition: "all"`:

```json
{
  "nodes": [
    { "id": "start", "type": "transform", "expression": { "var": "query" } },
    { "id": "branch_a", "type": "agent", "agent_id": "agent_a", "state_mapping": { "state.a": { "var": "output.content" } } },
    { "id": "branch_b", "type": "agent", "agent_id": "agent_b", "state_mapping": { "state.b": { "var": "output.content" } } },
    { "id": "merge", "type": "transform", "expression": { "cat": [{ "var": "a" }, { "var": "b" }] } }
  ],
  "edges": [
    { "from": "start", "to": "branch_a" },
    { "from": "start", "to": "branch_b" },
    { "from": "branch_a", "to": "merge", "activation_group": "join", "activation_condition": "all" },
    { "from": "branch_b", "to": "merge", "activation_group": "join", "activation_condition": "all" }
  ]
}
```

### Condition-based routing

Edges carry `condition: "<label>"`; unselected nodes are recorded `skipped`. Walkthrough: [Conditional Branching in Orchestrations](/docs/tutorials/conditional-orchestration).

```json
{
  "nodes": [
    {
      "id": "check",
      "type": "condition",
      "expression": { "if": [{ ">": [{ "var": "score" }, 0.8] }, "high", "low"] }
    },
    { "id": "high_path", "type": "agent", "agent_id": "agent_high" },
    { "id": "low_path", "type": "agent", "agent_id": "agent_low" }
  ],
  "edges": [
    { "from": "check", "to": "high_path", "condition": "high" },
    { "from": "check", "to": "low_path", "condition": "low" }
  ]
}
```

### Agent Squad

Agents plus their coordinating orchestration deploy as one [Formation](./formations.md) stack. A node's `agent_id` takes a [`ref` expression](./formations.md#ref-expressions) to an agent in the same template, resolved to the physical `agent_...` ID before the orchestration is created. Node fields are snake_case (`agent_id`, `input_mapping`, `state_mapping`), as in REST. Full build: [Create an Agent Squad](/docs/tutorials/create-an-agent-squad).
