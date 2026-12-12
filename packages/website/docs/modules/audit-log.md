---
description: "Append-only record of who did what to the naturali engine platform — an intent before every mutating administrative or resource action and its result after."
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Audit Log

Append-only record of who did what to the platform: an intent before every mutating administrative or resource action and its result after.

## Overview

Every authenticated mutating (`POST`/`PUT`/`PATCH`/`DELETE`) request under `/api/v1` is recorded twice, attributed to the principal (a [user](./users.md) or [API key](./api-keys.md)): an intent stored before the request acts, and a result after it. Denied attempts (`403`) are logged too. See [Intents and results](#intents-and-results).

The recorded `action` **is** the permission-action string that authorized the request (e.g. `secrets:DeleteSecret`); `resource_srn` is the identity SRN of the resource it was authorized against. [Traces](./traces.md) record what an agent did *inside a run*; the [Activity](./activity.md) feed records what agents did autonomously with no principal; the audit log records what a principal did *to the platform*. Comparison: [Activity vs. the audit log vs. traces](./activity.md#activity-vs-the-audit-log-vs-traces).

The API is read-only. No entry is dropped: a request whose intent cannot be stored answers `503 AUDIT_UNAVAILABLE` and does nothing. Reads are recorded only when the project opts in; see [Read auditing](#read-auditing).

> See the [Permissions Reference](../permissions.md) for the IAM action strings for this module.

## Related Tutorials

- [Gate a Dangerous Tool with Guardrails - Step 11 (Read the governance trail)](/docs/tutorials/gate-a-tool-with-guardrails#step-11--read-the-governance-trail)
- [Cap Spend Per End User - Step 11 (Observe before you enforce)](/docs/tutorials/cap-spend-per-end-user#step-11--observe-before-you-enforce)

## Data Model

| Field                | Type    | Description                                                                                       |
| -------------------- | ------- | ------------------------------------------------------------------------------------------------- |
| `id`                 | string  | Public identifier (e.g. `audit_…`)                                                                |
| `project_id`         | string  | Owning project; `null` for global actions (e.g. `users:CreateUser`)                               |
| `principal_type`     | string  | `user` or `api_key`; `null` for platform-originated entries (see [System-originated entries](#system-originated-entries)) |
| `principal_id`       | string  | Public id of the principal (`user_…` or `key_…`); `null` for platform-originated entries |
| `acts_for` | object \| null | `{ type, id }` the principal [acts for](./audit-log.md#acting-for-a-principal); `null` when none |
| `on_behalf_of`       | object  | The tool call the request was made for; `null` for most ([On-behalf-of](./tools.md#writing-on-behalf-of-a-tool-call)) |
| `action`             | string  | The permission-action string that authorized the request; on an intent, the request's method and path (`"POST /api/v1/secrets"` for a [secret create](/docs/api/secrets/create-secret)) |
| `resource_srn`       | string  | Identity SRN of the resource the action targeted; `null` when it names none (see [Resource SRN precision](#resource-srn-precision)) |
| `resource_path_srn`  | string  | Path SRN a file or document was checked on, as it stood then; `null` otherwise |
| `resource_public_id` | string  | Target resource id — from the SRN, or the response body `id` on creates                           |
| `status`             | integer | HTTP status of the response; `null` on an intent                                                  |
| `outcome`            | string  | `pending` on an intent; `success`, `failure` or `denied` (`401`/`403`) on a result                |
| `intent_id`          | string  | On a result, the `id` of the intent it completes; `null` otherwise                                |
| `request_id`         | string  | Per-request correlation id (also returned in the `X-Request-Id` response header)                  |
| `ip`                 | string  | Client IP                                                                                         |
| `user_agent`         | string  | Request `User-Agent`                                                                              |
| `detail`             | object  | Kind-specific payload; see [Multiple checks per request](#multiple-checks-per-request)            |
| `created_at`         | string  | ISO 8601 creation timestamp (rows are immutable — there is no `updated_at`)                        |

## Key Concepts

### Intents and results

An action with an effect is recorded before and after it:

1. **Intent**, before the handler runs: `outcome: pending`, `status: null`, `action` the request's method and path. Its `project_id` is set when the request names `project_id`; otherwise the intent is global until its result names the project.
2. **Result**, after the handler: `outcome` from the status, `intent_id` naming the intent, and the authorizing `action`, resource and `status`, as [Multiple checks per request](#multiple-checks-per-request) describes. A mutation that made no authorization check keeps the intent's `action`.

Durability follows from the order:

| When the store fails | What the caller sees | What the log holds |
| --- | --- | --- |
| Before the intent is stored | `503 AUDIT_UNAVAILABLE`, `Retry-After: 1`; nothing was applied, so a retry is safe | Nothing |
| After the effect | The action's own response, unchanged | The intent; storing the result is retried for a few seconds |
| The process stops mid-request | No response | The intent alone |

An intent with no result is an action whose outcome the log cannot tell: check the resource it names. List intents with `outcome=pending`; list one entry per completed action with `outcome=success&outcome=failure&outcome=denied`.

`outcome` filters [`GET /api/v1/audit-log`](/docs/api/audit-log/list-audit-entries) and the [export](#ndjson-export); repeat it to OR values. A value outside the four is `400 VALIDATION_FAILED`.

### Request correlation (`X-Request-Id`)

Every response carries `X-Request-Id`, stored as `request_id` and named in the server's error log. A caller-supplied value is honored when it is 1–128 characters of `A-Z a-z 0-9 . _ : -`; otherwise one is generated. Every request an [`http` or `mcp` tool](./tools.md#request-correlation-x-request-id) sends for it carries the same id.

### Resource SRN precision

`resource_srn` is the resource's identity SRN (`srn:project/{project}/secret/sec_…`), never its path, and `resource_public_id` its last id. A create authorizes on the collection (`srn:project/{project}/secret`) before the resource exists; a successful one records the resource it made, its id taken from the response body. An admin action records its top-level name (`srn:user/user_…`, `srn:organization/org_…`, `srn:price_book/default`). An entry whose resource type is unknown has a `null` `resource_srn` and keeps `resource_public_id`.

A file or document checked by path also records that path's SRN in `resource_path_srn` (`srn:project/{project}/path/docs/guide.md`), as it stood when the action ran, so the entry stays findable by path after the resource is moved or deleted.

### Filtering by resource

`resource_srn` filters by a resource pattern, read as a policy statement's `resource` reads it: it matches every entry whose `resource_srn` it names or sits under, segment by segment. `*` and `?` stay within one segment, `**` spans segments.

| Pattern | Matches |
| --- | --- |
| `srn:project/{project}/secret/*` | every entry of that project's secrets, creates included |
| `srn:project/{project}/memory_store/mstore_a` | that memory store and what sits under it, never `mstore_ab` |
| `srn:project/{project}/path/docs/*` | entries checked on a path under `/docs`, matched on `resource_path_srn` |

A malformed pattern is `400 VALIDATION_FAILED`.

### Multiple checks per request

A route making several checks (e.g. binding a trigger checks `triggers:CreateTrigger` and the target's start permission) produces exactly **one** result:

- On success, the primary `action` is the first (route-level) check.
- On a `403`, the primary is the denied check.

Remaining checks are recorded under `detail.additional_checks` (`{ action, resource, allowed }` each). A request on an [IAM token](./iam.md#iam-tokens) records `detail.iam_token`.

### Principals

Every record that names who acted uses one shape: a `<verb>_by_principal_type` / `<verb>_by_principal_id` pair (`created_by_…` on config versions, `resolved_by_…` on [exceptions](./exceptions.md), `started_by_…` on [generations](./generations.md)), or a bare `principal_type` / `principal_id` on a record about the principal itself — an audit entry, a [memory assertion](./memories.md), a [task transition](./workflows.md). The type is one vocabulary everywhere:

| `principal_type` | `principal_id` |
| --- | --- |
| `user` | The user's `user_…` |
| `api_key` | The key's own `key_…`, never its owner, so a record names which key acted |
| `agent` | The agent's `agent_…`, writing under its own identity |
| `automation` | `null` — the task engine acting on a dispatch outcome |
| `approval` | The resolver's id — an approval resolution moving a task |

### Acting for a principal

Beside every principal it names, a record serves whom that principal acted for: `<verb>_by_acts_for` beside a `<verb>_by_principal_*` pair, a bare `acts_for` beside a bare one (inside `acted_as` too). It is the opaque `{ type, id }` `principal` of the [IAM token](./iam.md#iam-tokens) that made the request (with or without a bound: a token minted with a `principal` and no bound names its caller with the key's full authority), or the one an [`On-Behalf-Of`](./tools.md#writing-on-behalf-of-a-tool-call) assertion carried, while the principal pair names the key that minted the token. It is `null` when the request named none, and on work no request started. A [generation](./generations.md#starting-principal) serves its starter's as `acts_for`.
| `system` | The mechanism: `retention_sweep`, `zero_retention` |

### System-originated entries

Events no principal authorized leave `principal_type` and `principal_id` **null** and are identified by `action`. There is no null-principal filter; filter by `action` (`quotas:MonitorBreach`, `guardrails:Evaluate`). Producers:

- **Quota monitoring** — a [monitor-mode quota](./quotas.md#monitor-mode) breach writes `action: quotas:MonitorBreach`, the quota as resource, `detail.kind: quota_monitor_breach` (metric, window, limit, observed value); once per window, mirroring the `quotas.exceeded` webhook. Its intent is stored before the window is marked fired; when it cannot be, the breach fires again on the next breaching request.
- **Guardrail evaluations** — an [evaluation](./guardrails.md#evaluation-audit-record) that **changed the outcome** (`route_to_approval`, `blocked`, `tripwire`) writes `action: guardrails:Evaluate`, the guardrail as resource, `detail.kind: guardrail_evaluation` with the full record (governing version, resolved class, decision, guard outcome, context snapshot, provenance). Plain `execute` evaluations are not audited; they stay in the guardrails' own evaluation records. A `route_to_approval` result also carries `decision_id` in `detail`. The intent is stored before the decision takes effect (the approval decision opened, the call refused); when it cannot be, the tool call fails with `AUDIT_UNAVAILABLE` and the decision is not enacted.

### Read auditing

By default only mutations are recorded. A project opts into read auditing with `audit_reads_enabled` on the [project](./projects.md):

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine update-project --project-id proj_ABC --audit-reads-enabled true
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.projects.updateProject({
  path: { project_id: 'proj_ABC' },
  body: { audit_reads_enabled: true },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X PATCH https://api.example.com/api/v1/projects/proj_ABC \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{ "audit_reads_enabled": true }'
```

</TabItem>
</Tabs>

A `GET` then produces the same entry shape: the authorizing action (`secrets:GetSecret`, `secrets:ListSecrets`), its SRN, and the status. The flag is per-project:

- **A read naming no project is never recorded.** Unscoped enumeration ([`GET /api/v1/secrets`](/docs/api/secrets/list-secrets) without `project_id`) is not attributable to a project; pass `project_id` to have list reads audited.
- Turning it on for one project leaves other projects' reads unrecorded.

A read is recorded as one entry, no intent, since it has no effect. When that entry cannot be stored the read answers `503 AUDIT_UNAVAILABLE` rather than being served unrecorded.

The flag is cached in-process: a change applies immediately on the serving instance and within 30 seconds elsewhere.

### Append-only & retention

Entries are never updated or deleted through the API; the model layer rejects updates and single-row deletes. A daily sweep (also run at startup) prunes rows older than the retention window (see [Configuration](#configuration)). Archive before expiry with the [NDJSON export](#ndjson-export).

### NDJSON export

[`GET /api/v1/audit-log/export`](/docs/api/audit-log/export-audit-entries) streams a project's entries as newline-delimited JSON, oldest first, same fields as the read API, for archival and shipping to a SIEM, data lake, or an LGPD/GDPR subject-access request.

- `project_id` names the project, or a [project-bound credential](./projects.md#project-selection) implies its own.
- Every list filter (`action`, `outcome`, `principal_id`, `resource_public_id`, `resource_srn`, `from`, `to`) applies identically.
- The response streams and pages internally.
- Authorized by `audit:ExportAuditEntries`, separate from `audit:ListAuditEntries`.

The export is not an MCP or `builtin` tool action (unbounded stream); tools use the paged `list-audit-entries` with the same filters.

### `audit_entries.created` webhook

Every stored **project-scoped** entry, intents and results alike, emits an `audit_entries.created` [webhook](./webhooks.md) event once it is stored, with the full entry as `data`, in the read API's snake_case shape. Subscribe with `audit_entries.*` or the exact name, under `policy_ids` that allow `audit:GetAuditEntry`:

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-webhook --project-id proj_ABC --name siem \
  --url https://siem.example.com/naturali-engine --events '["audit_entries.created"]' \
  --policy-ids '["pol_ABC"]'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.webhooks.createWebhook({
  body: {
    project_id: 'proj_ABC',
    name: 'siem',
    url: 'https://siem.example.com/naturali-engine',
    events: ['audit_entries.created'],
    policy_ids: ['pol_ABC'],
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/webhooks \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "project_id": "proj_ABC",
    "name": "siem",
    "url": "https://siem.example.com/naturali-engine",
    "events": ["audit_entries.created"],
    "policy_ids": ["pol_ABC"]
  }'
```

</TabItem>
</Tabs>

Global entries (`project_id` null, e.g. `users:CreateUser`) emit nothing; platform-originated entries do, with null principal fields.

### Who may act on an audit entry

Every route that acts on one audit entry is authorized against **that audit entry's** SRN,
`srn:project/<project_id>/audit/<entry_id>`, not against the project. A policy may therefore name the audit entries it
covers:

```json
{
  "statement": [
    {
      "effect": "Allow",
      "action": ["audit:GetAuditEntry"],
      "resource": ["srn:project/proj_V1StGXR8Z5jdHi6B/audit/audit_V1StGXR8Z5jdHi6B"]
    }
  ]
}
```

Refusals keep the shapes [IAM](./iam.md#what-a-denial-looks-like) defines: a read the caller may not perform, and sees through no other read it holds, is `404` (an audit entry it may not see does not announce itself), a write is `403`. A resource outside a scoped credential's project is `404` to it on every route, and `403 API_KEY_PROJECT_SCOPE` only answers a request that names another project. A write on a resource in a project none of the caller's policies name is `404` too — the same answer their read would get, so a refusal never confirms existence across a tenant boundary.

Listing audit entries stays project-scoped: [`GET /api/v1/audit-log`](/docs/api/audit-log/list-audit-entries) asks whether the caller may list audit entries in a project at all, so a policy that names individual audit entries grants no listing.

## Configuration

| Environment Variable            | Required | Description                                                                 |
| ------------------------------- | -------- | --------------------------------------------------------------------------- |
| `AUDIT_RETENTION_DAYS`          | No       | Retention window in days (default `365`). Rows older than this are pruned.  |
| `AUDIT_RETENTION_SWEEP_DISABLED`| No       | Set to `true` to disable the daily retention sweep.                         |

## Examples

### List audit entries

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-audit-entries --project-id proj_ABC --action secrets:DeleteSecret
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';
const naturaliEngine = new NaturaliEngineClient({ baseUrl: 'https://api.example.com', token: 'sk_...' });

const { data, error } = await naturaliEngine.audit.listAuditEntries({
  query: { project_id: 'proj_ABC', action: 'secrets:DeleteSecret' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X GET "https://api.example.com/api/v1/audit-log?project_id=proj_ABC&action=secrets:DeleteSecret" \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>

### Export a project's entries as NDJSON

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine export-audit-entries --project-id proj_ABC --from 2026-01-01T00:00:00Z
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.audit.exportAuditEntries({
  query: { project_id: 'proj_ABC', from: '2026-01-01T00:00:00Z' },
});
if (error) throw new Error(JSON.stringify(error));
// `data` is the raw NDJSON body — one JSON object per line.
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X GET "https://api.example.com/api/v1/audit-log/export?project_id=proj_ABC" \
  -H "Authorization: Bearer <token>" > audit-log.ndjson
```

</TabItem>
</Tabs>

