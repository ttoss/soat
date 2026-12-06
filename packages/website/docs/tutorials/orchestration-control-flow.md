---
description: "Use orchestration control-flow nodes — delay, poll, loop, and condition — to pace, wait, repeat, and branch a run."
keywords:
  - control flow nodes
  - delay node
  - polling
  - loop node
  - orchestration control flow
sidebar_position: 13
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Orchestration Control Flow: Delay, Poll, Loop

The **control-flow nodes** of the [Orchestrations](/docs/modules/orchestrations) module pace, wait, repeat and branch a run without calling an LLM. You will build a sub-orchestration, a [builtin tool](/docs/modules/tools) for the `poll` node, and a main orchestration wiring `delay → poll → loop → condition → transform`, then inspect the per-node executions.

Everything is deterministic; **no AI provider is required**. For `agent` nodes see [Orchestrate a Sonnet](/docs/tutorials/orchestrate-a-sonnet); the [reference table](#every-node-type) maps every node type to where it is demonstrated.

## Prerequisites

- naturali engine running locally at `http://localhost:5047` ([Quick Start](/docs/getting-started)).
- [Key Concepts](/docs/getting-started/concepts) if new to naturali engine.
- [CLI](/docs/cli) or [SDK](/docs/sdk) set up.
- [Configuration](/docs/self-hosting/configuration) for production hardening.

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

Admin is the built-in superuser role ([Users](/docs/modules/users#examples)).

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
PROJECT_ID=$(naturali-engine create-project --name "Node Tour" | jq -r '.id')
echo "PROJECT_ID: $PROJECT_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: project } = await adminNaturaliEngine.projects.createProject({
  body: { name: 'Node Tour' },
});
const PROJECT_ID = project.id;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
PROJECT_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/projects" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Node Tour"}' | jq -r '.id')
echo "PROJECT_ID: $PROJECT_ID"
```

</TabItem>
</Tabs>

---

## Step 3 — Create the per-item sub-orchestration

The `loop` node runs a child [orchestration](/docs/modules/orchestrations#loops-collection-iteration) once per collection item, injecting each element as `item` in the sub-run's input namespace. This child echoes it through a `transform` node, reading it with `{"var": "input.item"}`.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
SUB_ORCH_ID=$(naturali-engine create-orchestration \
  --project-id "$PROJECT_ID" \
  --name "Process One Item" \
  --nodes '[{"id":"echo","type":"transform","expression":{"var":"input.item"},"state_mapping":{"state.processed":{"var":"output.result"}}}]' \
  --edges '[]' | jq -r '.id')
echo "SUB_ORCH_ID: $SUB_ORCH_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: subOrch } = await adminNaturaliEngine.orchestrations.createOrchestration({
  body: {
    project_id: PROJECT_ID,
    name: 'Process One Item',
    nodes: [
      {
        id: 'echo',
        type: 'transform',
        expression: { var: 'input.item' },
        state_mapping: { 'state.processed': { var: 'output.result' } },
      },
    ],
    edges: [],
  },
});
const SUB_ORCH_ID = subOrch.id;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
SUB_ORCH_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/orchestrations" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"Process One Item\",\"nodes\":[{\"id\":\"echo\",\"type\":\"transform\",\"expression\":{\"var\":\"input.item\"},\"state_mapping\":{\"state.processed\":{\"var\":\"output.result\"}}}],\"edges\":[]}" \
  | jq -r '.id')
echo "SUB_ORCH_ID: $SUB_ORCH_ID"
```

</TabItem>
</Tabs>

---

## Step 4 — Create the tool the poll node calls

A `poll` node calls a [Tool](/docs/modules/tools#examples) until a JSON Logic exit condition on its response holds. This [builtin tool](/docs/modules/tools) reads the project back via `get-project`; it is already readable, so the poll exits on the first attempt.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
CHECK_TOOL_ID=$(naturali-engine create-tool \
  --project-id "$PROJECT_ID" \
  --name "read-project" \
  --type "builtin" \
  --description "Read this project so the poll node can check readiness" \
  --actions '["get-project"]' \
  --preset-parameters '{"project_id": "'"$PROJECT_ID"'"}' | jq -r '.id')
echo "CHECK_TOOL_ID: $CHECK_TOOL_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: checkTool } = await adminNaturaliEngine.tools.createTool({
  body: {
    project_id: PROJECT_ID,
    name: 'read-project',
    type: 'builtin',
    description: 'Read this project so the poll node can check readiness',
    actions: ['get-project'],
    preset_parameters: { projectId: PROJECT_ID },
  },
});
const CHECK_TOOL_ID = checkTool.id;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
CHECK_TOOL_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/tools" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"read-project\",\"type\":\"builtin\",\"description\":\"Read this project so the poll node can check readiness\",\"actions\":[\"get-project\"],\"preset_parameters\":{\"projectId\":\"$PROJECT_ID\"}}" \
  | jq -r '.id')
echo "CHECK_TOOL_ID: $CHECK_TOOL_ID"
```

</TabItem>
</Tabs>

---

## Step 5 — Create the control-flow orchestration

This [orchestration](/docs/modules/orchestrations#node-types) chains the control-flow nodes:

- **`delay`** — waits `duration`: suffix form (`1s`, `5m`, `2h`) or ISO 8601 (`PT1S`).
- **`poll`** — calls the tool each attempt until `exit_condition` is truthy, bounded by `interval` + `max_iterations`; evaluated against run state plus `response` (latest tool result) and `attempt`. See [Polling](/docs/modules/orchestrations#polling).
- **`loop`** — runs `orchestration_id` (the same field `sub_orchestration` uses) once per element of `collection`, injected as `item_variable`. See [Loops](/docs/modules/orchestrations#loops-collection-iteration).
- **`condition`** — emits a label; outgoing edges select a branch with `condition: "<label>"`.
- **`transform`** — terminal node on each branch.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
ORCH_NODES='[
  {"id":"pace","type":"delay","duration":"1s"},
  {"id":"wait-ready","type":"poll","tool_id":"'"$CHECK_TOOL_ID"'","operation_id":"get-project","exit_condition":{"==":[{"var":"response.id"},"'"$PROJECT_ID"'"]},"interval":"1s","max_iterations":5,"state_mapping":{"state.project":{"var":"output.result"}}},
  {"id":"process-each","type":"loop","orchestration_id":"'"$SUB_ORCH_ID"'","collection":"state.input.items","item_variable":"item","state_mapping":{"state.results":{"var":"output.results"}}},
  {"id":"route","type":"condition","expression":{"if":[{"var":"results"},"processed","none"]}},
  {"id":"summary-processed","type":"transform","expression":"Items were processed.","state_mapping":{"state.summary":{"var":"output.result"}}},
  {"id":"summary-none","type":"transform","expression":"No items to process.","state_mapping":{"state.summary":{"var":"output.result"}}}
]'

ORCH_EDGES='[
  {"from":"pace","to":"wait-ready"},
  {"from":"wait-ready","to":"process-each"},
  {"from":"process-each","to":"route"},
  {"from":"route","to":"summary-processed","condition":"processed"},
  {"from":"route","to":"summary-none","condition":"none"}
]'

ORCHESTRATION_ID=$(naturali-engine create-orchestration \
  --project-id "$PROJECT_ID" \
  --name "Control Flow Tour" \
  --description "delay, poll, loop, condition" \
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
      name: 'Control Flow Tour',
      description: 'delay, poll, loop, condition',
      nodes: [
        { id: 'pace', type: 'delay', duration: '1s' },
        {
          id: 'wait-ready',
          type: 'poll',
          tool_id: CHECK_TOOL_ID,
          operation_id: 'get-project',
          exit_condition: { '==': [{ var: 'response.id' }, PROJECT_ID] },
          interval: '1s',
          max_iterations: 5,
          state_mapping: { 'state.project': { var: 'output.result' } },
        },
        {
          id: 'process-each',
          type: 'loop',
          orchestration_id: SUB_ORCH_ID,
          collection: 'state.input.items',
          item_variable: 'item',
          state_mapping: { 'state.results': { var: 'output.results' } },
        },
        {
          id: 'route',
          type: 'condition',
          expression: { if: [{ var: 'results' }, 'processed', 'none'] },
        },
        {
          id: 'summary-processed',
          type: 'transform',
          expression: 'Items were processed.',
          state_mapping: { 'state.summary': { var: 'output.result' } },
        },
        {
          id: 'summary-none',
          type: 'transform',
          expression: 'No items to process.',
          state_mapping: { 'state.summary': { var: 'output.result' } },
        },
      ],
      edges: [
        { from: 'pace', to: 'wait-ready' },
        { from: 'wait-ready', to: 'process-each' },
        { from: 'process-each', to: 'route' },
        { from: 'route', to: 'summary-processed', condition: 'processed' },
        { from: 'route', to: 'summary-none', condition: 'none' },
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
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"Control Flow Tour\",\"description\":\"delay, poll, loop, condition\",\"nodes\":[{\"id\":\"pace\",\"type\":\"delay\",\"duration\":\"1s\"},{\"id\":\"wait-ready\",\"type\":\"poll\",\"tool_id\":\"$CHECK_TOOL_ID\",\"operation_id\":\"get-project\",\"exit_condition\":{\"==\":[{\"var\":\"response.id\"},\"$PROJECT_ID\"]},\"interval\":\"1s\",\"max_iterations\":5,\"state_mapping\":{\"state.project\":{\"var\":\"output.result\"}}},{\"id\":\"process-each\",\"type\":\"loop\",\"orchestration_id\":\"$SUB_ORCH_ID\",\"collection\":\"state.input.items\",\"item_variable\":\"item\",\"state_mapping\":{\"state.results\":{\"var\":\"output.results\"}}},{\"id\":\"route\",\"type\":\"condition\",\"expression\":{\"if\":[{\"var\":\"results\"},\"processed\",\"none\"]}},{\"id\":\"summary-processed\",\"type\":\"transform\",\"expression\":\"Items were processed.\",\"state_mapping\":{\"state.summary\":{\"var\":\"output.result\"}}},{\"id\":\"summary-none\",\"type\":\"transform\",\"expression\":\"No items to process.\",\"state_mapping\":{\"state.summary\":{\"var\":\"output.result\"}}}],\"edges\":[{\"from\":\"pace\",\"to\":\"wait-ready\"},{\"from\":\"wait-ready\",\"to\":\"process-each\"},{\"from\":\"process-each\",\"to\":\"route\"},{\"from\":\"route\",\"to\":\"summary-processed\",\"condition\":\"processed\"},{\"from\":\"route\",\"to\":\"summary-none\",\"condition\":\"none\"}]}" \
  | jq -r '.id')
echo "ORCHESTRATION_ID: $ORCHESTRATION_ID"
```

</TabItem>
</Tabs>

---

## Step 6 — Run it

Start a [run](/docs/modules/orchestrations#examples) with a list of items; the `condition` routes to `summary-processed` because the results are non-empty.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
RUN=$(naturali-engine start-orchestration-run \
  --orchestration-id "$ORCHESTRATION_ID" \
  --input '{"items":["alpha","beta","gamma"]}')

printf '%s\n' "$RUN" | jq '{status, output}'
RUN_ID=$(printf '%s\n' "$RUN" | jq -r '.id')
echo "RUN_ID: $RUN_ID"
```

Expected output:

```json
{
  "status": "completed",
  "output": {
    "summary-processed": {
      "result": "Items were processed."
    }
  }
}
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: run } = await adminNaturaliEngine.orchestrations.startOrchestrationRun({
  body: {
    orchestration_id: ORCHESTRATION_ID,
    input: { items: ['alpha', 'beta', 'gamma'] },
  },
});

console.log('Status:', run.status);
console.log('Output:', run.output);
const RUN_ID = run.id;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
RUN=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/orchestration-runs" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"orchestration_id\":\"$ORCHESTRATION_ID\",\"input\":{\"items\":[\"alpha\",\"beta\",\"gamma\"]}}")

printf '%s\n' "$RUN" | jq '{status, output}'
RUN_ID=$(printf '%s\n' "$RUN" | jq -r '.id')
echo "RUN_ID: $RUN_ID"
```

</TabItem>
</Tabs>

---

## Step 7 — Inspect the per-node executions

`get-orchestration-run` returns the run [state](/docs/modules/orchestrations#state-and-mappings); `list-orchestration-run-node-executions` returns one [record](/docs/modules/orchestrations#node-executions) per node attempt.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine get-orchestration-run \
  --orchestration-run-id "$RUN_ID" | jq '{status, state: {results: .state.results, summary: .state.summary}}'

naturali-engine list-orchestration-run-node-executions \
  --orchestration-run-id "$RUN_ID" | jq '[.data[] | {node_id, node_type, status}]'
```

Look for:

- `state.results` — one entry per item, the sub-orchestration's output.
- `state.summary` — `"Items were processed."`, written by the selected branch.
- the node executions — `wait-ready` completed after one attempt; `summary-none` is `skipped` (the `condition` routed away from it).

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: runState } = await adminNaturaliEngine.orchestrations.getOrchestrationRun({
  path: { orchestration_run_id: RUN_ID },
});
console.log('results:', runState.state.results);
console.log('summary:', runState.state.summary);

const { data: executions } =
  await adminNaturaliEngine.orchestrations.listOrchestrationRunNodeExecutions({
    path: { orchestration_run_id: RUN_ID },
  });
console.log(
  'nodes:',
  executions.data.map((n) => ({
    node_id: n.node_id,
    node_type: n.node_type,
    status: n.status,
  }))
);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/orchestration-runs/$RUN_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  | jq '{status, results: .state.results, summary: .state.summary}'

curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/orchestration-runs/$RUN_ID/node-executions" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  | jq '[.data[] | {node_id, node_type, status}]'
```

</TabItem>
</Tabs>

---

## How It Works

Full semantics: [Orchestrations — Node Types](/docs/modules/orchestrations#node-types). `poll` exhausts `max_iterations` by completing with `condition_met: false` unless `fail_on_timeout: true`; `condition` records the unselected branch as `skipped`.

To see the `none` branch, run again with `--input '{"items":[]}'`: `loop` produces `[]`, the `condition` evaluates to `none`, and `summary-none` runs.

## Every node type

All [node types](/docs/modules/orchestrations#node-types):

| Node | Where to see it |
| --- | --- |
| `delay` | This tutorial — Step 5 |
| `poll` | This tutorial — Step 5 ([Polling](/docs/modules/orchestrations#polling)) |
| `loop` | This tutorial — Step 5 ([Loops](/docs/modules/orchestrations#loops-collection-iteration)) |
| `condition` | This tutorial; [Conditional Branching](/docs/tutorials/conditional-orchestration) |
| `transform` | This tutorial; [Orchestrate a Sonnet](/docs/tutorials/orchestrate-a-sonnet) |
| `tool` | This tutorial (the poll's builtin tool); [Orchestrate a Sonnet](/docs/tutorials/orchestrate-a-sonnet) |
| `sub_orchestration` | Same `orchestration_id` field the `loop` uses here — runs a child orchestration as a single step |
| `agent` | [Orchestrate a Sonnet](/docs/tutorials/orchestrate-a-sonnet), [Multi-Agent Orchestration](/docs/tutorials/multi-agent-orchestration) |
| `knowledge` | [Knowledge](/docs/modules/knowledge) — searches a knowledge source into state |
| `human` | [Orchestrations — Node Types](/docs/modules/orchestrations#node-types) — pauses the run for external input |
| `webhook` | [Orchestrations — Node Types](/docs/modules/orchestrations#node-types) — emits or awaits an HTTP callback |
