---
description: "Cursor-paginated feed of every autonomously executed action, for 'what did agents do today' auditability in naturali engine."
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Activity

A cursor-paginated feed of every autonomously executed action.

## Overview

One entry per autonomous execution: a tool call, an approval resolution, an exception filing, a schedule firing. The [audit log](./audit-log.md) is **principal-centric** (who authorized a request: a `user` or `api_key`); activity is **agent/run-centric**. Security-relevant events (a policy `deny`, a decision-changing guardrail evaluation) stay on the audit log.

No public create endpoint; entries are platform-written. The feed is read-only and append-only, and pages by cursor like every list.

> See the [Permissions Reference](../permissions.md) for the IAM action strings for this module.

## Data Model

### ActivityEntry

| Field | Type | Description |
|---|---|---|
| `id` | string | Public ID, `acte_` prefix |
| `project_id` | string | Owning project |
| `kind` | string | `action_executed`, `decision_answered`, `decision_created`, `exception_created`, `schedule_fired`, `share_cap_exceeded`, `share_resumed`, `share_revoked`, `share_suspended`, `tool_resolution_failed`, `usage_quantity_invalid` |
| `severity` | string | `info`, `warning`, `critical` |
| `summary` | string | Human-readable one-line description |
| `detail` | object \| null | Kind-specific structured context (tool id, node id, guardrail policy version) |
| `orchestration_run_id` | string \| null | Originating orchestration run, if any |
| `agent_id` | string \| null | Associated agent, if any |
| `generation_id` | string \| null | Agent generation the entry was produced during, if any |
| `ref_id` | string \| null | Producer-specific reference (the approval, exception, share or trigger id the entry came from, or the executed tool's id) |
| `created_at` | string | Append-only timestamp |

`orchestration_run_id` / `agent_id` / `generation_id` / `guardrail_version` are bare public ids, not foreign keys, matching [Exceptions](./exceptions.md#exceptionitem). Node id and guardrail policy version live in `detail`; the provenance every kind may share (`orchestration_run_id`, `agent_id`, `generation_id`, `ref_id`) are indexed columns.

## Key Concepts

### Activity vs. the audit log vs. traces

Three surfaces record what happened:

| Surface | Question it answers | Subject |
|---|---|---|
| **Activity** (this module) | *What did the agents do?* | the [agent](./agents.md) / [orchestration run](./orchestrations.md) |
| [**Audit log**](./audit-log.md) | *Who did what to the platform, and was it allowed?* | the principal — a [user](./users.md) or [API key](./api-keys.md) |
| [**Traces**](./traces.md) | *How did one generation actually execute?* | a single [generation](./generations.md)'s step-by-step tree |

Field-level contrast with the audit log:

| | Activity | [Audit log](./audit-log.md) |
|---|---|---|
| Classifier | `kind` — one of four fixed values; never a permission string | `action` — **is** the [permission-action string](./iam.md#actions) that authorized the request |
| Subject | `orchestration_run_id`, `agent_id`, `ref_id` — no principal is recorded at all | `principal_type` / `principal_id` ([user](./users.md) / [API key](./api-keys.md)) |
| Target | `ref_id` plus free-form `detail` | [`resource_srn`](./iam.md#naturali-engine-resource-names-srns) + `resource_public_id` |
| Outcome | `severity` — records only what **happened** | `status` (HTTP), so **denied attempts are recorded too**, as `403` |
| Request forensics | none | `request_id`, `ip`, `user_agent` |
| Written by | four [producers](#producers) — two event subscriptions, two direct hooks | middleware, once per mutating `/api/v1` request that authorizes |
| Immutability | no update path exists, but it is a convention — not enforced by model hooks | [hard-enforced append-only, with a retention sweep](./audit-log.md#append-only--retention) |
| Reading | [cursor pagination](#cursor-pagination), no export | cursor pagination plus [NDJSON export](./audit-log.md#ndjson-export) |

Security-relevant events stay on the audit log even when activity-shaped: a [guardrail](./guardrails.md) evaluation that *changed* a call's outcome is mirrored as a [system-originated entry](./audit-log.md#system-originated-entries) (`detail.kind: guardrail_evaluation`); see [Evaluation Audit Record](./guardrails.md#evaluation-audit-record).

Neither is a superset of the other. A call a guardrail blocked produces an audit record and **no** `action_executed` entry; a call that ran produces an `action_executed` entry while the audit log records the principal who triggered the enclosing request.

### Severity

Severity defaults per kind, and a producer may override it:

| Kind | Default severity | Why |
|---|---|---|
| `action_executed` | `info` | Routine autonomous operation |
| `decision_answered` | `info` | Routine autonomous operation |
| `decision_created` | `info` | An approval waiting on a person is routine autonomous operation |
| `exception_created` | `warning` | An exception was already filed — an anomaly, by definition |
| `schedule_fired` | `info` | Routine autonomous operation |
| `share_cap_exceeded` | `warning` | A call through an accepted share was refused by its cap |
| `share_resumed` | `info` | An accepted share is granted again |
| `share_revoked` | `warning` | Something the project accepted stopped being granted, for good |
| `share_suspended` | `warning` | Something the project accepted stopped being granted |
| `tool_resolution_failed` | `warning` | The turn ran without tools it was configured to have |
| `usage_quantity_invalid` | `warning` | A tool call went unpriced because its price row read no valid quantity |

`exception_created` **inherits the filed [exception](./exceptions.md#severity)'s severity**, so a `run_failed` exception (`critical`) records a `critical` entry; the `warning` default applies only when the event carries no recognized severity. This is the only path that writes `critical`, so `severity=critical` surfaces entries a `kind` filter cannot.

### Filtering

`kind`, `severity`, `agent_id`, `generation_id` and `orchestration_run_id` are all query parameters on [`GET /api/v1/activity`](/docs/api/activity/list-activity), and all compose: an entry carries one agent, one generation and one run, so naming two narrows to the entries where both hold. `kind` and `severity` take one value each; a value outside their enum, an empty one or a repeated parameter is `400 VALIDATION_FAILED`, with the accepted values in `meta.allowed`.

`generation_id` is what makes `tool_resolution_failed` usable during an incident rather than merely alertable — the warning for one suspect turn is a single query, not a scan of the project's feed. `action_executed` carries the same id, so "everything this turn did" is the same query without a `kind`.

### Cursor pagination

[`GET /api/v1/activity`](/docs/api/activity/list-activity) returns `next_cursor`; pass it back as `cursor`. `null` means no more data. As on every list ([Pagination](../api/index.md#pagination)), a page never shifts as entries arrive, and a cursor sent with other filters is `400 INVALID_CURSOR`.

### NDJSON export

[`GET /api/v1/activity/export`](/docs/api/activity/export-activity) streams a project's entries as newline-delimited JSON, one entry object per line, for archiving the feed before the retention window expires.

- **Oldest first**, where the feed itself reads newest first: a feed answers what just happened, and a file is read start to end.
- `project_id` names the project, or a [project-bound credential](./projects.md#project-selection) implies its own; every list filter (`kind`, `severity`, `agent_id`, `generation_id`, `orchestration_run_id`) applies identically.
- The response streams and pages internally.
- Authorized by `activity:ExportActivity`, separate from `activity:ListActivity`.

### Retention

Entries are kept **indefinitely**: no delete endpoint and, unlike the [audit log](./audit-log.md#append-only--retention), no pruning sweep, so `activity_entries` grows with execution volume.

Nothing reads aged entries: the feed pages newest-first, so pruning out of band is safe. Guardrail rate keys read the [usage meter](./usage.md#tool-executions), not the feed.

### Producers

One producer per kind:

- **`action_executed`** — after a successful tool call, from the orchestration tool-node executor (attributed to run and node, `agent_id` null) or the agent tool resolver (attributed to agent and generation, covering [conversation](./conversations.md), [session](./sessions.md), and resumed generations). The orchestration path threads no agent identity into the resolver, so a tool node never double-records.

  Recording sits **inside** the [guardrail](./guardrails.md) interceptor, after the tool returns: a call blocked, tripped, routed to approval, or whose target threw is never recorded. Not recorded: [client tools](./tools.md) (no server-side execution to attest) and the built-in knowledge-retrieval tools (a [knowledge](./knowledge.md) lookup reads, it does not act).
- **`decision_created`** — subscribes to `decisions.pending` for a decision holding an [approval](./deciders.md#approvals), filed while it waits. `ref_id` is the decision; a decision opened through the API files nothing, and `decisions.expired` is not filed.
- **`decision_answered`** — subscribes to `decisions.completed` for the same decisions; `detail.approved` is the answer.
- **`exception_created`** — subscribes to `exceptions.created` ([Exceptions](./exceptions.md#producers)).
- **`schedule_fired`** — from the trigger scheduler's due-firing sweep, `source === 'schedule'` only; a manual or webhook [trigger](./triggers.md) fire does not produce it.
- **`share_suspended`, `share_resumed`, `share_revoked`** — from the [shares](./shares.md#consumers-are-told) lifecycle, in each consumer project whose acceptance the publisher's suspend, resume, revoke or delete reached. `ref_id` is the share; `detail` carries `share_id`, `resource` and `publisher_project_id`.
- **`share_cap_exceeded`** — from the [share cap](./shares.md#cap), in the consumer project whose call through the share was refused. `ref_id` is the share; `detail` carries `share_id`, `resource`, `publisher_project_id`, `calls` and `window`.
- **`tool_resolution_failed`** — from the agent tool resolver, when a [tool](./tools.md) binding contributed no tool to the turn. `detail` carries `tool_id`, `tool_type`, `tool_name` and `reason`, and the entry's `generation_id` names the turn. The `reason` separates the cases:

  | `reason` | What happened |
  | --- | --- |
  | a transport error | The `mcp` server was unreachable, or a `{{secret:…}}`/header template would not resolve |
  | `tools/list answered <status>` | The listing was refused with a non-OK status |
  | `tools/list answered the JSON-RPC error <code>: <message>` | A 200 carrying a JSON-RPC error rather than a result |
  | ``tools/list answered 200 with no `result.tools` array`` | A 200 whose body is not a `tools/list` result |
  | `tools/list returned no tools` | A well-formed listing of an empty catalogue |
  | `every tool tools/list returned was excluded by the binding's actions/denied_actions` | The binding's allowlist/denylist left nothing |

  The last two are not transport failures, but the turn still ran without the tools the agent is configured to have, which is the outcome worth monitoring.

  The binding is dropped rather than failing the turn — one flaky server must not take an agent down — so the generation **completes, with no error and no warning of its own**, having answered with fewer tools than it was configured to have. This entry is the operator's signal, and it is the only one that carries the `reason`: the turn itself is told only that the named tools are unavailable (see [A binding that cannot be resolved](./agents.md#a-binding-that-cannot-be-resolved)), so an upstream status code never becomes text the model can repeat to an end user. naturali engine never routes or filters tools per turn, so a turn missing its tools is always this, never a decision the platform made.
- **`usage_quantity_invalid`** — from [tool metering](./usage.md#resource-prices), in the project a call is metered in, when a resource price row's `quantity` reads no finite number `>= 0`; the component is recorded with quantity `0` and no cost. `ref_id` is the tool; `detail` carries `resource`, `component` and `price_id`.

Every producer is fire-and-forget: a recording failure is logged and never disturbs the action. The [audit log](./audit-log.md#intents-and-results) differs: a request whose entry cannot be stored does nothing.

## Examples

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-activity --project-id proj_01 --kind exception_created

# Everything one generation did, warnings included
naturali-engine list-activity --project-id proj_01 --generation-id gen_01

# Follow with the returned cursor to page forward
naturali-engine list-activity --project-id proj_01 --cursor <next_cursor>
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';
const naturaliEngine = new NaturaliEngineClient({ baseUrl: 'https://api.example.com', token: 'sk_...' });

const { data, error } = await naturaliEngine.activity.listActivity({
  query: { project_id: 'proj_01', generation_id: 'gen_01' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X GET "https://api.example.com/api/v1/activity?project_id=proj_01&generation_id=gen_01" \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>
