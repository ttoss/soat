---
description: 'Bind a starter — manual, webhook, schedule, or event — to an executable target in naturali engine.'
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Triggers

Bind a **starter** (manual, webhook, schedule, or event) to an **executable
target** (orchestration, agent, tool, eval, or workflow) so work runs without a client
call at the moment it should happen.

## Overview

A trigger is a project-scoped resource connecting one starter type to one
target; any starter can activate any target. Every activation is recorded as a
**trigger firing**. A manual fire is **synchronous** and returns the terminal
firing; webhook, schedule, and event fires are **fire-and-forget** and the
firing record holds the outcome.

[`GET /api/v1/triggers/count`](/docs/api/triggers/count-triggers) returns `{ "count": n }` for the same project and
filters (`type`, `target_type`) the list takes, under the same
`triggers:ListTriggers` permission.
Each filter takes one value from its enum; any other value, an empty one or a
repeated parameter is `400 VALIDATION_FAILED`, with the accepted values in
`meta.allowed`.

> See the [Permissions Reference](../permissions.md#triggers) for the IAM action
> strings for this module.

How authority is formed, stored and narrowed: [The Permission Model](../advanced/permission-model.md).

## Related Tutorials

- [Automate a Flow with Triggers](/docs/tutorials/automate-a-flow-with-triggers)

## Data Model

### Trigger

| Field             | Type                                                         | Description                                                                                                                                                                                                |
| ----------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`              | string                                                       | Public identifier (`trg_…`)                                                                                                                                                                                |
| `project_id`      | string                                                       | ID of the owning project (hard security boundary)                                                                                                                                                          |
| `name`            | string                                                       | Human-readable name, unique per project                                                                                                                                                                    |
| `description`     | string \| null                                               | Optional description                                                                                                                                                                                       |
| `type`            | `manual` \| `webhook` \| `schedule` \| `event`               | Starter type. **Immutable after creation**                                                                                                                                                                 |
| `target_type`     | `orchestration` \| `agent` \| `tool` \| `eval` \| `workflow` | Kind of resource activated                                                                                                                                                                                 |
| `target_id`       | string                                                       | Public ID of the target; must exist in the same project at create/update time                                                                                                                              |
| `action`          | string \| null                                               | Tool targets only: the action for `builtin`/`mcp` tools (required for `mcp`; for `builtin`, the firing's input may name it instead; rejected otherwise)                                                    |
| `input`           | object \| null                                               | Static input, shallow-merged under fire-time input (fire-time keys win)                                                                                                                                    |
| `tool_context`    | object \| null                                               | Write-only. Caller context every firing forwards to the run it starts, so a context-dependent agent can be scheduled — see [Carrying tool context](#carrying-tool-context)                                 |
| `cron`            | string \| null                                               | 5-field cron expression (UTC). Required iff `type=schedule`, rejected otherwise                                                                                                                            |
| `events`          | string[] \| null                                             | Event type patterns. Required iff `type=event`, rejected otherwise (see [Event Triggers](#event-triggers)). On write, `event_pattern` is the one-pattern spelling of `events`                              |
| `event_resources` | string[] \| null                                             | Event type only. SRN patterns the event's resource must match; `null` matches any resource in the project                                                                                                  |
| `event_data`      | object \| null                                               | Event type only. A [structured filter](./documents.md#metadata-filters) the event's `data` must match                                                                                                      |
| `active`          | boolean                                                      | Inactive triggers never fire                                                                                                                                                                               |
| `policy_ids`      | string[]                                                     | Required. The policies every firing acts under (see [Execution Identity](#execution-identity))                                                                                                             |
| `secret`          | string                                                       | Webhook type only. Returned **only** on create, rotate, and `GET …/secret`                                                                                                                                 |
| `next_fire_at`    | string \| null                                               | Read-only. Schedule type only. Server-computed next fire time; `null` while inactive, recomputed from now on re-activation                                                                                 |
| `acts_for`        | object \| null                                               | Read-only. Whom the last create or update acted for (its IAM token's `principal`), recorded only; no firing acts for it. `null` when that write named none (see [Execution Identity](#execution-identity)) |
| `created_at`      | string                                                       | ISO 8601 creation timestamp                                                                                                                                                                                |
| `updated_at`      | string                                                       | ISO 8601 last-updated timestamp                                                                                                                                                                            |

### Trigger Firing

| Field             | Type                                             | Description                                                                                                                                                          |
| ----------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`              | string                                           | Public identifier (`trg_fire_…`)                                                                                                                                     |
| `trigger_id`      | string                                           | Public ID of the trigger that fired                                                                                                                                  |
| `project_id`      | string                                           | ID of the owning project                                                                                                                                             |
| `source`          | `manual` \| `webhook` \| `schedule` \| `event`   | How _this_ firing started (manually firing a webhook trigger records `manual`)                                                                                       |
| `status`          | `queued` \| `running` \| `completed` \| `failed` | Firing lifecycle status                                                                                                                                              |
| `input`           | object \| null                                   | Effective (post-merge) input snapshot                                                                                                                                |
| `result`          | object \| null                                   | `{ target_type, result_id, status, output }` — `result_id` is the run/generation public ID; `output` truncated                                                       |
| `error`           | object \| null                                   | `{ code, message, meta }` when the firing failed                                                                                                                     |
| `idempotency_key` | string \| null                                   | `<event_id>:<trigger_id>` for an `event` firing (`event_id` is the `id` in `input`), `<v1>:<trigger_id>` for a `webhook` firing, null otherwise — one firing per key |
| `attempts`        | number                                           | Dispatch starts. Above 1 means an interrupted start was redelivered ([Delivery Guarantees](#delivery-guarantees))                                                    |
| `started_at`      | string \| null                                   | ISO 8601 timestamp when execution began                                                                                                                              |
| `completed_at`    | string \| null                                   | ISO 8601 timestamp when the firing reached a terminal status                                                                                                         |

## Key Concepts

### Who may read a firing

A firing is named under its trigger, `srn:project/<project_id>/trigger/<trigger_id>/trigger_firing/<trigger_firing_id>` ([child resources](./iam.md#resource-types)): a statement on the trigger reaches its firings. [`GET /api/v1/trigger-firings`](/docs/api/triggers/list-trigger-firings) is checked on the trigger's firings, `…/trigger/<trigger_id>/trigger_firing`, and shows only the firings evaluation allows.

### Pinning a firing to its trigger

[`GET /api/v1/trigger-firings/{firing_id}`](/docs/api/triggers/get-trigger-firing) takes `trigger_id`, the filter of [`GET /api/v1/trigger-firings`](/docs/api/triggers/list-trigger-firings), as a query parameter: given, a firing of another trigger is `404`, as if it did not exist, so a [builtin tool](./tools.md#builtin) presetting `trigger_id` reads only that trigger's firings.

### Trigger Types

| Type       | Started by                                                           | Notes                                                     |
| ---------- | -------------------------------------------------------------------- | --------------------------------------------------------- |
| `manual`   | [`POST /api/v1/triggers/{id}/fire`](/docs/api/triggers/fire-trigger) | Synchronous; the response is the terminal firing          |
| `webhook`  | Signed `POST /hooks/triggers/{trigger_id}` (see below)               | Has a `secret`; verified with HMAC-SHA256                 |
| `schedule` | The built-in scheduler on a cron cadence                             | Requires `cron`; `next_fire_at` is server-computed in UTC |
| `event`    | An internal platform event, in-process                               | Requires `events`; no HTTP hop, no secret (see below)     |

The `type` is fixed at creation.

### Targets and Input

Effective input is a shallow merge; fire-time input wins:

```
effective_input = { ...trigger.input, ...fire_time_input, fired_at }
```

`fired_at` is the firing's own time, an ISO 8601 UTC string
(`2026-08-25T12:00:00.000Z`), on every firing (`schedule`, `event`,
`webhook`, manual). It overrides a `fired_at` in the static or fire-time
input, and it is recorded in the firing's `input`, so a redelivered firing
reads the same time. Tool targets do not receive it: their input is the call's
arguments, checked against the tool's own schema.

A scheduled run builds time filters from it, such as a node's `input_mapping`
for a list filtered by `data`. `lt`/`gt` compare strings lexicographically,
which orders ISO 8601 UTC strings of this form by time, so compare against
data stored in the same form:

```json
{
  "input_mapping": {
    "data": { "expires_at": { "lt": { "var": "input.fired_at" } } }
  }
}
```

Per target:

- **Orchestration** → the run `input`, validated against a declared
  `input_schema`, enforced as JSON Schema; a violation returns
  `400 TRIGGER_INPUT_INVALID`, `meta.violations` naming each
  `{ path, message }`.
- **Agent** → messages: `input.messages` (array of `{ role, content }`) verbatim; else
  `input.message` (string) as one user message; else a non-empty object
  JSON-encoded into a user message. Empty input returns
  `400 TRIGGER_INPUT_INVALID`.
- **Tool** → the tool call input, with `trigger.action` forwarded for
  `builtin`/`mcp` tools. `client`-type tools are rejected at creation.
- **Eval** → a **queued** run; `input.agent_version` and
  `input.baseline_run_id` are forwarded, anything else ignored;
  `result.result_id` is the `evrun_…` id to poll. See
  [scheduled runs](./evaluations.md#scheduled-runs).
- **Workflow** → a transition fired on the workflow's tasks; see
  [Workflow Targets](#workflow-targets).

A caller can only bind or fire a trigger to a target it could start itself:
`orchestrations:StartRun`, `agents:CreateAgentGeneration`, `tools:CallTool`,
`evaluations:RunEval`, or, for a workflow, `tasks:TransitionTask` on the
workflow's tasks.

### Workflow Targets

A trigger with `target_type: "workflow"` and a workflow's id as `target_id`
moves that workflow's tasks. Its `input` says which and how:

| Key          | Required | Meaning                                                                                                                             |
| ------------ | -------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `transition` | yes      | The transition fired on each matched task                                                                                           |
| `from_state` | yes      | Only tasks currently in this state; the transition must leave it                                                                    |
| `match`      | yes      | Non-empty object: a task field (`assignee` or `metadata.<key>`) → a [JSON Logic](https://jsonlogic.com) value over the firing input |
| `payload`    | no       | Object of JSON Logic values over the firing input, sent as the transition's `payload`                                               |

```json
{
  "type": "event",
  "events": ["repositories.pull_request_merged"],
  "target_type": "workflow",
  "target_id": "wf_…",
  "input": {
    "transition": "deliver",
    "from_state": "in_progress",
    "match": { "metadata.implements": { "var": "data.pull_request.url" } },
    "payload": {
      "changed_paths": { "var": "data.pull_request.changed_paths" }
    }
  },
  "policy_ids": ["pol_…"]
}
```

- **Matching.** The firing input is the effective input above; for an `event`
  firing, `data` is the event's payload. A task matches when it is in
  `from_state` and each named field equals its evaluated value (a `metadata`
  key compares the stored value exactly: a number never matches its string
  spelling). A value that evaluates to nothing matches no task; one that
  evaluates to an object or array fails the firing with
  `TRIGGER_INPUT_INVALID`.
- **Each move is a transition.** Every matched task is moved as
  [`POST /api/v1/tasks/{task_id}/transitions`](/docs/api/tasks/transition-task)
  moves it: `tasks:TransitionTask` is checked on the task under the firing's
  authority, the workflow's guards and approvals apply, and the task records
  the move in its history with the firing's principal (`trigger`, or the
  caller of a manual fire) and emits its events.
- **The firing records the outcome.** `result.output` is
  `{ transition, moved, refused }`: each task moved with the state it reached,
  and each refused with the error `code` and `message` (a guard, a missing
  permission, a full state). Refusals do not stop the other tasks, and a
  firing that matches nothing completes with both lists empty.
- **Checked when written.** Create and update refuse a workflow outside the
  project (`TRIGGER_TARGET_NOT_FOUND`), and an `input` without `transition`,
  `from_state` or a non-empty `match`, naming a field `match` does not know,
  holding malformed JSON Logic, or naming a transition the workflow lacks or
  that does not leave `from_state` (`TRIGGER_INPUT_INVALID`).

### Firing Status Semantics

`completed` means the target invocation returned **without throwing**; a
paused orchestration run or a `requires_action` generation is still a completed
firing, with the target's own status in `result.status`. `failed` records the
error, including a `failed` orchestration run.

### Execution Identity

A trigger acts under its own `policy_ids`, a grant ([Grant and caps](./iam.md#grant-and-caps)), never its creator's grant:

| Started by                                                                   | Acts as                   | `acted_as` on the firing                               |
| ---------------------------------------------------------------------------- | ------------------------- | ------------------------------------------------------ |
| `schedule`, `webhook`, `event` (no caller)                                   | `policy_ids`              | `{ principal_type: "trigger", principal_id: "trg_…" }` |
| [`POST /api/v1/triggers/{trigger_id}/fire`](/docs/api/triggers/fire-trigger) | the caller ∩ `policy_ids` | the caller (`user` or `api_key`)                       |

The server mints a short-lived token with that grant, confined to the
trigger's project, and the target runs with the trigger as its caller: an
agent target's generation runs as that grant ∩ the agent's own
[`policy_ids`](./agents.md#execution-identity). The grant must allow starting
the target at every fire, checked where the target starts: a target it may not
start fails the firing with `FORBIDDEN` in its `error`.
Policies are read at every fire and every call, so editing one takes effect
immediately.

Security invariants:

- **A trigger does no more than its writer could.** Every create and every
  update, through the REST API or a formation, is checked against the trigger
  as the write leaves it, whichever fields the request names: the writer
  holds every grant of its `policy_ids` inside the trigger's project (else
  `403 POLICY_GRANT_NOT_HELD`, with `meta.ungranted` listing each grant not
  held), may start its target (`orchestrations:StartRun`,
  `agents:CreateAgentGeneration`, `tools:CallTool`, `evaluations:RunEval` or
  `tasks:TransitionTask` on a workflow's tasks, else `403 ACTION_NOT_HELD`) and may use every secret its stored
  `tool_context` names. A refused write leaves the trigger unchanged.
  [`POST /api/v1/triggers/{trigger_id}/fire`](/docs/api/triggers/fire-trigger)
  asks the target-start action of the firer whenever the body carries a
  non-empty `input` or `tool_context`; the firing itself acts as the firer ∩
  `policy_ids`.
- **Editing a policy a trigger carries**
  ([`PUT /api/v1/policies/{policy_id}`](/docs/api/policies/update-policy))
  asks the same of the editor in every project such a trigger lives in. A
  grant is held when one `Allow` of each of the caller's policy sets covers
  its action and resource patterns, unconditioned or under the same
  condition, and no `Deny` of the caller's overlaps it. A grant on `*` reads
  as the trigger's project; one naming another project is ignored.
- **A firing stores its authority.** The firing row, and every run or
  generation it starts, stores the authority it acts under: the trigger's
  `policy_ids` alone for a firing nobody called, or those ∩ the caller's whole
  authority for a manual fire. Every later drive of that work
  runs under it. A firing the sweep redelivers runs under the stored one.
- **A firing nobody called acts as the trigger, for nobody.** The trigger
  is its own principal (`trigger`), the way an eval or a decider is: its
  `policy_ids` are the whole grant, and no person's credential stands behind
  it. Every create and update records whom the write acted for (`acts_for`,
  the IAM token's `principal`), and that is a record only:
  [revoking](./iam.md) that principal, or deleting the user or key that wrote
  the trigger, leaves the trigger firing.
- **No recursion.** Work a firing began cannot call the fire endpoint (`403`).
- **Deleting the trigger stops its firings.** Work under a trigger that no
  longer exists authorizes nothing: every call is `403 FORBIDDEN`.
- **Fail closed.** A firing whose row stores no authority records
  `409 WORK_AUTHORITY_MISSING`. A referenced policy cannot be deleted
  (`409 POLICY_HAS_DEPENDENTS`). A deleted target makes the firing record the
  error.
- **Secret hygiene.** Webhook secrets are 32 random bytes (hex), never returned
  in list/get responses, rotatable, compared timing-safe, and stored
  AES-256-GCM encrypted (as [secrets](./secrets.md)) under
  `SECRETS_ENCRYPTION_KEY`; decrypted only to verify a signature or for a
  caller with `triggers:GetTriggerSecret`.

### Inbound Webhook Endpoint

A `webhook` trigger is fired through a public endpoint **outside `/api/v1`**:

```
POST /hooks/triggers/{trigger_id}
```

No bearer token, no snake→camel transform of the payload, not in the generated
SDK/CLI/MCP surface. The caller signs a Unix timestamp and the **raw request body** (the header is prefixed by [`NATURALI_ENGINE_HEADER_PREFIX`](../self-hosting/configuration.md#header-prefix)):

```
X-Naturali-Engine-Signature: t=<unix seconds>,v1=<hex(HMAC-SHA256(secret, "<t>.<body>"))>
```

- `t` more than 300 seconds from the server clock, either way, is `401`.
- Each signed delivery fires once: the same `t=,v1=` again is
  `409 HOOK_DELIVERY_REPLAYED`. A retry is signed at a new `t`. The firing's
  `idempotency_key` is `<v1>:<trigger_id>`.
- Any other form is `401`: `sha256=<hex>`, the elements reordered, or a
  space after the comma.

Responses:

| Condition                                  | Status | Body                                |
| ------------------------------------------ | ------ | ----------------------------------- |
| Unknown or non-webhook trigger             | `404`  | Existence is not leaked             |
| Missing or bad signature, or `t` too far   | `401`  |                                     |
| Inactive trigger (after a valid signature) | `409`  |                                     |
| Signed delivery already accepted           | `409`  | `HOOK_DELIVERY_REPLAYED`            |
| Invalid JSON body                          | `400`  |                                     |
| Orchestration `input_schema` violation     | `400`  | With details                        |
| Accepted                                   | `202`  | `{ firing_id, trigger_id, status }` |

The body (max 1 MiB) is the fire-time input; a non-object JSON value is wrapped
as `{ "payload": … }`. The firing runs in the background; poll the firing
record. Test locally with
[`naturali-engine listen`](../cli/usage.md#testing-webhooks-locally). The signature scheme
mirrors outbound [webhooks](./webhooks.md).

### Event Triggers

An `event` trigger subscribes to naturali engine's internal event bus (the one
[webhooks](./webhooks.md) deliver from), so no public URL, HMAC, secret or
retry policy is needed for an in-process hop:

```json
{
  "name": "summarize-ingested",
  "type": "event",
  "events": ["documents.ingested", "collections.*"],
  "event_resources": ["srn:project/proj_ABC/document/*"],
  "event_data": { "status": "ready", "size": { "gte": 1000 } },
  "target_type": "agent",
  "target_id": "agent_ABC",
  "policy_ids": ["pol_ABC"]
}
```

A trigger fires when the event's type matches any `events` item, **and** its
resource matches any `event_resources` item (absent = any resource in the
project), **and** its `data` matches `event_data`. An `event_resources` item
matches the event's `srn`, its ancestors, a document's or file's path alias and,
on a move, the path it left, so `srn:project/proj_ABC/path/reports/**/*` fires
when a document enters `/reports/` and when one leaves it
([webhook event filter](./webhooks.md#event-filter)). `event_data`
is the [structured filter](./documents.md#metadata-filters) grammar: a top-level field to a
value, or to `in`, `gt`, `gte`, `lt`, `lte`, `prefix`, ANDed across fields; an absent
field never matches. A different combination per type (X only from A, Y only
from B) is two triggers.

The filter and the read guard below are the ones a [webhook](./webhooks.md#event-filter) applies, field for field.

**Pattern grammar** for `events`:

| Pattern              | Matches                                  |
| -------------------- | ---------------------------------------- |
| `documents.ingested` | that event only                          |
| `documents.*`        | every event in the `documents` namespace |
| `*`                  | every event in the project               |

To act when an actor connects a provider, subscribe to
`oauth_connections.connected` with `event_data: { "oauth_client_id": "oauc_…" }`;
`oauth_connections.disconnected` announces a lost connection (see
[OAuth Connections](./oauth-connections.md#events)).

A pattern whose first segment is a **platform namespace** must resolve to a
[registered event](../webhook-events.md); `documents.ingsted` is rejected with
`400 INVALID_EVENT_PATTERN`. A name outside every platform namespace
(`orders.shipped`) is accepted as written, since an orchestration
[`emit_event` node](./orchestrations.md) emits names naturali engine does not own.

**Deployment-registered events.** A deployment fronting naturali engine registers events
of its own in the `events` of its
[IAM registrations file](./iam.md#registered-events), each with the resource
type it is about (a project type, or a child such as `session`, named under
its parent) and the action that reads that resource, and
publishes each occurrence into a project with
[`POST /api/v1/projects/{project_id}/events`](/docs/api/projects/publish-project-event).
An event trigger hears it as it hears a platform event: the same pattern
grammar (a registered namespace is checked like a platform one), the same
`event_resources` and `event_data` filters, the same read guard and
`EVENTS_UNREADABLE` check, here with the registered read action, the same
causation guard and the same envelope as input:

```json
{
  "event": "repositories.pull_request_merged",
  "resource_type": "repository",
  "resource_id": "1296269",
  "srn": "srn:project/proj_ABC/repository/1296269",
  "data": { "number": 17, "base": "main" }
}
```

**The event payload is the firing input**, the same
[envelope](./webhooks.md#event-payload) a webhook subscriber receives:

```json
{
  "id": "0b8e7a52-5c1e-4f0e-9a43-3f6f2b8d9c11",
  "event": "documents.ingested",
  "project_id": "proj_ABC",
  "resource_type": "document",
  "resource_id": "doc_XYZ",
  "srn": "srn:project/proj_ABC/document/doc_XYZ",
  "path": "/reports/q1.pdf",
  "data": { "...": "..." },
  "timestamp": "2026-08-25T12:00:00.000Z"
}
```

For an agent target it is JSON-encoded into a user message; for an
orchestration target it is the run input (an `input_schema` sees these keys).
Static `input` adds fields; fire-time keys win.

**Scope and read guard.** Only the trigger's own project's events match, and
an event is delivered only when the trigger's `policy_ids` allow reading its
resource (the resource's `Get` action, such as `documents:GetDocument`, on the
event's `srn` and current path), so a trigger never receives events about
resources its identity cannot see. A custom event from an orchestration
[`emit_event` node](./orchestrations.md) is about its run
(`orchestrations:GetRun`).

**A subscriber reads what it subscribes to.** A create or update leaving an
event trigger or a [webhook](./webhooks.md#policy-ids-and-the-read-guard)
subscribed to a platform namespace its `policy_ids` cannot read is refused
with `400 EVENTS_UNREADABLE`; `meta.unread` lists each such namespace with its
read `action` and the `resource` checked. An update is checked against the
filter and policies it leaves. The check is the read guard's, on
`srn:project/<project>/<type>` (`srn:project/<project>/<parent>/*/<type>` for a
child type), or on each `event_resources` item reaching into that type, so a policy reading one resource covers a subscriber whose
`event_resources` names only it. `*` needs a read on every namespace. A name
outside every platform or registered namespace is not checked. A registered
event in a platform namespace (`conversations.started` beside
`conversations.created`) adds its own read to that namespace.

#### Loops and Cost

Two guards apply to event triggers:

**Causation depth.** Every event carries the chain of trigger firings that led
to it. A trigger refuses to extend a chain that already names it (stopped on the
first recurrence) or that is already `5` hops deep. Either refusal records a
`failed` firing with `error.code = TRIGGER_CAUSATION_LIMIT` and files an
[`event_trigger_loop` exception](./exceptions.md) (severity `warning`, deduped
on the trigger). Like the workflow [automation chain budget](./workflows.md),
this is a backstop: bound the cycle in your wiring.

The chain follows the work wherever naturali engine calls back into itself: a run, a
generation, a `builtin` tool call, and a write an `http` or `mcp` tool's server
makes back into the API with the [`X-Naturali-Engine-Causation`](./tools.md#causation-x-naturali-engine-causation)
header it received. A loop through a system that drops that header — a
[webhook](./webhooks.md) receiver or tool server that calls back without it —
starts a fresh chain and is not detected. A deployment publishing an event
caused by such a call sends the header back on the publish, so the event
carries the chain.

**Quota admission.** A firing is admitted against the project's `requests`
[quotas](./quotas.md) before dispatch (an event trigger bypasses the HTTP
middleware that admits other requests). A breach records a `failed` firing with
`error.code = QUOTA_EXCEEDED` and starts nothing. Only `project`-scope quotas
apply; the firing arrives on no API key, and an `api_key`-scope cap is a cap on a credential.

#### Delivery Guarantees

A matched event is written as a `queued` firing before the trigger's
credentials are resolved and before its target is touched. From that point the
firing belongs to the database, so a process that dies mid-dispatch leaves a
row another process redelivers.

- **At-least-once.** A firing whose dispatch was interrupted is retried once
  its lease lapses, up to three starts. A firing interrupted _after_ its target
  started runs that target again, so an event target must be idempotent.
- **Deduplicated per (event, trigger).** Each event firing carries an
  `idempotency_key` of `<event_id>:<trigger_id>`, so the same event reaching
  the same trigger twice produces one firing. A target that must not act twice
  deduplicates on the envelope's `id`, which a webhook subscribed to the same
  event receives too.
- **Unordered.** Sequential events may fire in either order; triggers on the
  same event fire independently.

`attempts` above 1 means a start was interrupted. A target that _refused_ the
work is different: that firing is `failed` with the reason in `error`, and is
never retried.

A schedule or event firing refused before it starts (an input its target
refuses, `400 TRIGGER_INPUT_INVALID`, or an authority that no longer resolves)
is recorded as a `failed` firing with the refusal in `error`; a manual or
webhook fire answers the refusal to its caller and records none.

A firing interrupted three times without reaching a result is closed `failed`
with `error.code = TRIGGER_FIRING_ABANDONED`, so it does not sit `queued` with
nothing coming for it.

### Schedules and Misfire Coalescing

A `schedule` trigger is evaluated by a DB-driven poller. Cron expressions are
strictly 5-field, evaluated in **UTC**; an invalid one is rejected with
`400 INVALID_CRON_EXPRESSION`. `* * * * *` fires every minute, within the
poller's interval, unless the project sets a floor.

**Interval floor:** a project's `min_trigger_interval_seconds` (set by an
admin; see [Projects](./projects.md)) refuses a `schedule` trigger whose `cron`
leaves less than that many seconds between its two closest firings, with
`400 TRIGGER_INTERVAL_BELOW_FLOOR`. The check runs on every create and update —
REST, a `builtin` tool, and a formation once its `cron` is resolved. A trigger
stored before the floor was set keeps firing and is refused at its next
update; `fire` and firings are not measured.

Each due trigger is claimed with an atomic
conditional update, so exactly one instance fires it.

**Misfire coalescing:** `next_fire_at` is recomputed from _now_ after each
claim, so firings missed while the server was down **coalesce into at most one**
catch-up firing on restart.

### Common Errors

| Code                           | Status | Cause                                                                                                                                                                                                                                                                                                          | What to do                                                                                                                                                                                                                               |
| ------------------------------ | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `INVALID_CRON_EXPRESSION`      | `400`  | `cron` is missing a field or otherwise not a valid 5-field expression                                                                                                                                                                                                                                          | Fix the expression; it is always evaluated in **UTC**                                                                                                                                                                                    |
| `TRIGGER_INTERVAL_BELOW_FLOOR` | `400`  | The `cron` fires more often than the project's `min_trigger_interval_seconds`; `meta` carries the floor, the measured `interval_seconds` and the `cron`                                                                                                                                                        | Space the firings at least the floor apart, or have an admin lower it                                                                                                                                                                    |
| `INVALID_EVENT_PATTERN`        | `400`  | An `events` item is malformed, or names a platform namespace with no registered event matching it (a typo)                                                                                                                                                                                                     | Use `*`, `prefix.*`, or an exact registered event name — see [Event Triggers](#event-triggers)                                                                                                                                           |
| `TRIGGER_CAUSATION_LIMIT`      | `409`  | An event trigger refused to extend the causal chain that reached it — it is already in the chain, or the chain ran past the depth cap                                                                                                                                                                          | Recorded on the firing, never returned to a caller. Break the cycle in the wiring; see [Loops and Cost](#loops-and-cost)                                                                                                                 |
| `EVENTS_UNREADABLE`            | `400`  | An event trigger's `policy_ids` cannot read a platform namespace its `events` subscribe to                                                                                                                                                                                                                     | Add each `meta.unread` action to a policy, or narrow `events` or `event_resources`; see [Event Triggers](#event-triggers)                                                                                                                |
| `TRIGGER_TARGET_NOT_FOUND`     | `400`  | `target_id` does not exist in the trigger's project                                                                                                                                                                                                                                                            | Verify the target ID and that it belongs to the same project as the trigger                                                                                                                                                              |
| `TRIGGER_ACTION_NOT_ALLOWED`   | `400`  | An invalid field combination for `type`/`target_type` — e.g. `cron` on a non-`schedule` trigger or none on a `schedule` one, `events`, `event_resources` or `event_data` on a non-`event` trigger (or no `events` on an `event` trigger), `action` on a non-tool target, or a `client`-type tool as the target | Check the [Trigger Types](#trigger-types) and [Targets and Input](#targets-and-input) rules                                                                                                                                              |
| `TRIGGER_INPUT_INVALID`        | `400`  | Input doesn't satisfy the target — empty agent input, a field missing/mismatched against an orchestration's `input_schema`, or a [workflow target](#workflow-targets) `input` that is incomplete, malformed, or names a transition that does not leave `from_state`                                            | Supply the required input fields for the target type                                                                                                                                                                                     |
| `TRIGGER_NOT_ACTIVE`           | `409`  | The trigger's `active` field is `false`                                                                                                                                                                                                                                                                        | `PATCH` the trigger with `active: true` before firing                                                                                                                                                                                    |
| `TRIGGER_RECURSION_FORBIDDEN`  | `403`  | Work a firing began tried to call the fire endpoint                                                                                                                                                                                                                                                            | Fire the trigger with a user/API-key credential; a trigger cannot fire another trigger                                                                                                                                                   |
| `NAME_CONFLICT`                | `409`  | A trigger with that `name` already exists in the project                                                                                                                                                                                                                                                       | Choose a different name                                                                                                                                                                                                                  |
| `POLICY_GRANT_NOT_HELD`        | `403`  | The trigger, as the write leaves it, carries a policy granting a permission the caller does not hold in its project                                                                                                                                                                                            | Carry only policies inside your own grants (`meta.ungranted` lists the rest), or have a caller who holds them write it                                                                                                                   |
| `ACTION_NOT_HELD`              | `403`  | The trigger, as the write leaves it, starts a target the caller may not start                                                                                                                                                                                                                                  | Point it at a target you may start (`meta.action` on `meta.resource`), or have a caller who may write it                                                                                                                                 |
| `POLICY_HAS_DEPENDENTS`        | `409`  | Attempted to delete a policy while a trigger's `policy_ids` still names it                                                                                                                                                                                                                                     | Detach the policy from the trigger first, or delete the trigger                                                                                                                                                                          |
| `RESOURCE_NOT_FOUND`           | `404`  | The trigger or firing ID doesn't exist (or isn't in the caller's project)                                                                                                                                                                                                                                      | Check the ID and project scope                                                                                                                                                                                                           |
| `SECRET_NOT_DECRYPTABLE`       | `500`  | The stored signing secret is not valid ciphertext — encrypted under a different `SECRETS_ENCRYPTION_KEY`                                                                                                                                                                                                       | Rotate the secret ([`POST /triggers/{id}/rotate-secret`](/docs/api/triggers/rotate-trigger-secret)) to replace it, or restore the original key. A webhook trigger in this state cannot authenticate inbound deliveries until it is fixed |

Inbound webhook endpoint errors: see the [table above](#inbound-webhook-endpoint).

**A `schedule` trigger never fires:** confirm `active` is `true`, `next_fire_at` is set, and the server was not started with `NATURALI_ENGINE_TRIGGER_SCHEDULER_DISABLED=true`.

**A firing's `status` never leaves `queued`/`running`:** webhook and schedule firings are fire-and-forget; poll [`GET /trigger-firings/{id}`](/docs/api/triggers/get-trigger-firing). Only `event` firings are redelivered ([Delivery Guarantees](#delivery-guarantees)); for the others, inspect `error.code`/`error.message` and re-fire manually.

### Formation Support

A [Formation](./formations.md) template declares a trigger as the `trigger`
resource type with properties `name`, `description`, `type`, `target_type`,
`target_id`, `action`, `input`, `cron`, `events`, `event_pattern`,
`event_resources`, `event_data`, `active`, and `policy_ids`. Use
`{ "ref": "LogicalId" }` for `target_id` and each `policy_ids` item, and
`ref_attr` to capture a webhook trigger's generated secret as an output. A
`ref`, `param` or `sub` may also stand for any value in `cron`, `events`,
`event_resources` or `event_data` (an `event_data` value, `in` item or
bound); a field holding one is checked once it resolves, at apply:

```json
{
  "resources": {
    "DailyFlow": { "type": "orchestration", "properties": { "...": "..." } },
    "DailyFlowRunner": {
      "type": "policy",
      "properties": {
        "document": {
          "statement": [
            {
              "effect": "Allow",
              "action": ["orchestrations:StartRun"],
              "resource": ["srn:project/proj_V1StGXR8Z5jdHi6B"]
            }
          ]
        }
      }
    },
    "DailyCycle": {
      "type": "trigger",
      "properties": {
        "name": "daily-cycle",
        "type": "schedule",
        "target_type": "orchestration",
        "target_id": { "ref": "DailyFlow" },
        "cron": "0 8 * * *",
        "input": { "cycle": "daily" },
        "active": true,
        "policy_ids": [{ "ref": "DailyFlowRunner" }]
      }
    }
  }
}
```

### Carrying tool context

A tool that authorizes per call reads its credential from the caller's
[`tool_context`](../advanced/tool-context.md) through a `{{context:<key>}}`
token. A firing has no caller, so the bag is stored on the trigger and
forwarded to every run it starts:

```json
{
  "name": "daily-advertiser-report",
  "type": "schedule",
  "cron": "0 9 * * *",
  "target_type": "orchestration",
  "target_id": "orch_V1StGXR8Z5jdHi6B",
  "tool_context": {
    "ocaToken": "{{secret:sec_V1StGXR8Z5jdHi6B}}",
    "advertiserId": "adv_123"
  }
}
```

A value may be a [`{{secret:sec_...}}`](./secrets.md) reference, which is what
a credential should be: the plaintext stays in the secret store and the trigger
holds only its id. References resolve **at fire time**, so rotating the secret
changes what the next firing sends without touching the trigger. A reference
that is not in the id form (`400 INVALID_TEMPLATE_TOKEN` — a secret's name does
not resolve) or names a secret that does not exist in the project
(`400 SECRET_NOT_FOUND`) is refused when the trigger is written rather than at
3am on a firing nobody is watching.

A firing sends each referenced secret to the target, so writing a reference
needs `secrets:UseSecret` on that secret, besides `triggers:CreateTrigger` /
`triggers:UpdateTrigger`; so does changing the target of a trigger whose stored
bag holds one. Without it the write is `403 FORBIDDEN`, `meta.secret_ids`
naming each secret refused.

The bag is **write-only** — accepted on create and update, never returned by a
read — so the record cannot be used to recover a value. A manual
[`fire`](/docs/api/triggers/fire-trigger) may pass its own `tool_context`,
shallow-merged per key over the stored one, which is the one path that can
supply a value without storing it. A fire-time value is forwarded exactly as
written: only the stored bag resolves `{{secret:...}}`, so firing a trigger is
not a way to read a secret the caller could not read already.

The credential a firing sends is bounded by what the trigger's
[execution identity](#execution-identity) may already do; `tool_context` decides what
a tool is told, not what the firing is allowed to reach.

## Configuration

| Environment Variable                 | Required | Description                                               |
| ------------------------------------ | -------- | --------------------------------------------------------- |
| `NATURALI_ENGINE_TRIGGER_SCHEDULER_INTERVAL_MS` | No       | Scheduler poll interval in milliseconds (default `30000`) |
| `NATURALI_ENGINE_TRIGGER_SCHEDULER_DISABLED`    | No       | Set to `true` to disable the schedule poller              |

## Examples

### Create a schedule trigger

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-trigger \
  --project-id proj_ABC \
  --name "Daily Cycle" \
  --type schedule \
  --target-type orchestration \
  --target-id orch_XYZ \
  --cron "0 8 * * *" \
  --policy-ids '["pol_ABC"]'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';
const naturaliEngine = new NaturaliEngineClient({
  baseUrl: 'https://api.example.com',
  token: 'sk_...',
});

const { data, error } = await naturaliEngine.triggers.createTrigger({
  body: {
    project_id: 'proj_ABC',
    name: 'Daily Cycle',
    type: 'schedule',
    target_type: 'orchestration',
    target_id: 'orch_XYZ',
    cron: '0 8 * * *',
    policy_ids: ['pol_ABC'],
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/triggers \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "project_id": "proj_ABC",
    "name": "Daily Cycle",
    "type": "schedule",
    "target_type": "orchestration",
    "target_id": "orch_XYZ",
    "cron": "0 8 * * *",
    "policy_ids": ["pol_ABC"]
  }'
```

</TabItem>
</Tabs>

### Create an event trigger

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-trigger \
  --project-id proj_ABC \
  --name "Summarize Ingested" \
  --type event \
  --events '["documents.ingested"]' \
  --event-data '{"status":"ready"}' \
  --target-type agent \
  --target-id agent_ABC \
  --policy-ids '["pol_ABC"]'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.triggers.createTrigger({
  body: {
    project_id: 'proj_ABC',
    name: 'Summarize Ingested',
    type: 'event',
    events: ['documents.ingested'],
    event_data: { status: 'ready' },
    target_type: 'agent',
    target_id: 'agent_ABC',
    policy_ids: ['pol_ABC'],
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/triggers \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "project_id": "proj_ABC",
    "name": "Summarize Ingested",
    "type": "event",
    "events": ["documents.ingested"],
    "event_data": { "status": "ready" },
    "target_type": "agent",
    "target_id": "agent_ABC",
    "policy_ids": ["pol_ABC"]
  }'
```

</TabItem>
</Tabs>

### Fire a trigger manually

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine fire-trigger --trigger-id trg_ABC --input '{"reason":"manual run"}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.triggers.fireTrigger({
  params: { path: { trigger_id: 'trg_ABC' } },
  body: { input: { reason: 'manual run' } },
});
if (error) throw new Error(JSON.stringify(error));
// data is the terminal firing: data.status is 'completed' or 'failed'
// data.result.result_id references the run / generation that was started
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/triggers/trg_ABC/fire \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{ "input": { "reason": "manual run" } }'
```

</TabItem>
</Tabs>

### Call the inbound webhook endpoint

```bash
BODY='{"event":"push","ref":"main"}'
T=$(date +%s)
SIG="t=$T,v1=$(printf '%s' "$T.$BODY" | openssl dgst -sha256 -hmac "$SECRET" | awk '{print $2}')"

curl -X POST https://api.example.com/hooks/triggers/trg_ABC \
  -H "Content-Type: application/json" \
  -H "X-Naturali-Engine-Signature: $SIG" \
  -d "$BODY"
# → 202 { "firing_id": "trg_fire_...", "trigger_id": "trg_ABC", "status": "queued" }
```

### List a trigger's firings

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-trigger-firings --trigger-id trg_ABC
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.triggers.listTriggerFirings({
  params: { query: { trigger_id: 'trg_ABC' } },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X GET "https://api.example.com/api/v1/trigger-firings?trigger_id=trg_ABC" \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>
