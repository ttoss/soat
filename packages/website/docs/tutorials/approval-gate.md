---
description: "Pause an orchestration for a human decision with an approval node, then approve or reject it from the approvals queue."
keywords:
  - human in the loop
  - approval workflow
  - human approval gate
  - HITL
  - approvals queue
sidebar_position: 18
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Approval Gates with the `approval` Node

An [`approval` node](/docs/modules/orchestrations#approval-nodes) pauses a run and files an item in the [Approvals](/docs/modules/approvals) queue; a person approves, rejects, or lets it expire, and the run resumes down the matching edge.

You define an [orchestration](/docs/modules/orchestrations) with `approved` / `rejected` / `expired` edges, start runs that pause, then approve one and reject another. No AI provider is required.

## Prerequisites

- naturali engine running locally ([Quick Start](/docs/getting-started)); [Key Concepts](/docs/getting-started/concepts); [Configuration](/docs/self-hosting/configuration).
- [CLI](/docs/cli) or [SDK](/docs/sdk); server at `http://localhost:5047`.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
export NATURALI_ENGINE_BASE_URL=http://localhost:5047
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
export NATURALI_ENGINE_BASE_URL=http://localhost:5047
```

</TabItem>
</Tabs>

---

## Step 1 — Log in as admin

See [Users](/docs/modules/users#examples) for authentication.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
ADMIN_TOKEN=$(naturali-engine login-user --username admin --password Admin1234! | jq -r '.token')
export NATURALI_ENGINE_TOKEN=$ADMIN_TOKEN
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const naturaliEngine = new NaturaliEngineClient({ baseUrl: 'http://localhost:5047' });

const { data: login } = await naturaliEngine.users.loginUser({
  body: { username: 'admin', password: 'Admin1234!' },
});

const adminNaturaliEngine = new NaturaliEngineClient({
  baseUrl: 'http://localhost:5047',
  token: login.token,
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
ADMIN_TOKEN=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/users/login" \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"Admin1234!"}' | jq -r '.token')
```

</TabItem>
</Tabs>

---

## Step 2 — Create a project

Every resource lives inside a [project](/docs/modules/projects#examples).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
PROJECT_ID=$(naturali-engine create-project --name "Approvals Demo" | jq -r '.id')
echo "PROJECT_ID: $PROJECT_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: project } = await adminNaturaliEngine.projects.createProject({
  body: { name: 'Approvals Demo' },
});
const PROJECT_ID = project.id;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
PROJECT_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/projects" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Approvals Demo"}' | jq -r '.id')
echo "PROJECT_ID: $PROJECT_ID"
```

</TabItem>
</Tabs>

---

## Step 3 — Create the tool the approval gates

The `approval` node names the [Tool](/docs/modules/tools#examples) under review and freezes the proposed arguments onto the item; it does not run the tool (a downstream node does, once approved). A read-only [builtin tool](/docs/modules/tools) stands in for a refund, payment or deployment tool.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
REFUND_TOOL_ID=$(naturali-engine create-tool \
  --project-id "$PROJECT_ID" \
  --name "issue-refund" \
  --type "builtin" \
  --description "Stand-in for the sensitive action the approval gates" \
  --actions '["get-project"]' \
  --preset-parameters '{"project_id": "'"$PROJECT_ID"'"}' | jq -r '.id')
echo "REFUND_TOOL_ID: $REFUND_TOOL_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: refundTool } = await adminNaturaliEngine.tools.createTool({
  body: {
    project_id: PROJECT_ID,
    name: 'issue-refund',
    type: 'builtin',
    description: 'Stand-in for the sensitive action the approval gates',
    actions: ['get-project'],
    preset_parameters: { projectId: PROJECT_ID },
  },
});
const REFUND_TOOL_ID = refundTool.id;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
REFUND_TOOL_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/tools" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"issue-refund\",\"type\":\"builtin\",\"description\":\"Stand-in for the sensitive action the approval gates\",\"actions\":[\"get-project\"],\"preset_parameters\":{\"projectId\":\"$PROJECT_ID\"}}" \
  | jq -r '.id')
echo "REFUND_TOOL_ID: $REFUND_TOOL_ID"
```

</TabItem>
</Tabs>

---

## Step 4 — Create the orchestration with an approval gate

The [`approval` node](/docs/modules/orchestrations#approval-nodes) resolves `arguments` against run state, freezes them onto the item, and pauses. The decision becomes the branch label: edges with `condition: "approved"` / `"rejected"` / `"expired"` route accordingly; an unlabeled edge follows only on approval. Each branch ends in a `transform` recording the outcome.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
ORCH_NODES='[
  {"id":"gate","type":"approval","tool_id":"'"$REFUND_TOOL_ID"'","arguments":{"amount":{"var":"input.amount"}},"reasoning":"Refund exceeds the auto-approve threshold.","expires_in":3600,"instructions":"Approve or reject this refund."},
  {"id":"issue","type":"transform","expression":"Refund issued.","state_mapping":{"state.outcome":{"var":"output.result"}}},
  {"id":"declined","type":"transform","expression":"Refund declined.","state_mapping":{"state.outcome":{"var":"output.result"}}},
  {"id":"stale","type":"transform","expression":"Approval expired.","state_mapping":{"state.outcome":{"var":"output.result"}}}
]'

ORCH_EDGES='[
  {"from":"gate","to":"issue","condition":"approved"},
  {"from":"gate","to":"declined","condition":"rejected"},
  {"from":"gate","to":"stale","condition":"expired"}
]'

ORCHESTRATION_ID=$(naturali-engine create-orchestration \
  --project-id "$PROJECT_ID" \
  --name "Refund Approval Gate" \
  --description "Human approves or rejects a refund" \
  --nodes "$ORCH_NODES" \
  --edges "$ORCH_EDGES" | jq -r '.id')
echo "ORCHESTRATION_ID: $ORCHESTRATION_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: orchestration } =
  await adminNaturaliEngine.orchestrations.createOrchestration({
    body: {
      project_id: PROJECT_ID,
      name: 'Refund Approval Gate',
      description: 'Human approves or rejects a refund',
      nodes: [
        {
          id: 'gate',
          type: 'approval',
          tool_id: REFUND_TOOL_ID,
          arguments: { amount: { var: 'input.amount' } },
          reasoning: 'Refund exceeds the auto-approve threshold.',
          expires_in: 3600,
          instructions: 'Approve or reject this refund.',
        },
        {
          id: 'issue',
          type: 'transform',
          expression: 'Refund issued.',
          state_mapping: { 'state.outcome': { var: 'output.result' } },
        },
        {
          id: 'declined',
          type: 'transform',
          expression: 'Refund declined.',
          state_mapping: { 'state.outcome': { var: 'output.result' } },
        },
        {
          id: 'stale',
          type: 'transform',
          expression: 'Approval expired.',
          state_mapping: { 'state.outcome': { var: 'output.result' } },
        },
      ],
      edges: [
        { from: 'gate', to: 'issue', condition: 'approved' },
        { from: 'gate', to: 'declined', condition: 'rejected' },
        { from: 'gate', to: 'stale', condition: 'expired' },
      ],
    },
  });
const ORCHESTRATION_ID = orchestration.id;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
ORCHESTRATION_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/orchestrations" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"Refund Approval Gate\",\"description\":\"Human approves or rejects a refund\",\"nodes\":[{\"id\":\"gate\",\"type\":\"approval\",\"tool_id\":\"$REFUND_TOOL_ID\",\"arguments\":{\"amount\":{\"var\":\"input.amount\"}},\"reasoning\":\"Refund exceeds the auto-approve threshold.\",\"expires_in\":3600,\"instructions\":\"Approve or reject this refund.\"},{\"id\":\"issue\",\"type\":\"transform\",\"expression\":\"Refund issued.\",\"state_mapping\":{\"state.outcome\":{\"var\":\"output.result\"}}},{\"id\":\"declined\",\"type\":\"transform\",\"expression\":\"Refund declined.\",\"state_mapping\":{\"state.outcome\":{\"var\":\"output.result\"}}},{\"id\":\"stale\",\"type\":\"transform\",\"expression\":\"Approval expired.\",\"state_mapping\":{\"state.outcome\":{\"var\":\"output.result\"}}}],\"edges\":[{\"from\":\"gate\",\"to\":\"issue\",\"condition\":\"approved\"},{\"from\":\"gate\",\"to\":\"declined\",\"condition\":\"rejected\"},{\"from\":\"gate\",\"to\":\"stale\",\"condition\":\"expired\"}]}" \
  | jq -r '.id')
echo "ORCHESTRATION_ID: $ORCHESTRATION_ID"
```

</TabItem>
</Tabs>

---

## Step 5 — Start a run — it pauses for approval

The [run](/docs/modules/orchestrations#examples) pauses as `awaiting_input`; `required_action` carries the item's `approval_id` and `expires_at`.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
RUN=$(naturali-engine start-orchestration-run \
  --orchestration-id "$ORCHESTRATION_ID" \
  --input '{"amount":500}')

printf '%s\n' "$RUN" | jq '{status, required_action}'
RUN_ID=$(printf '%s\n' "$RUN" | jq -r '.id')
APPROVAL_ID=$(printf '%s\n' "$RUN" | jq -r '.required_action.approval_id')
echo "RUN_ID: $RUN_ID"
echo "APPROVAL_ID: $APPROVAL_ID"
```

Expected output:

```json
{
  "status": "awaiting_input",
  "required_action": {
    "type": "approval",
    "node_id": "gate",
    "approval_id": "apr_...",
    "expires_at": "..."
  }
}
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: run } = await adminNaturaliEngine.orchestrations.startOrchestrationRun({
  body: { orchestration_id: ORCHESTRATION_ID, input: { amount: 500 } },
});

console.log('Status:', run.status);
console.log('Required action:', run.required_action);
const RUN_ID = run.id;
const APPROVAL_ID = run.required_action.approval_id;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
RUN=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/orchestration-runs" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"orchestration_id\":\"$ORCHESTRATION_ID\",\"input\":{\"amount\":500}}")

printf '%s\n' "$RUN" | jq '{status, required_action}'
RUN_ID=$(printf '%s\n' "$RUN" | jq -r '.id')
APPROVAL_ID=$(printf '%s\n' "$RUN" | jq -r '.required_action.approval_id')
echo "RUN_ID: $RUN_ID"
echo "APPROVAL_ID: $APPROVAL_ID"
```

</TabItem>
</Tabs>

---

## Step 6 — See the pending item in the queue

The [Approvals](/docs/modules/approvals#data-model) queue holds the frozen proposed action and its provenance (run and node). Anyone with `approvals:ResolveApproval` on the project can act.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-approvals --project-id "$PROJECT_ID" --status pending \
  | jq '.data[] | {id, status, origin, orchestration_run_id, node_id, proposed_action}'
```

Expect `origin: "node"`, `orchestration_run_id` = your run, `proposed_action.arguments` = `{ "amount": 500 }`.

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: pending } = await adminNaturaliEngine.approvals.listApprovals({
  query: { project_id: PROJECT_ID, status: ['pending'] },
});
console.log(pending);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/approvals?project_id=$PROJECT_ID&status=pending" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  | jq '.data[] | {id, status, origin, orchestration_run_id, node_id, proposed_action}'
```

</TabItem>
</Tabs>

---

## Step 7 — Approve it — the run resumes

Approving resolves the [item](/docs/modules/approvals#approve-reject-edit-then-approve) and resumes the run down the `approved` edge to `issue`. Edit-then-approve: pass `--arguments '{"amount": 450}'`.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine approve-approval --approval-id "$APPROVAL_ID" | jq '{status, resolved_by_principal_type, resolved_by_principal_id}'

naturali-engine get-orchestration-run \
  --orchestration-run-id "$RUN_ID" | jq '{status, outcome: .state.outcome}'
```

Expected output:

```json
{
  "status": "completed",
  "outcome": "Refund issued."
}
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
await adminNaturaliEngine.approvals.approveApproval({
  path: { approval_id: APPROVAL_ID },
  body: {},
});

const { data: resumed } = await adminNaturaliEngine.orchestrations.getOrchestrationRun({
  path: { orchestration_run_id: RUN_ID },
});
console.log('Status:', resumed.status);
console.log('Outcome:', resumed.state.outcome);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/approvals/$APPROVAL_ID/approve" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{}' | jq '{status, resolved_by_principal_type, resolved_by_principal_id}'

curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/orchestration-runs/$RUN_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  | jq '{status, outcome: .state.outcome}'
```

</TabItem>
</Tabs>

---

## Step 8 — Reject a second run

A reason is required; the run resumes down the `rejected` edge to `declined`. Reasons and edit diffs feed the loop described in [Approvals](/docs/modules/approvals#approve-reject-edit-then-approve).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
RUN2=$(naturali-engine start-orchestration-run \
  --orchestration-id "$ORCHESTRATION_ID" \
  --input '{"amount":999}')
RUN2_ID=$(printf '%s\n' "$RUN2" | jq -r '.id')
APPROVAL2_ID=$(printf '%s\n' "$RUN2" | jq -r '.required_action.approval_id')

naturali-engine reject-approval --approval-id "$APPROVAL2_ID" --reason "Exceeds monthly budget." \
  | jq '{status, resolution_reason}'

naturali-engine get-orchestration-run \
  --orchestration-run-id "$RUN2_ID" | jq '{status, outcome: .state.outcome}'
```

Expected output:

```json
{
  "status": "completed",
  "outcome": "Refund declined."
}
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: run2 } = await adminNaturaliEngine.orchestrations.startOrchestrationRun({
  body: { orchestration_id: ORCHESTRATION_ID, input: { amount: 999 } },
});

await adminNaturaliEngine.approvals.rejectApproval({
  path: { approval_id: run2.required_action.approval_id },
  body: { reason: 'Exceeds monthly budget.' },
});

const { data: rejected } = await adminNaturaliEngine.orchestrations.getOrchestrationRun({
  path: { orchestration_run_id: run2.id },
});
console.log('Status:', rejected.status);
console.log('Outcome:', rejected.state.outcome);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
RUN2=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/orchestration-runs" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"orchestration_id\":\"$ORCHESTRATION_ID\",\"input\":{\"amount\":999}}")
RUN2_ID=$(printf '%s\n' "$RUN2" | jq -r '.id')
APPROVAL2_ID=$(printf '%s\n' "$RUN2" | jq -r '.required_action.approval_id')

curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/approvals/$APPROVAL2_ID/reject" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"reason":"Exceeds monthly budget."}' | jq '{status, resolution_reason}'

curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/orchestration-runs/$RUN2_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  | jq '{status, outcome: .state.outcome}'
```

</TabItem>
</Tabs>

---

## How It Works

Items are [snapshotted at emit time](/docs/modules/approvals#snapshot-at-emit-time); [expiry is a hard gate](/docs/modules/approvals#expiry-is-a-hard-gate) enforced by a sweeper; every item carries an `origin`. An unlabeled edge from an approval node follows only on approval, so model rejection and expiry with labeled edges.

## Next Steps

- [Approvals](/docs/modules/approvals#examples) — filter the queue by status or origin.
- [Orchestration Control Flow](/docs/tutorials/orchestration-control-flow).
- [Conditional Branching](/docs/tutorials/conditional-orchestration).
