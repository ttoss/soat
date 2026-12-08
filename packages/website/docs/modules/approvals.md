---
description: 'Human-decision approval queue with frozen evidence and server-enforced expiry in naturali engine.'
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Approvals

A queue of human decisions. When an agent proposes a risky action, the platform
files an **approval item** with the frozen proposed action, supporting evidence
and a hard expiry; a human approves, edits-then-approves, or rejects it.

## Overview

Approvals are producer-agnostic: one item model, one expiry path, one decision
output shape. Items are **created by the platform only**; there is no public
create endpoint. Producers:

- the [`approval` orchestration node](./orchestrations.md) (`origin: node`);
- **tool-call interception**: a [guardrail](./guardrails.md) on a project,
  agent, or tool gates tool calls in chat sessions, direct generations and MCP
  (`origin: tool_call`);
- **approval-gated task transitions**: a workflow transition declaring
  [`requires_approval`](./workflows.md#approval-gated-transitions)
  (`origin: task_transition`). The item carries no `proposed_action`; it gates
  the transition named by `task_transition` on `task_id`.

`origin` is for filtering only; the lifecycle never branches on it.

> See the [Permissions Reference](../permissions.md) for the IAM action strings for this module.

How authority is formed, stored and narrowed: [The Permission Model](../advanced/permission-model.md).

## Related Tutorials

- [Approval Gates - Step 7 (Approve it — the run resumes)](/docs/tutorials/approval-gate#step-7--approve-it--the-run-resumes)
- [Gate a Dangerous Tool with Guardrails - Step 9 (A class-C call parks for sign-off)](/docs/tutorials/gate-a-tool-with-guardrails#step-9--class-c-the-run-parks-for-sign-off)
- [Close the Monthly Books - Step 11 (Sign off: the human decides, the guard has the last word)](/docs/tutorials/close-the-monthly-books#step-11--sign-off-the-human-decides-the-guard-has-the-last-word) — a `requires_approval` transition item.

## Data Model

| Field                        | Type           | Description                                                                                                                                                                                                                                                                                                |
| ---------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                         | string         | Public identifier (`apr_…`)                                                                                                                                                                                                                                                                                |
| `project_id`                 | string         | ID of the owning project                                                                                                                                                                                                                                                                                   |
| `origin`                     | string         | `node` \| `tool_call` \| `task_transition` — producer origin (analytics/filtering only)                                                                                                                                                                                                                    |
| `status`                     | string         | `pending` \| `approved` \| `rejected` \| `expired`                                                                                                                                                                                                                                                         |
| `proposed_action`            | object \| null | Frozen `{ tool_id, action?, arguments }` the decision governs; `null` for `task_transition` items. `action` is present for `tool_call`-origin items (always, even for single-action tools) and omitted for `node`-origin items, whose downstream execution is wired by a separate `tool` node in the graph |
| `reasoning`                  | string \| null | The proposing agent's rationale                                                                                                                                                                                                                                                                            |
| `evidence`                   | object \| null | Structured supporting data                                                                                                                                                                                                                                                                                 |
| `predicted_impact`           | string \| null | Expected execution effect                                                                                                                                                                                                                                                                                  |
| `expires_at`                 | string         | Server-enforced hard gate; the item can never execute after this                                                                                                                                                                                                                                           |
| `dedup_key`                  | string \| null | Set on tool-call items to suppress duplicate proposals                                                                                                                                                                                                                                                     |
| `orchestration_run_id`       | string \| null | Originating orchestration run (node producer)                                                                                                                                                                                                                                                              |
| `node_id`                    | string \| null | Originating node id within the run's graph                                                                                                                                                                                                                                                                 |
| `generation_id`              | string \| null | Originating generation (tool-call producer)                                                                                                                                                                                                                                                                |
| `session_id`                 | string \| null | Session the originating generation ran in (tool-call producer)                                                                                                                                                                                                                                             |
| `agent_id`                   | string \| null | Proposing agent                                                                                                                                                                                                                                                                                            |
| `task_id`                    | string \| null | Gated task (`task_transition` producer)                                                                                                                                                                                                                                                                    |
| `task_transition`            | string \| null | Transition fired on approval (`task_transition` producer)                                                                                                                                                                                                                                                  |
| `policy_version`             | string \| null | Guardrail policy version that routed here                                                                                                                                                                                                                                                                  |
| `previous_item_id`           | string \| null | Prior item's ID when this proposal was re-filed after an earlier matching item (same `dedup_key`) was rejected                                                                                                                                                                                             |
| `resolver_kinds` | string[] \| null | Principal kinds that may resolve the item (`user`, `api_key`), frozen from its declaration when filed; `null` admits every principal holding `approvals:ResolveApproval`. See [Who may resolve](#who-may-resolve) |
| `resolved_by_principal_type` | string \| null | Who resolved the item: `user` or `api_key`; `null` while pending and on expiry                                                                                                                                                                                                                             |
| `resolved_by_principal_id`   | string \| null | Public id of that principal — the key's own `key_…` when a key resolved it                                                                                                                                                                                                                                 |
| `resolved_by_acts_for` | object \| null | `{ type, id }` that principal [acts for](./audit-log.md#acting-for-a-principal); `null` when none |
| `resolution_reason`          | string \| null | Required on rejection                                                                                                                                                                                                                                                                                      |
| `edited_arguments`           | object \| null | Set on edit-then-approve; the original stays in `proposed_action`                                                                                                                                                                                                                                          |
| `created_at`                 | string         | ISO 8601 creation timestamp                                                                                                                                                                                                                                                                                |
| `updated_at`                 | string         | ISO 8601 last-updated timestamp                                                                                                                                                                                                                                                                            |

## Key Concepts

### Snapshot at emit time

`proposed_action`, `reasoning`, `evidence` and `predicted_impact` are resolved
at emit time and **frozen** onto the item; later state changes never alter what
the approver sees.

### How producers suspend and resume

- **`approval` node: the run parks.** The node emits the item and parks the
  run as `awaiting_input`. Resolution re-enqueues the run with the
  [decision output](#decision-output) as the node result, routing
  `approved` / `rejected` / `on_expired` edges; a rejection or expiry no edge
  handles fails the run ([Approval nodes](./orchestrations.md#approval-nodes)).
- **Task transition: the gate parks.** The transition files the item and sets
  `pending_transition` on the task; no other transition may fire until it
  resolves. Approval fires the transition as the `approval` principal (guard
  re-evaluated then); rejection or expiry clears the gate and appends a note to
  the task's history. See [Workflows](./workflows.md#approval-gated-transitions).
- **Tool-call interception: return-pending.** The intercepted call files the
  item and returns
  `{ "status": "pending_approval", "approval_id": "apr_…", "expires_at": "…" }`
  as the **tool result**; the generation completes its turn. On resolution the
  platform starts a **continuation generation** (linked via
  `initiator_generation_id`) feeding the decision output back to the agent. On
  approval the frozen (or edited) arguments execute first and the tool's output
  becomes the decision's `result`; on rejection nothing executes. **Expiry ends
  the chain** unless the agent sets `on_approval_expiry: "react"`, in which case
  the continuation carries `{ "decision": "expired" }` (see
  [Agents → Approval Expiry](./agents.md#approval-expiry)); the `expired` row,
  the `approvals.expired` event and the auto-filed exception are the record.
  When the original generation ran in a session or conversation, the
  continuation's messages append there.
- **The continuation runs the agent's own config**, including
  [`tool_choice`](./agents.md#tool-choice): a forcing agent reports the
  decision by reaching its `has_tool_call`
  [stop condition](./agents.md#stop-conditions), which is why that condition is
  mandatory for it.

### Continuation identity

A continuation runs **under the authority the proposing generation stores**,
never the approver's: its starter's, narrowed by any caller who
[resumed it with tool outputs](./generations.md#acting-principal). The continuation's [`builtin` tools](./tools.md#builtin) and the
approved action execute under it. Authorization is evaluated per request
against current policies, so a chain started by a scoped API key never exceeds
that key's policies, and revoking the key stops the chain mid-flight.

The continuation stores that authority as its own, so later approvals in the
chain run under it too. A proposing generation with no stored authority leaves
the continuation none: its calls are refused with `409 WORK_AUTHORITY_MISSING`.

The proposing turn's [`tool_context`](./agents.md#tool-context) is not stored
on the item. A tool that authorizes through a context header gets its value
from the approver: `tool_context` on the approve call is forwarded on the
approved action and on every tool call of the continuation turn, exactly as on
a generation. Use it when the credential is minted at decision time, since a
per-turn token may have expired while the item waited.

The approver's `tool_context` does not reach the arguments. A
[preset](./tools.md#preset-parameters) is executed with the value the proposal
resolved and froze into `proposed_action.arguments`, over edited arguments too;
a `{{context:<key>}}` token the proposal could not resolve fails the action
with `MISSING_TOOL_CONTEXT_KEY`.

An approved `builtin` action is held to the proposing agent's
[`policy_ids`](./agents.md#execution-identity) as they stand at
decision time, against the same resource SRN and tags as the agent's own calls.
A denied action does not run; its result is the
[denial body](./iam.md#what-a-denial-looks-like), `error.code` `FORBIDDEN` and
`error.message` `Forbidden: agent <agent_id>'s policies deny <action>`. An agent that no
longer exists bounds nothing in, so its approved `builtin` actions are refused.

Two proposals name no stored tool. An approved
[`write_memory`](./memories.md#write_memory-tool) call (`tool_id`
`native:write_memory`) runs the agent's write path, held to the same
`policy_ids`; any other `native:` `tool_id` is refused with an `error` result. An approved [inline tool](./agents.md#inline-ephemeral-tool-definitions) call
(`tool_id` `inline:<name>`) has nothing to execute; its `result` is
`{ "error": "The approved action targets an inline tool and cannot be executed at resolution time." }`.

### Duplicate proposals (dedup)

Tool-call items carry a `dedup_key` derived from agent, tool, action,
resolved arguments and the identity the call runs as: the proposing
generation's actor and stored authority (its principal and acted-for
principal; see [Continuation identity](#continuation-identity)). Two end users
proposing the same call get an item each. While a matching item is
`pending`, a duplicate emit returns the existing item (its `approval_id` in the tool result). Once it
resolves, the same proposal files a fresh item; after a **rejected** one, the
fresh item's `previous_item_id` links back to it. Node-produced items are not
deduplicated; each run pauses once per `approval` node.

### Recurrence view

[`GET /api/v1/approvals/recurrences`](/docs/api/approvals/list-approval-recurrences)
is a **read-only** rollup grouping items by `dedup_key`, most-recurrent first.
Each group carries `agent_id`, `tool_id`, `count`, the ordered item `chain`
(the `previous_item_id` thread, oldest → newest), and `reasons` in order.

- `status` (default `rejected`) selects the lifecycle state grouped.
- `min_count` (default `2`) is the floor for a group to be returned.
- Grouping is **exact-key only**; no semantic clustering.

A recurring correction belongs in a [guardrail](./guardrails.md) `deny` or the
agent's `instructions`
([agent versions](./agents.md#versioning-and-staged-rollout) archive every
write), not in [memories](./memories.md#what-belongs-in-a-memory).

### Expiry is a hard gate

Expiry is enforced server-side in **both directions**:

- A background sweeper flips overdue `pending` items to `expired` and emits
  `approvals.expired`.
- The resolution path re-checks `expires_at` at decision time; an expired item
  returns `409 APPROVAL_EXPIRED` and never executes.

A decision is written only while the item is still `pending`, so of concurrent
approve or reject calls exactly one wins and resumes the producer; the others
answer `409 APPROVAL_ALREADY_RESOLVED`.

### Approve, reject, edit-then-approve

- **Approve** resolves the item and resumes its producer: an `approval` node
  routes down its `approved` edge (a downstream `tool` node acts on the
  arguments); a tool-call item has its arguments executed by the platform, the
  result flowing into the
  [continuation generation](#how-producers-suspend-and-resume).
- **Edit-then-approve** replaces the arguments via `arguments` on the approve
  call. `null` or absent approves without an edit; otherwise they must be a JSON
  object satisfying the tool's `parameters` schema,
  or a native tool's own input rules (`400 APPROVAL_INVALID_EDIT` otherwise,
  the item staying `pending`). An item with no `proposed_action`
  (`task_transition`) has nothing to edit, so `arguments` on it is
  `400 APPROVAL_INVALID_EDIT` and the item stays `pending`. The original stays in
  `proposed_action`, the edit in `edited_arguments`. Editing needs more
  authority; see [Who may resolve](#who-may-resolve).
- **`tool_context`** on the approve call is forwarded to the approved action
  and the continuation turn, never stored (see
  [Continuation identity](#continuation-identity)). The server-pinned identity
  keys (`session_id`, `actor_id`, `actor_external_id`) are dropped from it: the
  approver decides whether the action runs, not who it runs for. A key that is
  not a valid header name answers `400 INVALID_TOOL_CONTEXT_KEY` and nothing is
  resolved.
- **Reject** requires a `reason`, preserved on the item.

### Decision output

The `approval` node consumes the decision as its node result; a tool-call
continuation as the tool result. Same shape:

```json
{
  "decision": "approved",
  "approvalId": "apr_x1y2z3a4b5c6d7e8",
  "resolvedByPrincipalType": "user",
  "resolvedByPrincipalId": "user_a1b2c3d4e5f6g7h8",
  "editedArgs": { "amount": 450 },
  "reason": null,
  "result": null
}
```

- `decision` — `approved` \| `rejected` \| `expired`
- `resolvedByPrincipalType` / `resolvedByPrincipalId` — who resolved it; `null` on expiry
- `editedArgs` — `null` unless edit-then-approve
- `reason` — required (non-null) on rejection
- `result` — the executed tool output on approval for `tool_call` items;
  `null` for `node` items (execution belongs to the downstream `tool` node)

### Who may resolve

Any principal with `approvals:ResolveApproval` in the project may resolve any
of its items; there is no per-item assignment.

**`resolver_kinds` narrows the principal kinds** that may approve or reject an
item. It is declared where the approval is: beside `requires_approval` on a
[workflow transition](./workflows.md#approval-gated-transitions), beside
`expires_in` on an [orchestration `approval` node](./orchestrations.md#approval-nodes)
and on a [guardrail](./guardrails.md) for the class-C approval it files.

- `["user"]` admits only a user. `user` includes an OAuth grant acting for that
  user, so it is not proof a person was present; it does exclude an API key.
- `["api_key"]` admits only an API key; both kinds, or omitting the field, admit
  either. Omitted, the item carries `resolver_kinds: null`.
- The item freezes the kinds when it is filed; changing the declaration does
  not change items already filed.
- An approve or reject by a kind the item does not admit answers
  `403 APPROVAL_RESOLVER_NOT_ALLOWED` (`meta.approval_id`,
  `meta.resolver_kinds`) and the item stays `pending`. The check runs after
  `approvals:ResolveApproval`, so a caller without it answers `403 FORBIDDEN`.
- An empty list or an unknown kind is refused at write with `400` naming the
  path.

**Editing the arguments takes more than resolving**, since the approved action
executes under the **proposing** generation's principal. An edit additionally
requires what making the call would require:

| Proposal         | Also required to edit                                         |
| ---------------- | ------------------------------------------------------------- |
| any tool         | `tools:CallTool` on that tool                                 |
| a `builtin` tool | the proposed action's own IAM action, anywhere in the project |
| [`write_memory`](./memories.md#write_memory-tool) (`native:write_memory`) | `memories:CreateMemory` **and** `memories:UpdateMemory` on the memory collection (`…/memory_store/<memory_store_id>/memory`) of the store the agent's `write_memory_store_id` names, with the store's tags as condition inputs; anywhere in the project when it names none |

A builtin action is dispatched in-process against the proposer's credential, and a `write_memory` call writes in-process under the agent's `policy_ids`, so nothing else checks the approver. An edit failing any check answers `403 FORBIDDEN`; approving as proposed is unaffected.

## Examples

### List pending approvals

`status` repeats (values ORed); `expires_from` / `expires_to` bound `expires_at`, both inclusive.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-approvals --project-id proj_ABC --status pending
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';
const naturaliEngine = new NaturaliEngineClient({
  baseUrl: 'https://api.example.com',
  token: 'sk_...',
});

const { data, error } = await naturaliEngine.approvals.listApprovals({
  query: { project_id: 'proj_ABC', status: ['pending'] },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X GET "https://api.example.com/api/v1/approvals?project_id=proj_ABC&status=pending" \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>

### Approve (optionally with edited arguments)

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine approve-approval --approval-id apr_01 --arguments '{"amount": 450}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.approvals.approveApproval({
  path: { approval_id: 'apr_01' },
  body: { arguments: { amount: 450 } },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/approvals/apr_01/approve \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"arguments": {"amount": 450}}'
```

</TabItem>
</Tabs>

### Reject with a reason

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine reject-approval --approval-id apr_01 --reason "Exceeds monthly budget"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.approvals.rejectApproval({
  path: { approval_id: 'apr_01' },
  body: { reason: 'Exceeds monthly budget' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/approvals/apr_01/reject \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"reason": "Exceeds monthly budget"}'
```

</TabItem>
</Tabs>
