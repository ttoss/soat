---
description: 'State-machine definitions (workflows) and the durable, stateful work items that live in them (tasks).'
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Workflows & Tasks

A **workflow** is a state machine (states, transitions, guards, per-state automation); a **task** is a durable item moving through it over time, backward included.

## Overview

The workflow is the versioned definition; the task is a durable instance that does not terminate on its own and can revisit states. An [orchestration](./orchestrations.md) is a forward-only DAG that runs and ends; a workflow is a state graph a task lives in (statuses, guarded transitions, a kanban board, backward moves). They compose: a state may **dispatch** an orchestration, an agent or a single tool call. [Choosing an Automation Model](/docs/advanced/choosing-an-automation-model) compares them, starting with [whether the work needs a graph at all](/docs/advanced/choosing-an-automation-model#step-0--you-may-need-neither); a workflow is the [graph layer](/docs/agent-system-layers), built last.

- **`states`** — board columns. Exactly one is `initial`; any number are `terminal` (entering one closes the task). A `kind: human` state never dispatches: the task parks until a principal fires a transition. A state may declare `on_enter` automation ([Per-state automation](#per-state-automation-on_enter)).
- **`transitions`** — named, directional moves `from` listed states `to` one destination. Backward moves are ordinary transitions.

Creating a task places it in the `initial` state (or a named `state`, [Alternate entry points](#alternate-entry-points)) and fires its `on_enter`. Every later move (human, API, agent via MCP, automation outcome) goes through the single **transition** operation, so guards and the audit trail cannot be bypassed; `state` is never directly writable. [`GET /tasks?workflow_id=…&state=…`](/docs/api/tasks/list-tasks) is one board column.

> See the [Permissions Reference](../permissions.md#workflows) for the
> `workflows:` action strings and [#tasks](../permissions.md#tasks) for the
> `tasks:` action strings.

How authority is formed, stored and narrowed: [The Permission Model](../advanced/permission-model.md).

## Related Tutorials

- [Write a Sonnet with a Workflow](/docs/tutorials/orchestrate-a-sonnet-with-workflows) — agent-driven states, a human review, a backward move
- [Close the Monthly Books - Step 8 (Define the close period as a workflow)](/docs/tutorials/close-the-monthly-books#step-8--define-the-close-period-as-a-workflow) — a guarded, approval-gated transition beside an orchestration

## Data Model

### Workflow

| Field            | Type           | Description                                                                                                            |
| ---------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `id`             | string         | Public identifier (`wfl_…`)                                                                                            |
| `project_id`     | string         | Owning project (hard security boundary)                                                                                |
| `name`           | string         | Human-readable name, unique per project                                                                                |
| `description`    | string \| null | Optional description                                                                                                   |
| `version`        | integer        | Incremented on every write that changes the state machine; prior versions are archived (see [Versioning](#versioning)) |
| `states`         | array          | State definitions (see below)                                                                                          |
| `transitions`    | array          | Allowed moves (see below)                                                                                              |
| `payload_schema` | object \| null | Optional JSON Schema every task payload must satisfy, enforced as written                                              |
| `created_at`     | string         | ISO 8601 creation timestamp                                                                                            |
| `updated_at`     | string         | ISO 8601 last-updated timestamp                                                                                        |

#### State

| Field           | Type            | Description                                                                                                                                                    |
| --------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`          | string          | Unique within the workflow                                                                                                                                     |
| `initial`       | boolean         | Exactly one state must be `true` — where new tasks start                                                                                                       |
| `terminal`      | boolean         | Entering a terminal state closes the task (`status: closed`)                                                                                                   |
| `kind`          | string \| null  | `human` marks a parking state that never dispatches                                                                                                            |
| `on_enter`      | object \| null  | Automation fired when a task enters this state (see below)                                                                                                     |
| `stalled_after` | integer \| null | Seconds a task may sit in this state before a `tasks.stalled` event fires (positive integer, or null to never stall). See [Stall detection](#stall-detection). |
| `max_tasks`     | integer \| null | Most open tasks the state holds (positive integer; refused on a terminal state), or null for no limit. See [State capacity](#state-capacity).                  |

#### Transition

| Field               | Type           | Description                                                                                                                                                        |
| ------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name`              | string         | Unique within the workflow; the name a caller fires                                                                                                                |
| `from`              | string[]       | Source states this transition is valid from                                                                                                                        |
| `to`                | string         | The single destination state                                                                                                                                       |
| `guard`             | object \| null | [JSON Logic](../advanced/expressions-and-templating.md#json-logic) over `{task, transition, principal}`; a false result rejects the move with `TASK_GUARD_REJECTED`                               |
| `requires_approval` | boolean        | Gate the move behind a human approval. Firing it parks a pending approval instead of transitioning. See [Approval-gated transitions](#approval-gated-transitions). |
| `fire_on`           | string \| null | `unblocked` or `unheld`: the engine fires the transition itself at that dependency moment. See [Dependency-fired transitions](#dependency-fired-transitions).      |

Only defined transitions fire; an any-state transition lists every state in `from`.

### Task

| Field                    | Type               | Description                                                                                                                                                                                                                                                                      |
| ------------------------ | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                     | string             | Public identifier (`task_…`)                                                                                                                                                                                                                                                     |
| `project_id`             | string             | Owning project (hard security boundary)                                                                                                                                                                                                                                          |
| `workflow_id`            | string             | The workflow definition this task is bound to                                                                                                                                                                                                                                    |
| `workflow_version`       | integer            | The workflow version this task runs on, fixed when the task was created and changed only by a [migration](#migrating-a-task-to-a-newer-version)                                                                                                                                  |
| `title`                  | string             | Human-readable label                                                                                                                                                                                                                                                             |
| `state`                  | string             | Current state name. Read-only — moved only via a transition                                                                                                                                                                                                                      |
| `status`                 | `open` \| `closed` | `closed` once the task enters a `terminal` state                                                                                                                                                                                                                                 |
| `payload`                | object             | Caller-owned task data; input to guards and dispatch `input_mapping`s. The engine never writes into it except declared `payload_writes`                                                                                                                                          |
| `metadata`               | object             | Caller-owned annotations, set at creation and replaced by an update; invisible to guards and to `payload_writes` (see [Task metadata](#task-metadata) and [Tags and metadata](iam.md#tags-and-metadata))                                                                         |
| `last_result`            | any \| null        | Server-owned, read-only: the result of the current state's last completed dispatch, overwritten on every dispatch. Guards read it as `task.last_result`                                                                                                                          |
| `assignee`               | string \| null     | Informational in v1 (a user or actor public ID; not interpreted by the engine)                                                                                                                                                                                                   |
| `priority`               | string \| null     | `very_high` \| `high` \| `medium` \| `low` \| `very_low`, or `null` when nobody prioritised the task. A person's assertion, never derived; guards read it as `task.priority` (see [Task priority](#task-priority))                                                               |
| `hold_until`             | string \| null     | ISO 8601 instant the task is held until; it is blocked while the instant is ahead (see [Holding a task until a date](#holding-a-task-until-a-date))                                                                                                                              |
| `hold_reason`            | string \| null     | Why the task is held; `null` without a hold                                                                                                                                                                                                                                      |
| `active_dispatch`        | object \| null     | `{ kind, id, status }` of the current state's dispatch, if any — plus `attempt` while a `retry` policy is in effect, and `started_at` on a running `tool_call`. `kind` is `generation`, `orchestration_run` or `tool_call`; a `tool_call` always carries a null `id`, since a direct tool call leaves no addressable record |
| `automation_status`      | string \| null     | `running` \| `completed` \| `failed` \| `unrouted` for the current state's dispatch, `paused` when an operator pause suppressed it before it ran (see [Pausing a task](#pausing-a-task)), or `unknown` when an interrupted tool call settled unknown with no `on_unknown` (see [Interrupted tool calls](#interrupted-tool-calls))                                                                                      |
| `pause_requested_at`     | string \| null     | ISO 8601 instant an operator paused this task's automation, or `null` when no pause is in force (see [Pausing a task](#pausing-a-task))                                                                                                                                          |
| `pause_reason`           | string \| null     | The reason supplied with the pause, when one was                                                                                                                                                                                                                                 |
| `automation_chain_depth` | integer            | Server-owned, read-only: how many machine-driven transitions have run back-to-back with no outside intervention. Reset to `0` by any move a person, a plain API key, or an approval resolution makes. See [The automation chain budget](#the-automation-chain-budget)            |
| `pending_transition`     | string \| null     | Name of a `requires_approval` transition parked awaiting a human decision; null otherwise                                                                                                                                                                                        |
| `pending_decision_id`    | string \| null     | The [decision](./deciders.md#approvals) holding that transition's `approval` question; null otherwise |
| `readiness`              | object             | Server-owned, computed on every read: `{ blocked, blocked_by, blocked_by_count, blocked_by_kinds, unblocks, dependent_states }`. See [Task dependencies](#task-dependencies)                                                                                                                                         |
| `tool_context`           | object             | **Write-only.** Caller context for the task's automation dispatches, accepted on `create-task` and `transition-task` and never returned by a read. See [Dispatch tool context](#dispatch-tool-context)                                                                           |
| `entered_state_at`       | string             | When the task entered its current state                                                                                                                                                                                                                                          |
| `created_at`             | string             | ISO 8601 creation timestamp                                                                                                                                                                                                                                                      |
| `updated_at`             | string             | ISO 8601 last-updated timestamp                                                                                                                                                                                                                                                  |

### Workflow migration

| Field                       | Type           | Description                                                                                                                        |
| --------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `id`                        | string         | Public identifier (`wfl_mig_…`)                                                                                                    |
| `workflow_id`               | string         | The workflow whose tasks it moves                                                                                                  |
| `project_id`                | string         | Owning project                                                                                                                     |
| `to_version`                | integer        | The version the tasks move onto                                                                                                    |
| `state_map`                 | object \| null | The `state_map` applied to every task                                                                                              |
| `status`                    | string         | `queued`, `running` or `completed`                                                                                                 |
| `task_count`                | integer        | Tasks the run covers                                                                                                               |
| `migrated_count`            | integer        | Tasks now on `to_version`                                                                                                          |
| `refused_count`             | integer        | Tasks left where they were                                                                                                         |
| `tasks`                     | array          | `{ task_id, status, error }` per task, `status` one of `pending`, `migrated`, `refused`; `error` is the refusal as a `StoredError` |
| `created_by_principal_type` | string \| null | Who started it                                                                                                                     |
| `created_by_principal_id`   | string \| null | Public id of who started it                                                                                                        |
| `created_by_acts_for`       | object \| null | `{ type, id }` who started it [acts for](./audit-log.md#acting-for-a-principal); `null` when none                                  |
| `created_at`                | string         | ISO 8601 creation timestamp                                                                                                        |
| `finished_at`               | string \| null | When the last task settled                                                                                                         |

#### Transition history

Every move appends one `TaskTransition` record; [`GET /tasks/{id}/history`](/docs/api/tasks/get-task-history) returns them oldest-first, paged in the [list envelope](../api/index.md#pagination).

| Field                   | Type            | Description                                                                                                                                                                                                                                                                                                            |
| ----------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                    | string          | Public identifier (`task_tr_…`)                                                                                                                                                                                                                                                                                        |
| `task_id`               | string          | Owning task                                                                                                                                                                                                                                                                                                            |
| `from_state`            | string \| null  | Source state (`null` on the initial placement)                                                                                                                                                                                                                                                                         |
| `to_state`              | string          | Destination state                                                                                                                                                                                                                                                                                                      |
| `transition`            | string \| null  | Transition name fired (`null` for the initial placement)                                                                                                                                                                                                                                                               |
| `principal_type`        | string          | `user` \| `api_key` \| `automation` \| `approval`                                                                                                                                                                                                                                                                      |
| `principal_id`          | string \| null  | The principal that made the move. For `api_key` auth this is the API key's own id (`key_…`), distinguishing which key acted. `null` for `automation`, which has no principal — read `generation_id` / `orchestration_run_id` / `tool_id` / `unblocked_by` / `unheld_by` for the cause                                  |
| `acts_for`              | object \| null  | `{ type, id }`, the opaque principal the mover acted for: the `principal` of the [IAM token](./iam.md) that made the move, or of the one whose call a `builtin` tool's `transition-task` runs. `principal_id` names the key that minted the token. `null` when none was named, and on `automation` and `approval` rows |
| `generation_id`         | string \| null  | The agent generation that caused the move (set for both `on_complete` routing and `on_failure`, linking the failed generation)                                                                                                                                                                                         |
| `orchestration_run_id`  | string \| null  | The orchestration run that caused the move, when automation-driven                                                                                                                                                                                                                                                     |
| `tool_id`               | string \| null  | The tool a `tool` dispatch called, when that dispatch caused the move. A tool call produces no record of its own, so the tool is the cause                                                                                                                                                                             |
| `unblocking_task`       | object \| null  | `{ task_id, state }` on a [`fire_on: unblocked`](#dependency-fired-transitions) move: the dependency whose close, removal or deletion freed the task                                                                                                                                                                   |
| `unholding_task`        | object \| null  | `{ task_id, state }` on a `fire_on: unheld` move: the last open dependent whose close, removal or deletion released the task                                                                                                                                                                                           |
| `note`                  | string \| null  | Optional reason supplied by the caller                                                                                                                                                                                                                                                                                 |
| `from_workflow_version` | integer \| null | On a [migration](#migrating-a-task-to-a-newer-version) row, the version the task left; `null` on every other row                                                                                                                                                                                                       |
| `to_workflow_version`   | integer \| null | On a migration row, the version the task moved onto; `null` on every other row                                                                                                                                                                                                                                         |
| `created_at`            | string          | ISO 8601 timestamp                                                                                                                                                                                                                                                                                                     |

## Key Concepts

- **Single transition path.** The transition must exist, be valid from the current state, and its guard must pass, whoever fires it.
- **Atomicity & conflicts.** The state change runs under a row lock; concurrent transitions on one task serialize. A transition no longer valid from the committed state, or on a `closed` task, is `TASK_TRANSITION_CONFLICT` (409). The post-dispatch write (`active_dispatch`, `automation_status`, `last_result`, `payload_writes`) re-validates under the same lock; a stale write is discarded.
- **Delete is guarded.** A workflow with **open** tasks cannot be deleted (`WORKFLOW_HAS_OPEN_TASKS`); once every task is closed, deleting it removes those tasks and their history.
- **Payload is working data.** [`PATCH /tasks/{id}`](/docs/api/tasks/update-task) updates `payload`, `title`, `assignee` or `metadata`. `payload` is **shallow-merged** (omitted keys kept) and validated against `payload_schema`. No patch reaches read-only `last_result`, so a guard on `task.last_result` is satisfied only by a value an automation wrote. Payload writes are not versioned.

### Who may act on a task

A task is named under its workflow, `srn:project/<project_id>/workflow/<workflow_id>/task/<task_id>` ([child resources](./iam.md#resource-types)): a statement on the workflow reaches its tasks, and `…/workflow/<workflow_id>/task/*` that workflow's tasks only. [`POST /tasks`](/docs/api/tasks/create-task) is checked on its workflow's tasks, `…/workflow/<workflow_id>/task`. [`GET /tasks`](/docs/api/tasks/list-tasks) and [`GET /tasks/graph`](/docs/api/tasks/get-task-graph) are checked on that collection with `workflow_id`, else on every workflow's, `…/workflow/*/task`, and show only the tasks evaluation allows.

The check of `tasks:TransitionTask` carries the transition as `tasks:Transition`, and that of `tasks:CreateTask` the entry state as `tasks:State` ([action keys](./iam.md#action-keys)), so a policy can name which transitions a credential fires and which states it creates tasks in. A trigger firing a transition is checked with it, when written, fired by hand and on each move. A transition body naming no `transition` is `400 VALIDATION_FAILED` before any `403`.

### Pinning a call to a workflow

`workflow_id` in the query string, the filter of [`GET /api/v1/tasks`](/docs/api/tasks/list-tasks), also pins every `/tasks/{task_id}` route: get, history, update, delete, transitions, migrate, priority, hold, pause, resume and dependencies. A task of another workflow is `404 TASK_NOT_FOUND`, as if it did not exist; adding or removing a dependency holds both ends to the pin. A [builtin tool](./tools.md#builtin) presetting `workflow_id` therefore confines every task action it binds to that workflow, so one project can serve one workflow per team or end user.

### Listing a task's transitions

[`GET /tasks/{task_id}/transitions`](/docs/api/tasks/list-task-transitions) lists every transition of the task's pinned version with `name`, `to`, `requires_approval`, `fire_on`, `allowed`, and `error_code`: the code firing it now as the caller would answer (`FORBIDDEN` for a transition the caller's policies do not let it fire; `TASK_TRANSITION_CONFLICT` for a closed task, a pending gate or a state outside `from`; `TASK_GUARD_REJECTED` for a failing guard; `TASK_STATE_FULL` for a target at its [`max_tasks`](#state-capacity)), `null` when allowed. The guard runs with the caller as `principal`. A `requires_approval` transition is allowed before its guard passes, since the guard runs when the approval resolves. One check decides both this list and the fire, so it is the dry run; it is advisory, and firing re-validates under the lock. Needs `tasks:GetTask`.

[`POST /tasks/{task_id}/transitions/preview`](/docs/api/tasks/preview-task-transition) answers the same row for one `transition` fired with a `payload`: the payload is merged over the task's as the fire merges it, so a guard reads what the move would carry, and a payload the pinned `payload_schema` refuses is `TASK_PAYLOAD_INVALID`. It runs the same check in the fire's order, moves nothing and writes nothing; without `payload` it answers the list's row. An unknown transition is `TASK_TRANSITION_NOT_FOUND` (400). Needs `tasks:GetTask`.

### Writing the payload with a move

`payload` on [`POST /tasks/{task_id}/transitions`](/docs/api/tasks/transition-task) is merged over the task's payload under the transition's lock, before the guard reads it, exactly as [`PATCH /tasks/{task_id}`](/docs/api/tasks/update-task) merges it, and validated against the pinned `payload_schema` (`TASK_PAYLOAD_INVALID`, 400). No other write can land between the payload and the guard that reads it, and a refused move (guard, conflict, invalid payload) writes none of it. On a `requires_approval` transition the payload stays with the gate and is merged when the approval fires the move, so the guard re-run at resolution reads what the requester sent, and a rejected or expired gate writes nothing. The idempotency key compares `payload` like the rest of the body.

### Retrying a create

[`POST /tasks`](/docs/api/tasks/create-task) accepts an `Idempotency-Key` header or `idempotency_key` body field, unique within the project. The same key with the same body answers `200` with the task the first request created, as it is now, and creates nothing; a retry racing the original replays it too. The same key with a different body (any of `workflow_id`, `title`, `payload`, `assignee`, `state`, `tool_context`, `metadata`) is `IDEMPOTENCY_KEY_REUSED` (409). A create that fails claims no key. The key stays claimed for as long as the task exists, so deleting the task releases it.

### Retrying a transition

[`POST /tasks/{task_id}/transitions`](/docs/api/tasks/transition-task) accepts an `Idempotency-Key` header or `idempotency_key` body field, unique within the task. The same key with the same body answers `200` with the task as it is now and moves nothing, whether the first request applied the move or parked an approval, so a retry after a timeout is safe even on a self-loop. A retry racing the original waits on the task's lock and replays. The same key with a different body is `IDEMPOTENCY_KEY_REUSED` (409). The key stays claimed for as long as the task exists.

### Per-state automation (`on_enter`)

`on_enter` dispatches **at most one** agent generation, orchestration run or tool call on entry and routes the outcome into a transition:

```json
{
  "name": "drafting",
  "initial": true,
  "on_enter": {
    "dispatch": {
      "kind": "agent",
      "agent_id": "agent_x1",
      "input_mapping": {
        "prompt": { "cat": ["Write about ", { "var": "task.payload.topic" }] }
      },
      "payload_writes": {
        "draft_id": { "var": "result.object.document_id" }
      }
    },
    "retry": {
      "max_attempts": 3,
      "backoff_seconds": 5,
      "backoff_multiplier": 2
    },
    "on_complete": [
      {
        "when": { "==": [{ "var": "result.category" }, "simple"] },
        "transition": "to_review"
      },
      { "when": true, "transition": "to_review" }
    ],
    "on_failure": null
  }
}
```

- **`dispatch`** — `kind: agent` (`agent_id`), `kind: orchestration` (`orchestration_id`) or `kind: tool` (`tool_id`, optional `operation_id` for a multi-operation tool). `input_mapping` is JSON Logic over `{task}` resolving the dispatch input (a `tool` dispatch's arguments). `payload_writes` (optional) is JSON Logic over `{task, result}`, written into named `task.payload` keys atomically with `last_result` on completion, so a value outlives the one hop `last_result` covers. Each write overwrites its key; in a loop an earlier pass's value lingers until the state dispatches again.
- **`on_complete`** — rules evaluated in order against `{task, result}`; the first match fires its transition **as the `automation` principal** (same guards). `{result}` is the generation output plus the `ai_provider_id` that served its `model` (agent), the final run state (orchestration) or the return value (tool), also written to `task.last_result`. No match → `automation_status: completed` and a `tasks.automation_unrouted` event. A matched transition rejected (guard fails for `automation`, or a concurrent move invalidated it) → `automation_status: unrouted` and a `tasks.automation_rejected` event carrying the matched `transition` and the rejection `error_code`.
- **`retry`** (optional) — covers **execution** failures, never `on_complete` routing. `max_attempts` counts the first attempt (1–10); the delay before attempt `n` is `backoff_seconds * backoff_multiplier^(n - 2)` (defaults: 0, 1). `on_failure`, or the parked `automation_status: failed`, fires only after the last attempt; leaving the state between attempts abandons the rest. Each attempt is `active_dispatch.attempt`; every retried failure emits `tasks.automation_retrying` (`attempt`, `max_attempts`, the [recorded failure](/docs/api#recorded-failures) in `error`, the failed `generation_id`/`orchestration_run_id`).
- **`on_failure`** — transition fired on terminal dispatch failure. Omitted → the task stays with `automation_status: failed` for a human.
- **`on_unknown`** — transition fired when a `dispatch.on_interrupted: unknown` tool call is found interrupted ([Interrupted tool calls](#interrupted-tool-calls)). Omitted → the task stays with `automation_status: unknown`.

A state, a transition and everything under `on_enter` take the fields named here and nothing else: any other key is `400 VALIDATION_FAILED` on create and update, by path (`states.0.on_enter.dispatch.agent`). `input_mapping`, `payload_writes`, a guard and an `on_complete` `when` are JSON Logic bodies, so their contents are carried as written.

Entering a state cancels any dispatch still running from the state left, an in-flight orchestration run included: task state is the source of truth.

A task stores the authority its dispatches run under: the one of the user, API key, OAuth token or firing that last moved it (an OAuth token's consent and a trigger's `policy_ids` included); an `automation` hop carries on the authority of the run that routed it; an approval resolution keeps the stored one. A task holding none runs no tool (`409 WORK_AUTHORITY_MISSING`), as for [an orchestration run](./orchestrations.md#durable-background-execution). Each dispatch's start action (`agents:CreateAgentGeneration`, `orchestrations:StartRun` or `tools:CallTool`) is checked under that authority where it starts, else the dispatch fails `FORBIDDEN`. The authority carries the actor its request served, so the dispatches of a task a turn of an actor creates or moves run their generations for that actor ([Work an actor's turn starts](./actors.md#work-an-actors-turn-starts)).

#### Tool dispatch

A single tool call dispatches directly:

```json
{
  "name": "notifying",
  "on_enter": {
    "dispatch": {
      "kind": "tool",
      "tool_id": "tool_...",
      "input_mapping": { "channel": { "var": "task.payload.channel" } }
    },
    "on_complete": [{ "when": true, "transition": "to_notified" }]
  }
}
```

`input_mapping` resolves the arguments; the return value becomes `{result}` and `task.last_result`. The call passes the **same guardrails** as the identical call from an orchestration `tool` node and lands in the activity feed the same way. It settles within the dispatch: `active_dispatch.kind: tool_call` with a null `id`, and the resulting transition carries `tool_id` as provenance.

The tool runs server-side, so a write naming a `client` tool (`TOOL_RUNS_ON_CLIENT` at `tool_id`), or an `mcp` tool with no `operation_id` (`MISSING_FIELD` at `operation_id`), is `400 WORKFLOW_VALIDATION_FAILED`.

Two cases fail the dispatch with `TOOL_DISPATCH_FAILED` and belong behind an **orchestration** dispatch:

- a guardrail routes the tool to **human approval** (class C): a task dispatch has no run to park and resume;
- a guardrail **blocks** the call (class D, or a class-B tripwire): it never ran, so it is a dispatch failure routable through `on_failure`.

An `http` tool receives an **`Idempotency-Key`** request header, `{task_id}:{entered_state_at}:{attempt}` (`entered_state_at` in epoch milliseconds, `attempt` 1 without `retry`), so the receiving service can dedupe. A redelivery of the same attempt sends the same key; a retry, or another entry into the state, sends a new one. The call is abandoned after `NATURALI_ENGINE_TOOL_CALL_TIMEOUT_MS` (default `300000`) and fails the dispatch.

#### Interrupted tool calls

The call's start is recorded before it is made: `active_dispatch.started_at` on the running `tool_call`. A server that stops mid-call leaves it there with no result. Once the call's timeout plus `TASKS_DISPATCH_RECONCILE_GRACE_MS` have passed since `started_at`, the [reconciler](#recovery-after-a-restart) settles it by `dispatch.on_interrupted`:

| `on_interrupted` | The interrupted call |
| --- | --- |
| `redeliver` (default) | Is made again as the same attempt, under the same `Idempotency-Key`, then routes `on_complete` / `on_failure` like a live one. Safe only where the receiving service dedupes on the key. |
| `unknown` | Is never made again: whether it took effect is not known. `tasks.automation_unknown` is emitted (`tool_id`, `attempt`, `idempotency_key`) and `on_unknown` fires as the `automation` principal, with the tool as cause; with no `on_unknown` the task parks with `automation_status: unknown`. |

```json
{
  "name": "charging",
  "on_enter": {
    "dispatch": {
      "kind": "tool",
      "tool_id": "tool_...",
      "on_interrupted": "unknown"
    },
    "on_complete": [{ "when": true, "transition": "to_charged" }],
    "on_failure": "to_declined",
    "on_unknown": "to_check_with_provider"
  }
}
```

Each is a `400 WORKFLOW_VALIDATION_FAILED` problem: `on_interrupted` on an `agent` or `orchestration` dispatch (`FIELD_NOT_ALLOWED`; a run recovers on its own); `retry` with `on_interrupted: unknown` (`FIELD_NOT_ALLOWED` at `on_enter.retry`, since a retry makes the call again); `on_unknown` without `on_interrupted: unknown` (`FIELD_NOT_ALLOWED`), or naming no declared transition (`UNKNOWN_TRANSITION`).

#### Waiting, polling, and multi-step work

`on_enter` dispatches **one** thing. To wait, poll or run several steps, dispatch an **orchestration** and use its [node types](./orchestrations.md) (`delay`, `poll`, …). A task dispatch starts the run in durable mode, so the background scheduler owns the wait:

```json
{
  "name": "awaiting_settlement",
  "on_enter": {
    "dispatch": { "kind": "orchestration", "orchestration_id": "orc_..." },
    "on_complete": [{ "when": true, "transition": "to_settled" }]
  }
}
```

The run parks `sleeping` and resumes on its own; the task sits with `automation_status: running` until the run settles, then routes through `on_complete` / `on_failure`. There is no `kind: delay` or `kind: poll`; a one-node orchestration expresses it.

A run settles at `completed` (`on_complete`, with the final state as `result`), or at `failed`, `cancelled` or `expired` (`on_failure`). A run parked `awaiting_input` (an approval-gated tool or `approval` node, a `human` node, a receiving `webhook` node) has not settled: the task stays in its state until the approval, input or delivery drives the run to one of those statuses, and its outcome is routed by the [reconciler](#recovery-after-a-restart). A rejected or expired approval with no edge handling it fails the run, so the task routes `on_failure`; a `rejected` / `expired` edge in the orchestration routes it instead ([Approval nodes](./orchestrations.md#approval-nodes)). An outcome reached after a park routes once, without the state's `retry`.

#### Recovery after a restart

The run behind a dispatch is durable, but the wait for its outcome lives in the process that started it, and only until the run settles or parks `awaiting_input`. A run parked on outside input, and a run still outstanding when the server restarts (typically one `sleeping` through a long `delay` or `poll`), finish on the scheduler, and a background reconciler routes the task when they settle.

The reconciler considers only a dispatch that has read `running` longer than `TASKS_DISPATCH_RECONCILE_GRACE_MS` (default `60000`), so a healthy in-process hand-off is never raced. The recovered outcome routes like a live one: same `on_complete` / `on_failure` rules, same `automation` principal, the run as cause.

A `kind: tool` dispatch interrupted mid-call is redelivered or settled unknown ([Interrupted tool calls](#interrupted-tool-calls)). `kind: agent` dispatches are not reconciled: a generation parked in `requires_action` awaiting client tool outputs is legitimately outstanding.

### Pausing a task

[`POST /api/v1/tasks/{task_id}/pause`](/docs/api/tasks/pause-task) suppresses every state's `on_enter` dispatch and every retry chain behind one (the task-level counterpart of [pausing an orchestration run](./orchestrations.md#pausing-a-run)); [`POST /api/v1/tasks/{task_id}/resume`](/docs/api/tasks/resume-task) lifts it.

**A paused task still transitions.** Entering a state whose dispatch is suppressed records `automation_status: paused`; resume reads it to know the `on_enter` still owes its work, and never re-spends a completed dispatch.

**The resumed dispatch runs under the task's stored authority held to whoever resumed**: a resume decides whether the work runs, never widens what it may do.

**A dispatch in flight finishes**, and its outcome still routes (into a state whose own dispatch is then suppressed). A task-dispatched orchestration run is not paused with its task; pause it through its own route.

Pausing is **idempotent**; a closed task answers `409 TASK_NOT_PAUSABLE`, and resuming with no pause in force answers `409 TASK_NOT_PAUSED`.

**A [project pause](./projects.md#pausing-a-project) pauses every open task the same way.** The project's resume lifts exactly those and runs their suppressed dispatches; resuming one on its own while the project is paused answers `409 PROJECT_PAUSED`.

### Finding the tasks whose automation is running

[`GET /api/v1/tasks`](/docs/api/tasks/list-tasks) filters on `automation_status` beside `status`, `state`, `workflow_id` and `assignee`; `status=open` narrows to the cards in play. Both status filters **repeat**; values are ORed:

```
GET /api/v1/tasks?status=open&automation_status=running&automation_status=paused
```

`none` selects a `null` `automation_status` (never entered a state with an automation); omitted means every task. It is `none`, not `null`, because the CLI reads the token `null` as JSON null. A value outside `running` / `completed` / `failed` / `unrouted` / `paused` / `unknown` / `none`, empty string included, is `400 VALIDATION_FAILED`.

### Task priority

A task's `priority` is what a person says it is: `very_high`, `high`, `medium`, `low`, `very_low`, or `null` (nobody prioritised it). Only [`PUT /tasks/{task_id}/priority`](/docs/api/tasks/set-task-priority) sets it, and `null` clears it. That route has its own action, `tasks:SetTaskPriority`, so a policy can grant `tasks:CreateTask` or `tasks:UpdateTask` without prioritisation; [`POST /tasks`](/docs/api/tasks/create-task) and [`PATCH /tasks/{id}`](/docs/api/tasks/update-task) refuse `priority` as an unknown field. Each change is an [audit log](/docs/modules/audit-log) entry, not task history. A value outside the set is `400 VALIDATION_FAILED`.

[`GET /api/v1/tasks`](/docs/api/tasks/list-tasks) filters on `priority` the way it filters on `automation_status`: repeat it to OR values, and `none` selects the tasks with no priority. Guards read it as `task.priority`.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine set-task-priority --task-id "$TASK_ID" --priority high

naturali-engine list-tasks --workflow-id "$WORKFLOW_ID" --priority high --priority none
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: task, error } = await naturaliEngine.tasks.setTaskPriority({
  path: { task_id: TASK_ID },
  body: { priority: 'high' },
});
if (error) throw new Error(JSON.stringify(error));

const { data: page } = await naturaliEngine.tasks.listTasks({
  query: { workflow_id: WORKFLOW_ID, priority: ['high', 'none'] },
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X PUT "$NATURALI_ENGINE_URL/api/v1/tasks/$TASK_ID/priority" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"priority":"high"}'

curl -s "$NATURALI_ENGINE_URL/api/v1/tasks?workflow_id=$WORKFLOW_ID&priority=high&priority=none" \
  -H "Authorization: Bearer $TOKEN"
```

</TabItem>
</Tabs>

### Holding a task until a date

A task can wait until a date: a follow-up, a snooze, a check owed later. [`PUT /tasks/{task_id}/hold`](/docs/api/tasks/set-task-hold) `{ hold_until, hold_reason? }` holds it until a future instant, and `{ "hold_until": null }` clears the hold. The route has its own action, `tasks:SetTaskHold`; [`POST /tasks`](/docs/api/tasks/create-task) and [`PATCH /tasks/{id}`](/docs/api/tasks/update-task) refuse `hold_until` as an unknown field. A date not in the future, or a `hold_reason` without a `hold_until`, is `400 VALIDATION_FAILED`.

- While the date is ahead the task is blocked: `readiness.blocked` is `true` and `readiness.blocked_by` lists `{ kind: "scheduled", until, reason }` before its dependencies. Pulling with `blocked=false` skips it, and a guard on `task.readiness.blocked` refuses its transition.
- Readiness reads the date against the clock, so once it passes the task is ready with no write.
- The tasks scheduler then clears `hold_until` and `hold_reason` and emits `tasks.hold_cleared` once, carrying `cleared_hold: { until, reason }`, so an automation can react.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine set-task-hold --task-id "$TASK_ID" \
  --hold-until 2026-12-01T09:00:00Z --hold-reason "rerun on Dec 1st"

naturali-engine set-task-hold --task-id "$TASK_ID" --hold-until null
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: task, error } = await naturaliEngine.tasks.setTaskHold({
  path: { task_id: TASK_ID },
  body: { hold_until: '2026-12-01T09:00:00Z', hold_reason: 'rerun on Dec 1st' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X PUT "$NATURALI_ENGINE_URL/api/v1/tasks/$TASK_ID/hold" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"hold_until":"2026-12-01T09:00:00Z","hold_reason":"rerun on Dec 1st"}'
```

</TabItem>
</Tabs>

### Task dependencies

A task can depend on other tasks in its project: it is **blocked** while any of them is open. Needs `tasks:UpdateTaskDependencies` to add or remove, `tasks:GetTask` to list; a listed edge shows only when the caller may also read (`tasks:GetTask`) the task at its other end.

The pair of tasks is a dependency's identity; it has no id of its own. Edges cross workflows within a project.

- [`POST /tasks/{task_id}/dependencies`](/docs/api/tasks/add-task-dependency) `{ depends_on_task_id, kind?, note? }` makes the path's task wait on the body's: `201`, or `200` with the existing dependency, its kind unchanged, when the pair already holds. An edge that would close a cycle is `409 TASK_DEPENDENCY_CYCLE` with `meta.path`, the task ids around it; the task itself is `400 TASK_DEPENDENCY_SELF`; a body task that is missing or in another project is `400 TASK_DEPENDENCY_TARGET_NOT_FOUND`; a closed path task is `409 TASK_DEPENDENCY_CLOSED`. A closed task may be depended on; that edge blocks nothing.
- [`GET /tasks/{task_id}/dependencies`](/docs/api/tasks/list-task-dependencies) lists what it waits on, [`GET /tasks/{task_id}/dependents`](/docs/api/tasks/list-task-dependents) what it holds, open and closed alike. Each row is `{ task, depends_on_task, kind, note, created_by_principal_type, created_by_principal_id, created_at }`, both ends as `{ id, title, state, status }`.
- [`DELETE /tasks/{task_id}/dependencies/{depends_on_task_id}`](/docs/api/tasks/remove-task-dependency) removes one; `204` also when it is already gone.
- Every task read carries `readiness`: `blocked`, `blocked_by` (a [hold](#holding-a-task-until-a-date) whose date is ahead as `{ kind: "scheduled", until, reason }`, then the open dependencies, oldest first, at most 20, each `{ kind: "task", task_id, title, state, dependency_kind }`), `blocked_by_count` (all of them), `blocked_by_kinds` (the kinds of the open dependencies), `unblocks` (open dependents) and `dependent_states` (per kind, the states the open dependents are in). A list page computes it in a fixed number of queries, whatever its size.
- Any close frees what the task held, `cancelled` included; deleting a task removes its edges and frees its dependents.
- `tasks.unblocked` fires once, when a task's last open dependency closes, is removed or is deleted; `tasks.unheld` fires once, when the last open task depending on a task closes, is removed or is deleted. A task never depended on is never unheld.
- History records no dependency; the [audit log](./audit-log.md) records each add and remove.
- Readiness gates nothing on its own. A guard reads it as `task.readiness`, so `{ "!": { "var": "task.readiness.blocked" } }` holds a transition until the task is free; [`GET /tasks?blocked=true`](/docs/api/tasks/list-tasks) (or `false`) filters a board by it.

#### Dependency kinds

A dependency's `kind` (`^[a-z_]{1,32}$`, `default` when omitted) is the caller's name for what it means. The tasks module attaches no meaning to it: every open dependency blocks (`readiness.blocked`), and a workflow's guards decide what each kind gates. Two kinds let a task start before its release yet not close before it:

```json
[
  {
    "name": "start",
    "from": ["ready"],
    "to": "in_progress",
    "guard": {
      "!": { "in": ["prerequisite", { "var": "task.readiness.blocked_by_kinds" }] }
    }
  },
  {
    "name": "close",
    "from": ["validating"],
    "to": "done",
    "guard": { "!": { "var": "task.readiness.blocked" } }
  }
]
```

A release's `start` can wait until every task it ships by an `effect` dependency is delivered:

```json
{
  "none": [
    { "var": "task.readiness.dependent_states.effect" },
    { "!": { "in": [{ "var": "" }, ["validating"]] } }
  ]
}
```

### Dependency-fired transitions

A transition with `fire_on` fires itself at a dependency moment, as the `automation` principal, when the task is in one of its `from` states:

| `fire_on`   | The moment                                                                           |
| ----------- | ------------------------------------------------------------------------------------ |
| `unblocked` | the task's last open dependency closes, is removed or is deleted (`tasks.unblocked`) |
| `unheld`    | the last open task depending on it closes, is removed or is deleted (`tasks.unheld`) |

```json
{
  "name": "reach",
  "from": ["waiting"],
  "to": "ready",
  "fire_on": "unblocked",
  "guard": { "!": { "var": "task.readiness.blocked" } }
}
```

- It runs through the one transition path: the guard (with `principal.kind` `automation`), the row lock, [`max_tasks`](#state-capacity) and the task's pinned version.
- It runs after the write that caused the moment commits, and never fails or undoes it: the caller needs no permission on the fired transition, and a refused guard or a conflict leaves the task where it is, with no event.
- A fired move that closes its task makes the next moment, so a chain cascades; each hop counts toward the [automation chain budget](#the-automation-chain-budget), and a hop past it is refused with `tasks.automation_rejected`.
- Defining it needs `workflows:UpdateWorkflow`; the task keeps its stored authority for the new state's `on_enter`.
- History records the cause as `unblocking_task` or `unholding_task`; [listing a task's transitions](#listing-a-tasks-transitions) shows each `fire_on`.
- `400 WORKFLOW_VALIDATION_FAILED`, by path: `fire_on` with `requires_approval: true` (`FIELD_NOT_ALLOWED`), or two transitions with one `fire_on` value sharing a `from` state (`AMBIGUOUS_FIRE_ON`). Any other value is `400 VALIDATION_FAILED`.

### Task links

A link records how two tasks of a project relate without gating either: a task split from another, a decision that replaces another. It never changes `readiness`. Needs `tasks:UpdateTaskLinks` to add or remove, `tasks:GetTask` to list.

`kind` is the caller's name for the relation, matching `^[a-z_]{1,32}$` (`derived_from`, `supersedes`, `duplicates`). A link points from one task to another; `(from_task, to_task, kind)` is its identity, so two tasks may carry links of several kinds. Either end may be closed.

- [`POST /tasks/{task_id}/links`](/docs/api/tasks/add-task-link) `{ to_task_id, kind, note? }` links the path's task to the body's: `201`, or `200` with the existing link. The task itself is `400 TASK_LINK_SELF`; a body task that is missing or in another project is `400 TASK_LINK_TARGET_NOT_FOUND`.
- [`GET /tasks/{task_id}/links`](/docs/api/tasks/list-task-links) lists the links it starts and those pointing at it, oldest first; `direction=out` or `in` keeps one side, `kind=` one kind. Each row is `{ kind, from_task, to_task, note, created_by_principal_type, created_by_principal_id, created_at }`, both ends as `{ id, title, state, status }`.
- [`DELETE /tasks/{task_id}/links/{kind}/{to_task_id}`](/docs/api/tasks/remove-task-link) removes one; `204` also when it is already gone. Deleting a task removes its links.
- Both tasks' [history](/docs/api/tasks/get-task-history) record each add and remove as a row whose `link` is `{ action, kind, from_task_id, to_task_id }` and whose `from_state` equals `to_state`.
- [`GET /tasks`](/docs/api/tasks/list-tasks) and [`GET /tasks/graph`](/docs/api/tasks/get-task-graph) filter by link: `linked_from={task_id}` keeps the tasks it links to, `linked_to={task_id}` those linking to it; `any` or `none` in place of an id keeps the tasks some or no task links to (`linked_from`) or that link to some or none (`linked_to`). `link_kind` narrows both to one kind, so `linked_from=none&link_kind=supersedes` lists what nothing supersedes.

### Pulling the next task

[`GET /tasks?order=next`](/docs/api/tasks/list-tasks) lists in the order work should be pulled:

1. Effective priority: the highest `priority` of the task and of every open task it blocks, transitively, so a task holding a `high` one ranks `high`. `null` ranks below `very_low`. It orders the list and is not a field of the task.
2. `readiness.unblocks`, most first.
3. `entered_state_at`, oldest first.
4. `id`.

It composes with every list filter and answers one page: `limit` applies, a `cursor` is `400 VALIDATION_FAILED` and `next_cursor` is `null`. Another `order` value is `400 VALIDATION_FAILED`; omitted, the list is newest first. The page is ordered in a fixed number of queries, whatever its size.

`upstream_of={task_id}` narrows any list, this one included, to what that task depends on, directly or through others: `blocked=false&order=next&upstream_of=` is the next task toward a milestone.

There is no claim or lease. A worker lists the state it works from with `blocked=false` and `order=next`, then fires the transition out of that state on the first task with an idempotency key ([Retrying a transition](#retrying-a-transition)). `TASK_TRANSITION_CONFLICT` (409) means another worker moved it first: take the next task on the page.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
NEXT_ID=$(naturali-engine list-tasks --workflow-id "$WORKFLOW_ID" --state todo --blocked false --order next --limit 1 | jq -r '.data[0].id')

naturali-engine transition-task --task-id "$NEXT_ID" --transition start --idempotency-key "$RUN_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: page } = await naturaliEngine.tasks.listTasks({
  query: {
    workflow_id: WORKFLOW_ID,
    state: 'todo',
    blocked: 'false',
    order: 'next',
    limit: 10,
  },
});

for (const candidate of page?.data ?? []) {
  const { error } = await naturaliEngine.tasks.transitionTask({
    path: { task_id: candidate.id },
    body: { transition: 'start', idempotency_key: RUN_ID },
  });
  if (!error) break;
  if (error.error.code !== 'TASK_TRANSITION_CONFLICT') {
    throw new Error(JSON.stringify(error));
  }
}
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
NEXT_ID=$(curl -s "$NATURALI_ENGINE_URL/api/v1/tasks?workflow_id=$WORKFLOW_ID&state=todo&blocked=false&order=next&limit=1" \
  -H "Authorization: Bearer $TOKEN" | jq -r '.data[0].id')

curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/tasks/$NEXT_ID/transitions" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"transition":"start","idempotency_key":"'"$RUN_ID"'"}'
```

</TabItem>
</Tabs>

### Reading a task graph

[`GET /tasks/graph`](/docs/api/tasks/get-task-graph) takes every filter of [`GET /tasks`](/docs/api/tasks/list-tasks) but `order`, `limit` and `cursor`, and answers `{ data: { nodes, edges } }`: a summary of each task the filters select, newest first, as `{ id, title, state, status, priority, blocked, metadata }`, and each dependency between two of them as `{ task_id, depends_on_task_id, note }`. An edge to a task the filters leave out is not answered. Needs `tasks:ListTasks`.

- `upstream_of={task_id}` answers what leads to one task, closed tasks included unless `status=open`; the task itself is not a node.
- The answer is whole, never paged. Above `TASK_GRAPH_LIMIT` tasks it is `422 TASK_GRAPH_TOO_LARGE` with `meta.count` and `meta.limit`: narrow the filters, or page through [`GET /tasks`](/docs/api/tasks/list-tasks).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine get-task-graph --workflow-id "$WORKFLOW_ID" --upstream-of "$MILESTONE_ID" --status open
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: graph } = await naturaliEngine.tasks.getTaskGraph({
  query: {
    workflow_id: WORKFLOW_ID,
    upstream_of: MILESTONE_ID,
    status: ['open'],
  },
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s "$NATURALI_ENGINE_URL/api/v1/tasks/graph?workflow_id=$WORKFLOW_ID&upstream_of=$MILESTONE_ID&status=open" \
  -H "Authorization: Bearer $TOKEN"
```

</TabItem>
</Tabs>

### Versioning

The state machine is versioned by the same append-only archive as [agent versions](./agents.md#versioning-and-staged-rollout), [guardrail versions](./guardrails.md#versioning) and [orchestration versions](./orchestrations.md#versioning). Version 1 is written on create; every write that **changes** the definition increments `version` and archives a `WorkflowVersion`. Versioned surface: `states`, `transitions`, `payload_schema`.

A write may name the version it is changing (`expected_version`, or an `If-Match` header) and is refused with `409 VERSION_CONFLICT` when the resource has moved on — see [Concurrent Writes](../advanced/concurrent-writes.md).

**A task runs on the version it entered on.** [`POST /tasks`](/docs/api/tasks/create-task) stamps `version` onto the task as `workflow_version`; validating a transition, parking an approval gate and validating a payload patch all read that version. Editing never re-shapes a task in flight; the live definition is a draft for tasks created from now on, and [a migration](#migrating-a-task-to-a-newer-version) moves an open task onto it.

Archive nothing: a metadata-only edit (`name`, `description`); re-writing the definition already held (compared structurally); restoring the live version. `version_label` on a create or update tags the version that write creates and is never itself a change.

| Operation                   | Endpoint                                                                                                          |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| List versions, newest first | [`GET /api/v1/workflows/{workflow_id}/versions`](/docs/api/workflows/list-workflow-versions)                      |
| Fetch one version           | [`GET /api/v1/workflows/{workflow_id}/versions/{version}`](/docs/api/workflows/get-workflow-version)              |
| Roll back to a version      | [`POST /api/v1/workflows/{workflow_id}/versions/{version}/restore`](/docs/api/workflows/restore-workflow-version) |

**Restore appends, it does not rewind.** Restoring v1 at v2 writes v1's definition back as **v3**; a task pinned to v2 still runs on it. Only the definition rolls back; `name` and `description` are untouched. A restored definition passes the same validation, including resolving every `on_enter` dispatch target (agent, tool or orchestration) in the workflow's project, so a version whose target was deleted fails with `WORKFLOW_VALIDATION_FAILED` (400).

### Migrating a task to a newer version

[`POST /tasks/{task_id}/migrate`](/docs/api/tasks/migrate-task) `{ to_version, state_map? }` moves an open task onto a newer version of its workflow. Needs `tasks:MigrateTask`.

- A state the target version declares maps to itself; `state_map` maps one it lacks (an entry for a shared state overrides the identity).
- The payload is re-validated against the target `payload_schema`.
- The mapped state's `on_enter` is not fired; transition the task to run the target's automation. Changing state clears `active_dispatch` and `automation_status`.
- Recorded in history with `transition: null`, `from_workflow_version`, `to_workflow_version` and the caller as principal; emits `tasks.migrated`.

| Refusal                                                                        | Code                                  |
| ------------------------------------------------------------------------------ | ------------------------------------- |
| `to_version` not newer than `workflow_version`                                 | `VALIDATION_FAILED` (400)             |
| The workflow has no such version                                               | `WORKFLOW_VERSION_NOT_FOUND` (400)    |
| The current state is unmapped                                                  | `TASK_MIGRATION_STATE_UNMAPPED` (400) |
| A `state_map` target is undeclared                                             | `TASK_STATE_NOT_FOUND` (400)          |
| A mapped state is terminal                                                     | `VALIDATION_FAILED` (400)             |
| The payload fails the target schema                                            | `TASK_PAYLOAD_INVALID` (400)          |
| The task is closed, has a transition pending approval, or a dispatch in flight | `TASK_MIGRATION_CONFLICT` (409)       |
| The mapped state already holds its [`max_tasks`](#state-capacity)              | `TASK_STATE_FULL` (409)               |

### Migrating every open task

[`POST /workflows/{workflow_id}/migrations`](/docs/api/workflows/create-workflow-migration) `{ to_version, state_map?, wait? }` moves every open task on an older version, or on none, onto `to_version`. Needs `workflows:MigrateWorkflowTasks` on the workflow and `tasks:MigrateTask` on each task.

- Each task is migrated as [migrate-task](#migrating-a-task-to-a-newer-version) migrates one; a task it would refuse is recorded `refused` with the error, and the run goes on. A task the caller may not migrate is refused `FORBIDDEN`.
- The tasks and the caller's permission on each are fixed when the run is recorded; a task opened later is not included.
- A `state_map` target the version lacks (`TASK_STATE_NOT_FOUND`) or a terminal one (`VALIDATION_FAILED`) refuses the request before any task moves, as does an unknown version (`WORKFLOW_VERSION_NOT_FOUND`).
- The run is the [`wait`](../advanced/sync-and-async.md) handle: `201` with `status: queued` by default, `completed` with `wait: true`. Poll [`GET /workflows/{workflow_id}/migrations/{migration_id}`](/docs/api/workflows/get-workflow-migration) (`workflows:GetWorkflowMigration`).
- A run whose process stops is resumed by the task scheduler once its lease expires; a task it already moved counts as `migrated`.

### Alternate entry points

[`POST /tasks`](/docs/api/tasks/create-task) accepts an optional `state` to create the task in instead of `initial`. Entry behaves like a transition (`entered_state_at` set, `on_enter` fires, the stall clock arms) with one history entry (`from_state: null`, `transition: null`). An unknown `state` is `TASK_STATE_NOT_FOUND` (400).

### Approval-gated transitions

Firing a `requires_approval: true` transition (user, API key or automation outcome) does **not** move the task: it opens a pending [approval decision](./deciders.md#approvals) (`source: { type: "task", id, transition }`) and returns the task with `pending_transition` and `pending_decision_id` set. No other transition fires while the gate is open (`TASK_TRANSITION_CONFLICT`, 409); one gate per task. Answer it with [`POST /api/v1/decisions/{decision_id}/answer`](/docs/api/deciders/answer-decision):

- **Approve** → the transition fires **as the `approval` principal** through the single transition path, guard **re-evaluated at resolution time**; if no longer valid, the gate clears and `tasks.approval_failed` fires with `transition` and `error_code`. The approver needs what firing it needs, `tasks:TransitionTask` with its `tasks:Transition`, or the approve is `403 FORBIDDEN` and the gate stays open.
- **Reject** → the gate clears; history gets a note (`principal_type: approval`, `transition: null`). The task never moved.
- **Expire** → the decisions expiry sweep clears the gate and appends an expiry note.

### Finding a task by its text

[Knowledge search](./knowledge.md#tasks) reads a task's title and every string in its payload: a `query` naming a word of either returns the task as a `task` result, to a caller holding `tasks:GetTask` on it. Each write is what the next search reads, and a deleted task is gone from it. Full-text matching costs nothing; with the project's `task_retrieval` set to `embed`, each write that changes the title or payload also embeds the task, and `similar_to_task_id` finds the tasks closest to one.

### Task metadata

`create-task` accepts a `metadata` bag: caller-owned annotations (tenant, originating ticket, import batch, labels) stored on the task and returned verbatim by every read, the list included. [`PATCH /api/v1/tasks/{task_id}`](/docs/api/tasks/update-task) replaces the whole bag, in any state, terminal included; `null` clears it and omitting it keeps it. Unlike `payload`, it is never merged.

- **`payload` is part of the machine**: guards read `task.payload`, dispatch `input_mapping`s read it, `payload_writes` overwrite keys in it.
- **`metadata` is inert**: no guard, mapping or engine write touches it. Everything the engine decides (`state`, `status`, `workflow_version`, `last_result`, `active_dispatch`, the automation fields) is a field of its own.

Unlike write-only `tool_context`, `metadata` is readable, and it survives every transition (a transition supplies none). A non-object `metadata` is `400 VALIDATION_FAILED`: a create writes no task, an update keeps the stored bag.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-task \
  --workflow-id "$WORKFLOW_ID" \
  --title 'Refund request #8123' \
  --metadata '{"tenant_account_id":"42","source":"zendesk"}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.tasks.createTask({
  body: {
    workflow_id: WORKFLOW_ID,
    title: 'Refund request #8123',
    metadata: { tenant_account_id: '42', source: 'zendesk' },
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/tasks \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "workflow_id": "'"$WORKFLOW_ID"'",
    "title": "Refund request #8123",
    "metadata": {"tenant_account_id":"42","source":"zendesk"}
  }'
```

</TabItem>
</Tabs>

[`GET /api/v1/tasks`](/docs/api/tasks/list-tasks) narrows by the bag with `?metadata=`, the grammar of [Documents — Metadata filters](./documents.md#metadata-filters): exact equality, `in`, and ordering by the operand's type. A client that keeps its own record id in `metadata` finds the task with it, no id map of its own:

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-tasks \
  --workflow-id "$WORKFLOW_ID" \
  --metadata '{"source":"zendesk","external_id":"8123"}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.tasks.listTasks({
  query: {
    workflow_id: WORKFLOW_ID,
    metadata: JSON.stringify({ source: 'zendesk', external_id: '8123' }),
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -G "$NATURALI_ENGINE_BASE_URL/api/v1/tasks" \
  -H "Authorization: Bearer $NATURALI_ENGINE_TOKEN" \
  --data-urlencode "workflow_id=$WORKFLOW_ID" \
  --data-urlencode 'metadata={"source":"zendesk","external_id":"8123"}'
```

</TabItem>
</Tabs>

The filter ANDs with the other list filters (`state`, `status`, `assignee`, …) and narrows what the caller may already see.

### Dispatch tool context

A task carries a [`tool_context`](../advanced/tool-context.md): a flat `Record<string, string>` forwarded as context headers on every `http`, `mcp` and `builtin` tool call its dispatches make: an `agent` dispatch's generation, a `tool` dispatch's call (also resolving the tool's `{{context:}}` [headers and pinned parameters](../advanced/tool-context.md#pinning-a-parameter-to-the-runs-value)), and an `orchestration` dispatch's run, on to every node and child run ([Run Tool Context](./orchestrations.md#run-tool-context)).

**It attaches per move**; creation is the first move:

| Request                                  | Effect on the stored bag                                     |
| ---------------------------------------- | ------------------------------------------------------------ |
| `create-task --tool-context '{…}'`       | Sets it. This is what the entry state's `on_enter` runs with |
| `transition-task --tool-context '{…}'`   | **Replaces** it wholesale                                    |
| `transition-task` with no `tool_context` | **Keeps** the current one                                    |
| `transition-task --tool-context '{}'`    | Clears it, without closing the task                          |
| Any transition into a `terminal` state   | Cleared — a closed task holds no credential                  |

A dispatch runs with the credential of whoever last moved the task. Moves supplying no bag preserve it: automated hops (`on_complete` / `on_failure`), `retry` attempts, approval resolutions (the _gated_ move's bag is stored when the gate parks and used when it resolves). A [stall](#stall-detection) is an event, not a move.

Reserved identity keys are stripped and re-derived server-side; an invalid key is `INVALID_TOOL_CONTEXT_KEY` (400) ([Validation](../advanced/tool-context.md#validation)). **The bag is write-only**: no read returns it. Confine a key to the tools that need it with [`context_keys`](./tools.md#scoping-which-context-keys-reach-a-tool).

### Stall detection

A state may declare `stalled_after` (seconds). A sweeper emits a `tasks.stalled` webhook event when an **open** task has sat in the state longer. An **event, not a transition**: the task does not move; route on it via a webhook or trigger. Fires once per stall episode, re-armed by the next transition.

### State capacity

A state may declare `max_tasks`, a positive integer: the most open tasks of the workflow it holds, counted across every version. An entry into a state already holding that many is refused with `TASK_STATE_FULL` (409, `meta.state`, `meta.max_tasks`) and the task stays where it was:

| Entry                                                                            | Refused                                                                                                            |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| [`POST /tasks`](/docs/api/tasks/create-task) into its initial or alternate state | the create; no task is made                                                                                        |
| A transition, by any principal                                                   | the move; an `on_complete` route emits `tasks.automation_rejected`, an approved gate emits `tasks.approval_failed` |
| A migration mapping the task to another state                                    | that task; a task kept in its state keeps its slot                                                                 |

- A task leaving the state (any transition, a close included) frees a slot; a transition from the state back to itself takes none.
- The limit applied is the one the entering task's version declares. A version that lowers it below what the state holds refuses entries until the state drains; no task is moved out.
- Entries racing for the last slot are serialized per workflow: one is accepted.
- [Listing a task's transitions](#listing-a-tasks-transitions) answers `TASK_STATE_FULL` for a transition into a full state.

### The automation chain budget

A cycle turning on its own (dispatch, outcome routes back, dispatch again) is bounded by `automation_chain_depth`; each transition increments or resets it:

| The move                                                                                    | Effect                                                           |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| A dispatch outcome routed through `on_complete` / `on_failure` (the `automation` principal) | increments                                                       |
| A `transition-task` call a dispatched run or agent makes under its stored authority         | increments                                                       |
| A [`fire_on`](#dependency-fired-transitions) move                                           | continues the depth of the move that caused the moment, plus one |
| A person, a plain API key, or an approval resolution                                        | resets to `0`                                                    |

When the depth would exceed `TASK_AUTOMATION_CHAIN_LIMIT` (default `50`), the transition is refused with `TASK_AUTOMATION_CHAIN_LIMIT` **before** the state change, so the next `on_enter` never fires; the task parks `automation_status: unrouted` and `tasks.automation_rejected` fires. A dispatched run or agent is recognized by the [stored authority](./orchestrations.md#durable-background-execution) its call carries, not its principal. Any human touch restarts the budget.

### Deploying as a formation

[Formation](./formations.md) resource type `workflow`; `properties` mirror the REST body (`name`, `description`, `states`, `transitions`, `payload_schema`), and an `on_enter` dispatch's `agent_id` / `orchestration_id` accept `{ "ref": "LogicalId" }`.

## Configuration

| Variable                      | Required | Description                                                                                                                                                                                                  |
| ----------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `TASK_GRAPH_LIMIT`            | No       | How many tasks one [task graph](#reading-a-task-graph) answers before it is refused (default `500`).                                                                                                         |
| `TASK_AUTOMATION_CHAIN_LIMIT` | No       | How many machine-driven transitions a task may run back-to-back with no outside intervention before the next one is refused (default `50`). See [The automation chain budget](#the-automation-chain-budget). |

## Error Codes

| Code                                 | Status | When                                                                                                                                                                                                                            |
| ------------------------------------ | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WORKFLOW_NOT_FOUND`                 | 404    | The workflow does not exist or is not accessible                                                                                                                                                                                |
| `WORKFLOW_VALIDATION_FAILED`         | 400    | The workflow definition is invalid; `meta.problems` lists every problem as a [validation problem](/docs/api#validation-problems)                                                                                                |
| `WORKFLOW_HAS_OPEN_TASKS`            | 409    | The workflow has open tasks and cannot be deleted                                                                                                                                                                               |
| `TASK_NOT_FOUND`                     | 404    | The task does not exist or is not accessible                                                                                                                                                                                    |
| `TASK_PAYLOAD_INVALID`               | 400    | The payload violates the workflow's `payload_schema`; `meta.violations` names each `{ path, message }`                                                                                                                          |
| `TASK_STATE_NOT_FOUND`               | 400    | [`POST /tasks`](/docs/api/tasks/create-task) `state`, or a migration's `state_map` target, does not name a declared state of the workflow version                                                                               |
| `TASK_MIGRATION_STATE_UNMAPPED`      | 400    | The target version lacks the task's state and `state_map` does not map it. See [Migrating a task](#migrating-a-task-to-a-newer-version)                                                                                         |
| `TASK_MIGRATION_CONFLICT`            | 409    | The task is closed, has a transition pending approval, or has a dispatch in flight                                                                                                                                              |
| `WORKFLOW_VERSION_NOT_FOUND`         | 400    | A migration's `to_version` names no version of the workflow                                                                                                                                                                     |
| `WORKFLOW_MIGRATION_NOT_FOUND`       | 404    | The workflow migration does not exist, or belongs to another workflow                                                                                                                                                           |
| `TASK_TRANSITION_NOT_FOUND`          | 400    | The named transition does not exist in the workflow                                                                                                                                                                             |
| `TASK_GUARD_REJECTED`                | 400    | The transition guard evaluated to false                                                                                                                                                                                         |
| `TASK_TRANSITION_CONFLICT`           | 409    | The transition is not valid from the current state, or the task is closed                                                                                                                                                       |
| `TASK_STATE_FULL`                    | 409    | The state a create, transition or migration would enter already holds its `max_tasks` open tasks; `meta.state`, `meta.max_tasks`. See [State capacity](#state-capacity)                                                         |
| `TASK_AUTOMATION_PROVENANCE_MISSING` | 500    | An `automation` transition would be persisted with `principal_id`, `generation_id`, `orchestration_run_id`, `tool_id`, `unblocking_task` and `unholding_task` all null — rejected as a writer bug rather than silently recorded |
| `TOOL_DISPATCH_FAILED`               | 422    | A `tool` dispatch's call was settled before it ran — blocked by a guardrail, or routed to human approval, which a task dispatch cannot park on                                                                                  |
| `INVALID_TOOL_CONTEXT_KEY`           | 400    | A `tool_context` key on `create-task` / `transition-task` is not a valid header name, or two keys collide on one header. See [Dispatch tool context](#dispatch-tool-context)                                                    |
| `TASK_AUTOMATION_CHAIN_LIMIT`        | 409    | The task has run `TASK_AUTOMATION_CHAIN_LIMIT` machine-driven transitions with no outside intervention; the next one is refused. See [The automation chain budget](#the-automation-chain-budget)                                |
| `TASK_NOT_PAUSABLE`                  | 409    | The task is closed, so it has no automation left to pause. See [Pausing a task](#pausing-a-task)                                                                                                                                |
| `TASK_GRAPH_TOO_LARGE`               | 422    | The task graph the filters select holds more than `TASK_GRAPH_LIMIT` tasks; `meta.count`, `meta.limit`. See [Reading a task graph](#reading-a-task-graph)                                                                       |
| `TASK_DEPENDENCY_CYCLE`              | 409    | The dependency would close a cycle; `meta.path` lists it. See [Task dependencies](#task-dependencies)                                                                                                                           |
| `TASK_DEPENDENCY_SELF`               | 400    | A task cannot depend on itself                                                                                                                                                                                                  |
| `TASK_DEPENDENCY_TARGET_NOT_FOUND`   | 400    | `depends_on_task_id` names no task in the project of the task it would block                                                                                                                                                    |
| `TASK_DEPENDENCY_CLOSED`             | 409    | A closed task cannot gain a dependency                                                                                                                                                                                          |
| `TASK_LINK_SELF`                     | 400    | A task cannot link to itself. See [Task links](#task-links)                                                                                                                                                                     |
| `TASK_LINK_TARGET_NOT_FOUND`         | 400    | `to_task_id` names no task in the project of the task the link starts from                                                                                                                                                      |
| `TASK_NOT_PAUSED`                    | 409    | The task carries no operator pause to lift; advance an idle task by firing a transition instead. See [Pausing a task](#pausing-a-task)                                                                                          |

## Webhook events

Every event's `data` is the task as [`GET /api/v1/tasks/{task_id}`](/docs/api/tasks/get-task) answers it; the keys listed beside an event ride next to the task's own.

| Event                       | When                                                                                                                       | Beside the task                                                                                          |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `tasks.created`             | A task is created and placed in its initial state                                                                          |                                                                                                          |
| `tasks.transitioned`        | A task moves between states                                                                                                | `transition`, `from_state`                                                                               |
| `tasks.closed`              | A task enters a terminal state                                                                                             |                                                                                                          |
| `tasks.unblocked`           | A task's last open [dependency](#task-dependencies) closes, is removed or is deleted                                       | `unblocked_by: { task_id, state }`                                                                       |
| `tasks.unheld`              | The last open task depending on a task closes, is removed or is deleted                                                    | `unheld_by: { task_id, state }`                                                                          |
| `tasks.hold_cleared`        | An open task's [hold](#holding-a-task-until-a-date) date passed (once per hold)                                            | `cleared_hold: { until, reason }`                                                                        |
| `tasks.migrated`            | A task moves onto a newer workflow version                                                                                 | `from_state`, `from_workflow_version`                                                                    |
| `tasks.automation_unrouted` | A dispatch completed but no `on_complete` rule matched                                                                     | `result`                                                                                                 |
| `tasks.automation_unknown`  | An `on_interrupted: unknown` tool call was found interrupted and is not made again ([Interrupted tool calls](#interrupted-tool-calls)) | `tool_id`, `attempt`, `idempotency_key` |
| `tasks.automation_rejected` | A matched `on_complete` transition was rejected (guard, full state or conflict), or a `fire_on` move past the chain budget | `result` (`on_complete`) or `unblocked_by` / `unheld_by` (`fire_on`), `transition`, `error_code`         |
| `tasks.automation_retrying` | A dispatch attempt failed and a `retry` attempt remains                                                                    | `attempt`, `max_attempts`, `error` (`{ code, message, meta? }`), `generation_id`, `orchestration_run_id` |
| `tasks.stalled`             | An open task sat in a state past its `stalled_after` (once per episode)                                                    |                                                                                                          |
| `tasks.approval_failed`     | An approved gated transition could no longer apply at resolution time (guard, full state or conflict)                      | `transition`, `error_code`                                                                               |
| `tasks.paused`              | An operator paused a task's automation                                                                                     |                                                                                                          |
| `tasks.resumed`             | An operator lifted a task's pause                                                                                          |                                                                                                          |

## Examples

### Create a workflow

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-workflow \
  --project-id "$PROJECT_ID" \
  --name "Content Pipeline" \
  --states '[{"name":"draft","initial":true},{"name":"review","kind":"human"},{"name":"published","terminal":true}]' \
  --transitions '[{"name":"to_review","from":["draft"],"to":"review"},{"name":"revise","from":["review"],"to":"draft"},{"name":"publish","from":["review"],"to":"published"}]'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: workflow } = await naturaliEngine.workflows.createWorkflow({
  body: {
    project_id: PROJECT_ID,
    name: 'Content Pipeline',
    states: [
      { name: 'draft', initial: true },
      { name: 'review', kind: 'human' },
      { name: 'published', terminal: true },
    ],
    transitions: [
      { name: 'to_review', from: ['draft'], to: 'review' },
      { name: 'revise', from: ['review'], to: 'draft' },
      { name: 'publish', from: ['review'], to: 'published' },
    ],
  },
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/workflows" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{
    "project_id": "'"$PROJECT_ID"'",
    "name": "Content Pipeline",
    "states": [{"name":"draft","initial":true},{"name":"review","kind":"human"},{"name":"published","terminal":true}],
    "transitions": [{"name":"to_review","from":["draft"],"to":"review"},{"name":"revise","from":["review"],"to":"draft"},{"name":"publish","from":["review"],"to":"published"}]
  }'
```

</TabItem>
</Tabs>

### Create a task and fire a transition

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
TASK_ID=$(naturali-engine create-task \
  --project-id "$PROJECT_ID" \
  --workflow-id "$WORKFLOW_ID" \
  --title "Blog post: launch recap" \
  --payload '{"topic":"launch recap"}' | jq -r '.id')

naturali-engine transition-task --task-id "$TASK_ID" --transition to_review --note "ready for review"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: task } = await naturaliEngine.tasks.createTask({
  body: {
    project_id: PROJECT_ID,
    workflow_id: WORKFLOW_ID,
    title: 'Blog post: launch recap',
    payload: { topic: 'launch recap' },
  },
});

const { data: moved } = await naturaliEngine.tasks.transitionTask({
  path: { task_id: task.id },
  body: { transition: 'to_review', note: 'ready for review' },
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
TASK_ID=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/tasks" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"project_id":"'"$PROJECT_ID"'","workflow_id":"'"$WORKFLOW_ID"'","title":"Blog post: launch recap","payload":{"topic":"launch recap"}}' | jq -r '.id')

curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/tasks/$TASK_ID/transitions" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"transition":"to_review","note":"ready for review"}'
```

</TabItem>
</Tabs>

### Fire an approval-gated transition

See [Approval-gated transitions](#approval-gated-transitions).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
# Parks instead of moving: the task now shows pending_transition.
naturali-engine transition-task --task-id "$TASK_ID" --transition publish

DECISION_ID=$(naturali-engine get-task --task-id "$TASK_ID" | jq -r '.pending_decision_id')

# Approving fires the gated transition as the `approval` principal.
naturali-engine answer-decision --decision-id "$DECISION_ID" \
  --answers '[{ "name": "approval", "approved": true }]'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
// Parks instead of moving: parked.pending_transition === 'publish'.
const { data: parked } = await naturaliEngine.tasks.transitionTask({
  path: { task_id: TASK_ID },
  body: { transition: 'publish' },
});

// Approving fires the gated transition as the `approval` principal.
await naturaliEngine.deciders.answerDecision({
  path: { decision_id: parked!.pending_decision_id! },
  body: { answers: [{ name: 'approval', approved: true }] },
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/tasks/$TASK_ID/transitions" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"transition":"publish"}'

DECISION_ID=$(curl -s "$NATURALI_ENGINE_URL/api/v1/tasks/$TASK_ID" \
  -H "Authorization: Bearer $TOKEN" | jq -r '.pending_decision_id')

curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/decisions/$DECISION_ID/answer" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"answers":[{"name":"approval","approved":true}]}'
```

</TabItem>
</Tabs>

### Make a task wait on another

See [Task dependencies](#task-dependencies).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine add-task-dependency --task-id "$TASK_ID" --depends-on-task-id "$BLOCKER_ID"

# readiness.blocked is true until the blocker closes.
naturali-engine get-task --task-id "$TASK_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: dependency, error } = await naturaliEngine.tasks.addTaskDependency({
  path: { task_id: TASK_ID },
  body: { depends_on_task_id: BLOCKER_ID },
});
if (error) throw new Error(JSON.stringify(error));

const { data: task } = await naturaliEngine.tasks.getTask({ path: { task_id: TASK_ID } });
// task.readiness.blocked is true until the blocker closes.
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/tasks/$TASK_ID/dependencies" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d "{\"depends_on_task_id\":\"$BLOCKER_ID\"}"

curl -s "$NATURALI_ENGINE_URL/api/v1/tasks/$TASK_ID" -H "Authorization: Bearer $TOKEN"
```

</TabItem>
</Tabs>

### Link a task to the one it came from

See [Task links](#task-links).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine add-task-link --task-id "$SPLIT_ID" --to-task-id "$SOURCE_ID" --kind derived_from

# Both ends read the link; neither task's readiness changes.
naturali-engine list-task-links --task-id "$SOURCE_ID" --direction in
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: link, error } = await naturaliEngine.tasks.addTaskLink({
  path: { task_id: SPLIT_ID },
  body: { to_task_id: SOURCE_ID, kind: 'derived_from' },
});
if (error) throw new Error(JSON.stringify(error));

const { data: links } = await naturaliEngine.tasks.listTaskLinks({
  path: { task_id: SOURCE_ID },
  query: { direction: 'in' },
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/tasks/$SPLIT_ID/links" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d "{\"to_task_id\":\"$SOURCE_ID\",\"kind\":\"derived_from\"}"

curl -s "$NATURALI_ENGINE_URL/api/v1/tasks/$SOURCE_ID/links?direction=in" \
  -H "Authorization: Bearer $TOKEN"
```

</TabItem>
</Tabs>

### Pause and resume a task's automation

See [Pausing a task](#pausing-a-task).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine pause-task --task-id "$TASK_ID" --reason "credit balance went negative"

# Lifts the pause and dispatches the current state's on_enter if it was suppressed.
naturali-engine resume-task --task-id "$TASK_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: paused, error } = await naturaliEngine.tasks.pauseTask({
  path: { task_id: TASK_ID },
  body: { reason: 'credit balance went negative' },
});
if (error) throw new Error(JSON.stringify(error));

// paused.automation_status === 'paused' once a suppressed state is entered.
await naturaliEngine.tasks.resumeTask({ path: { task_id: TASK_ID } });
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/tasks/$TASK_ID/pause" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"reason":"credit balance went negative"}'

curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/tasks/$TASK_ID/resume" \
  -H "Authorization: Bearer $TOKEN"
```

</TabItem>
</Tabs>

### Migrate every open task

See [Migrating every open task](#migrating-every-open-task).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-workflow-migration --workflow-id "$WORKFLOW_ID" \
  --to-version 3 --state-map '{"triage":"intake"}' --wait true
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: run, error } = await naturaliEngine.workflows.createWorkflowMigration({
  path: { workflow_id: WORKFLOW_ID },
  body: { to_version: 3, state_map: { triage: 'intake' }, wait: true },
});
if (error) throw new Error(JSON.stringify(error));

// run.tasks lists each task as migrated or refused, with the refusal's error.
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/workflows/$WORKFLOW_ID/migrations" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"to_version":3,"state_map":{"triage":"intake"},"wait":true}'
```

</TabItem>
</Tabs>
