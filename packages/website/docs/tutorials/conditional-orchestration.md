---
description: "Build a branching orchestration with condition nodes and see skipped nodes recorded in the execution trace."
keywords:
  - conditional branching
  - condition nodes
  - dynamic routing
  - branching orchestration
sidebar_position: 12
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Conditional Branching in Orchestrations

A branching orchestration with [condition nodes](/docs/modules/orchestrations#node-types); unreached nodes are recorded with `status: "skipped"`. You route a `condition` node to one of two `transform` branches, run both, and list each run's node executions. No AI provider is required.

## Prerequisites

- naturali engine running locally ([Quick Start](/docs/getting-started)); [Key Concepts](/docs/getting-started/concepts); [Orchestrations module](/docs/modules/orchestrations); [Configuration](/docs/self-hosting/configuration).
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
  token: login!.token,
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

All orchestrations belong to a [project](/docs/modules/projects).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
PROJECT_ID=$(naturali-engine create-project --name "triage-demo" | jq -r '.id')
echo "Project: $PROJECT_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: project } = await adminNaturaliEngine.projects.createProject({
  body: { name: 'triage-demo' },
});
const PROJECT_ID = project!.id;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
PROJECT_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/projects" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"triage-demo"}' | jq -r '.id')
```

</TabItem>
</Tabs>

---

## Step 3 — Create the orchestration

The graph has three nodes:

| Node | Type | Purpose |
|---|---|---|
| `route` | `condition` | Evaluates `urgent` from input state and emits `"alert"` or `"queue"` |
| `send_alert` | `transform` | Runs only on the `alert` branch |
| `queue_task` | `transform` | Runs only on the `queue` branch |

Edges carry `condition: "<label>"`; a node whose only incoming edge is not traversed is recorded `skipped`. See [Orchestrations — Node Types](/docs/modules/orchestrations#node-types).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
ORCH_ID=$(naturali-engine create-orchestration \
  --project-id "$PROJECT_ID" \
  --name "content-triage" \
  --nodes '[
    {
      "id": "route",
      "type": "condition",
      "expression": {"if": [{"var": "input.urgent"}, "alert", "queue"]}
    },
    {
      "id": "send_alert",
      "type": "transform",
      "expression": {"cat": ["ALERT: ", {"var": "input.topic"}]},
      "state_mapping":{"state.result":{"var":"output.result"}}
    },
    {
      "id": "queue_task",
      "type": "transform",
      "expression": {"cat": ["QUEUED: ", {"var": "input.topic"}]},
      "state_mapping":{"state.result":{"var":"output.result"}}
    }
  ]' \
  --edges '[
    {"from": "route", "to": "send_alert", "condition": "alert"},
    {"from": "route", "to": "queue_task", "condition": "queue"}
  ]' | jq -r '.id')
echo "Orchestration: $ORCH_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: orch } = await adminNaturaliEngine.orchestrations.createOrchestration({
  body: {
    project_id: PROJECT_ID,
    name: 'content-triage',
    nodes: [
      {
        id: 'route',
        type: 'condition',
        expression: { if: [{ var: 'input.urgent' }, 'alert', 'queue'] },
      },
      {
        id: 'send_alert',
        type: 'transform',
        expression: { cat: ['ALERT: ', { var: 'input.topic' }] },
        state_mapping: { 'state.result': { var: 'output.result' } },
      },
      {
        id: 'queue_task',
        type: 'transform',
        expression: { cat: ['QUEUED: ', { var: 'input.topic' }] },
        state_mapping: { 'state.result': { var: 'output.result' } },
      },
    ],
    edges: [
      { from: 'route', to: 'send_alert', condition: 'alert' },
      { from: 'route', to: 'queue_task', condition: 'queue' },
    ],
  },
});
const ORCH_ID = orch!.id;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
ORCH_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/orchestrations" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "project_id": "'"$PROJECT_ID"'",
    "name": "content-triage",
    "nodes": [
      {"id":"route","type":"condition","expression":{"if":[{"var":"input.urgent"},"alert","queue"]}},
      {"id":"send_alert","type":"transform","expression":{"cat":["ALERT: ",{"var":"input.topic"}]},"state_mapping":{"state.result":{"var":"output.result"}}},
      {"id":"queue_task","type":"transform","expression":{"cat":["QUEUED: ",{"var":"input.topic"}]},"state_mapping":{"state.result":{"var":"output.result"}}}
    ],
    "edges": [
      {"from":"route","to":"send_alert","condition":"alert"},
      {"from":"route","to":"queue_task","condition":"queue"}
    ]
  }' | jq -r '.id')
```

</TabItem>
</Tabs>

---

## Step 4 — Run the alert branch

`urgent: true` makes `route` emit `"alert"`; `send_alert` runs and `queue_task` is `skipped`. Trace schema: [Orchestrations — Node Executions](/docs/modules/orchestrations#node-executions).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
ALERT_RUN=$(naturali-engine start-orchestration-run \
  --orchestration-id "$ORCH_ID" \
  --input '{"urgent": true, "topic": "Server is down"}' \
  --wait true)

ALERT_RUN_ID=$(echo "$ALERT_RUN" | jq -r '.id')

echo "$ALERT_RUN" | jq '{status, result: .output}'

naturali-engine list-orchestration-run-node-executions \
  --orchestration-run-id "$ALERT_RUN_ID" | jq '.data | map({node_id, status})'
```

Expected output:

```json
{
  "status": "completed",
  "result": null
}
[
  { "node_id": "route",      "status": "completed" },
  { "node_id": "send_alert", "status": "completed" },
  { "node_id": "queue_task", "status": "skipped"   }
]
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: alertRun } = await adminNaturaliEngine.orchestrations.startOrchestrationRun({
  body: {
    orchestration_id: ORCH_ID,
    input: { urgent: true, topic: 'Server is down' },
    wait: true,
  },
});

const { data: alertExecutions } =
  await adminNaturaliEngine.orchestrations.listOrchestrationRunNodeExecutions({
    path: { orchestration_run_id: alertRun!.id },
  });

// send_alert ran; queue_task was skipped
console.log(alertExecutions!.data.map(e => ({ id: e.node_id, status: e.status })));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
ALERT_RUN_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/orchestration-runs" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"orchestration_id":"'"$ORCH_ID"'","input":{"urgent":true,"topic":"Server is down"},"wait":true}' \
  | jq -r '.id')

curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/orchestration-runs/$ALERT_RUN_ID/node-executions" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  | jq '.data | map({node_id, status})'
```

</TabItem>
</Tabs>

`queue_task` shows `status: "skipped"`, `output: null`, `started_at: null`.

---

## Step 5 — Run the queue branch

`urgent: false` makes `route` emit `"queue"`; `send_alert` is skipped and `queue_task` runs ([Node Executions](/docs/modules/orchestrations#node-executions)).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
QUEUE_RUN=$(naturali-engine start-orchestration-run \
  --orchestration-id "$ORCH_ID" \
  --input '{"urgent": false, "topic": "Update documentation"}' \
  --wait true)

QUEUE_RUN_ID=$(echo "$QUEUE_RUN" | jq -r '.id')

naturali-engine list-orchestration-run-node-executions \
  --orchestration-run-id "$QUEUE_RUN_ID" | jq '.data | map({node_id, status})'
```

Expected output:

```json
[
  { "node_id": "route",      "status": "completed" },
  { "node_id": "send_alert", "status": "skipped"   },
  { "node_id": "queue_task", "status": "completed"  }
]
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: queueRun } = await adminNaturaliEngine.orchestrations.startOrchestrationRun({
  body: {
    orchestration_id: ORCH_ID,
    input: { urgent: false, topic: 'Update documentation' },
    wait: true,
  },
});

const { data: queueExecutions } =
  await adminNaturaliEngine.orchestrations.listOrchestrationRunNodeExecutions({
    path: { orchestration_run_id: queueRun!.id },
  });

console.log(queueExecutions!.data.map(e => ({ id: e.node_id, status: e.status })));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
QUEUE_RUN_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/orchestration-runs" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"orchestration_id":"'"$ORCH_ID"'","input":{"urgent":false,"topic":"Update documentation"},"wait":true}' \
  | jq -r '.id')

curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/orchestration-runs/$QUEUE_RUN_ID/node-executions" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  | jq '.data | map({node_id, status})'
```

</TabItem>
</Tabs>

---

## Next Steps

Replace the `transform` nodes with `agent` nodes per branch: [Orchestrate a Sonnet](/docs/tutorials/orchestrate-a-sonnet), [Multi-Agent Orchestration](/docs/tutorials/multi-agent-orchestration).
