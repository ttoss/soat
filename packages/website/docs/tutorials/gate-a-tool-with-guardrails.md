---
description: 'Classify a dangerous tool call with a guardrail — execute below a threshold, require human sign-off above it, and hard-stop on a failing guard.'
keywords:
  - AI guardrails
  - tool call gating
  - AI safety
  - human sign-off
  - guardrail classification
sidebar_position: 20
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Gate a Dangerous Tool with Guardrails

A [guardrail](/docs/modules/guardrails) classifies every gated tool call into an action class with deterministic JSON Logic: **A** (always execute), **B** (execute if a guard passes), **C** (human sign-off), **D** (forbidden).

Build one guardrail over a budget-update tool, dry-run it, drive it from an [orchestration](/docs/modules/orchestrations) tool node through all three outcomes (execute, park for sign-off, tripwire), read the governance trail ([approvals](/docs/modules/deciders#approvals), [exceptions](/docs/modules/exceptions), [audit log](/docs/modules/audit-log)), then tighten the whole project with a second guardrail. No AI provider is required.

## Prerequisites

- naturali engine running locally at `http://localhost:5047` ([Quick Start](/docs/getting-started)); [Key Concepts](/docs/getting-started/concepts); [Configuration](/docs/self-hosting/configuration).
- [CLI](/docs/cli) or [SDK](/docs/sdk).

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

See [Users](/docs/modules/users#examples).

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

The [project](/docs/modules/projects#examples) is also the broadest guardrail attach scope (Step 12).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
PROJECT_ID=$(naturali-engine create-project --name "Guardrails Demo" | jq -r '.id')
echo "PROJECT_ID: $PROJECT_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: project } = await adminNaturaliEngine.projects.createProject({
  body: { name: 'Guardrails Demo' },
});
const PROJECT_ID = project.id;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
PROJECT_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/projects" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Guardrails Demo"}' | jq -r '.id')
echo "PROJECT_ID: $PROJECT_ID"
```

</TabItem>
</Tabs>

---

## Step 3 — Create the tool the guardrail gates

The gate sits at the tool-execution boundary, so the guardrail needs a [Tool](/docs/modules/tools#examples). A read-only [builtin tool](/docs/modules/tools) named `update-budget` stands in for the tool that would move money.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
BUDGET_TOOL_ID=$(naturali-engine create-tool \
  --project-id "$PROJECT_ID" \
  --name "update-budget" \
  --type "builtin" \
  --description "Stand-in for the sensitive action the guardrail gates" \
  --actions '["get-project"]' \
  --preset-parameters '{"project_id": "'"$PROJECT_ID"'"}' | jq -r '.id')
echo "BUDGET_TOOL_ID: $BUDGET_TOOL_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: budgetTool } = await adminNaturaliEngine.tools.createTool({
  body: {
    project_id: PROJECT_ID,
    name: 'update-budget',
    type: 'builtin',
    description: 'Stand-in for the sensitive action the guardrail gates',
    actions: ['get-project'],
    preset_parameters: { projectId: PROJECT_ID },
  },
});
const BUDGET_TOOL_ID = budgetTool.id;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
BUDGET_TOOL_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/tools" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"update-budget\",\"type\":\"builtin\",\"description\":\"Stand-in for the sensitive action the guardrail gates\",\"actions\":[\"get-project\"],\"preset_parameters\":{\"projectId\":\"$PROJECT_ID\"}}" \
  | jq -r '.id')
echo "BUDGET_TOOL_ID: $BUDGET_TOOL_ID"
```

</TabItem>
</Tabs>

---

## Step 4 — Write the guardrail

A [guardrail document](/docs/modules/guardrails#classification) has `class`, `guard`, and the fail-closed `default_class`. Here: class **B** below 500, **C** at or above, guard requiring the amount under 200. Amounts `150`, `900`, and `450` exercise every outcome.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
GUARDRAIL_ID=$(naturali-engine create-guardrail \
  --project-id "$PROJECT_ID" \
  --name "Budget Update Guardrail" \
  --description "Autonomous under 200, gated under 500, sign-off above" \
  --document '{
"default_class": "C",
"class": { "if": [{ "<": [{ "var": "args.amount" }, 500] }, "B", "C"] },
"guard": { "<": [{ "var": "args.amount" }, 200] }
}' | jq -r '.id')
echo "GUARDRAIL_ID: $GUARDRAIL_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: guardrail } = await adminNaturaliEngine.guardrails.createGuardrail({
  body: {
    project_id: PROJECT_ID,
    name: 'Budget Update Guardrail',
    description: 'Autonomous under 200, gated under 500, sign-off above',
    document: {
      default_class: 'C',
      class: { if: [{ '<': [{ var: 'args.amount' }, 500] }, 'B', 'C'] },
      guard: { '<': [{ var: 'args.amount' }, 200] },
    },
  },
});
const GUARDRAIL_ID = guardrail.id;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
GUARDRAIL_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/guardrails" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"Budget Update Guardrail\",\"description\":\"Autonomous under 200, gated under 500, sign-off above\",\"document\":{\"default_class\":\"C\",\"class\":{\"if\":[{\"<\":[{\"var\":\"args.amount\"},500]},\"B\",\"C\"]},\"guard\":{\"<\":[{\"var\":\"args.amount\"},200]}}}" \
  | jq -r '.id')
echo "GUARDRAIL_ID: $GUARDRAIL_ID"
```

</TabItem>
</Tabs>

Validated on write: every `var` must resolve to the `args.*`, `context.*`, or `runtime.*` [namespaces](/docs/modules/guardrails#guards-and-guardrail-context); an out-of-catalog `runtime.*` key is a `400`.

---

## Step 5 — Dry-run every decision before attaching

[Dry-run evaluation](/docs/modules/guardrails#dry-run-evaluation) runs the real pipeline against supplied arguments and returns the record a real call would produce; nothing executes, no approval is filed.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine evaluate-guardrail --guardrail-id "$GUARDRAIL_ID" --tool-id "$BUDGET_TOOL_ID" \
  --args '{"amount": 150}' | jq '{class, decision, guard_result, context_snapshot}'
```

Expected output (under both thresholds):

```json
{
  "class": "B",
  "decision": "execute",
  "guard_result": true,
  "context_snapshot": {
    "args.amount": 150
  }
}
```

The other two amounts:

```bash
naturali-engine evaluate-guardrail --guardrail-id "$GUARDRAIL_ID" --tool-id "$BUDGET_TOOL_ID" \
  --args '{"amount": 900}' | jq '{class, decision, guard_result}'
```

```bash
naturali-engine evaluate-guardrail --guardrail-id "$GUARDRAIL_ID" --tool-id "$BUDGET_TOOL_ID" \
  --args '{"amount": 450}' | jq '{class, decision, guard_result}'
```

`900` classifies **C** (`decision: "route_to_approval"`, `guard_result: null`: the guard is not consulted for class C). `450` classifies **B** but fails the `< 200` guard: `decision: "tripwire"`.

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
for (const amount of [150, 900, 450]) {
  const { data: evaluation } = await adminNaturaliEngine.guardrails.evaluateGuardrail({
    path: { guardrail_id: GUARDRAIL_ID },
    body: { args: { amount }, tool_id: BUDGET_TOOL_ID },
  });
  console.log(amount, evaluation.class, evaluation.decision, evaluation.guard_result);
}
// 150 B execute      true
// 900 C route_to_approval null
// 450 B tripwire     false
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
for amount in 150 900 450; do
  curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/guardrails/$GUARDRAIL_ID/evaluate" \
    -H "Authorization: Bearer $ADMIN_TOKEN" \
    -H "Content-Type: application/json" \
    -d "{\"args\":{\"amount\":$amount},\"tool_id\":\"$BUDGET_TOOL_ID\"}" \
    | jq '{class, decision, guard_result}'
done
```

</TabItem>
</Tabs>

:::warning
JSON Logic coerces an absent `var` to a zero-ish value, so `{ "<": [{ "var": "args.amount" }, 500] }` is `true` when `amount` is missing. Test presence explicitly: `{ "and": [{ "var": "args.amount" }, { "<": [{ "var": "args.amount" }, 500] }] }`. See [Missing keys and comparisons](/docs/modules/guardrails#guards-and-guardrail-context).
:::

---

## Step 6 — Attach the guardrail to the tool

A guardrail governs nothing until [attached](/docs/modules/guardrails#attachment). At the **tool** scope the tool carries its gate wherever it is bound. `guardrail_ids` is a list; several guardrails compose on one tool.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine update-tool --tool-id "$BUDGET_TOOL_ID" \
  --guardrail-ids "$GUARDRAIL_ID" | jq '{id, name, guardrail_ids}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
await adminNaturaliEngine.tools.updateTool({
  path: { tool_id: BUDGET_TOOL_ID },
  body: { guardrail_ids: [GUARDRAIL_ID] },
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X PATCH "$NATURALI_ENGINE_BASE_URL/api/v1/tools/$BUDGET_TOOL_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"guardrail_ids\":[\"$GUARDRAIL_ID\"]}" | jq '{id, name, guardrail_ids}'
```

</TabItem>
</Tabs>

Adding an id needs only `tools:UpdateTool` (it can only tighten); removing one additionally requires `guardrails:DetachGuardrail` ([Step 13](#step-13--edits-are-versioned-detach-is-gated)).

---

## Step 7 — Drive the tool from an orchestration

An [orchestration](/docs/modules/orchestrations#node-types) `tool` node is gated at dispatch like an agent tool call; with no agent in scope it composes the project + tool scopes only. The `apply` node feeds the run's `amount` in as `args.amount`. The unlabeled edge is the success path; `blocked` / `tripwire` edges catch a refusal, which is a routable outcome, not a run failure.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
ORCH_NODES='[
  {"id":"apply","type":"tool","tool_id":"'"$BUDGET_TOOL_ID"'","operation_id":"get-project","input_mapping":{"amount":{"var":"input.amount"}}},
  {"id":"done","type":"transform","expression":"Budget updated.","state_mapping":{"state.outcome":{"var":"output.result"}}},
  {"id":"halted","type":"transform","expression":"Stopped by a guardrail.","state_mapping":{"state.outcome":{"var":"output.result"}}}
]'

ORCH_EDGES='[
  {"from":"apply","to":"done"},
  {"from":"apply","to":"halted","condition":"blocked"},
  {"from":"apply","to":"halted","condition":"tripwire"}
]'

ORCHESTRATION_ID=$(naturali-engine create-orchestration \
  --project-id "$PROJECT_ID" \
  --name "Budget Update Pipeline" \
  --description "Applies a budget change through the gated tool" \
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
      name: 'Budget Update Pipeline',
      description: 'Applies a budget change through the gated tool',
      nodes: [
        {
          id: 'apply',
          type: 'tool',
          tool_id: BUDGET_TOOL_ID,
          operation_id: 'get-project',
          input_mapping: { amount: { var: 'input.amount' } },
        },
        {
          id: 'done',
          type: 'transform',
          expression: 'Budget updated.',
          state_mapping: { 'state.outcome': { var: 'output.result' } },
        },
        {
          id: 'halted',
          type: 'transform',
          expression: 'Stopped by a guardrail.',
          state_mapping: { 'state.outcome': { var: 'output.result' } },
        },
      ],
      edges: [
        { from: 'apply', to: 'done' },
        { from: 'apply', to: 'halted', condition: 'blocked' },
        { from: 'apply', to: 'halted', condition: 'tripwire' },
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
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"Budget Update Pipeline\",\"description\":\"Applies a budget change through the gated tool\",\"nodes\":[{\"id\":\"apply\",\"type\":\"tool\",\"tool_id\":\"$BUDGET_TOOL_ID\",\"operation_id\":\"get-project\",\"input_mapping\":{\"amount\":{\"var\":\"input.amount\"}}},{\"id\":\"done\",\"type\":\"transform\",\"expression\":\"Budget updated.\",\"state_mapping\":{\"state.outcome\":{\"var\":\"output.result\"}}},{\"id\":\"halted\",\"type\":\"transform\",\"expression\":\"Stopped by a guardrail.\",\"state_mapping\":{\"state.outcome\":{\"var\":\"output.result\"}}}],\"edges\":[{\"from\":\"apply\",\"to\":\"done\"},{\"from\":\"apply\",\"to\":\"halted\",\"condition\":\"blocked\"},{\"from\":\"apply\",\"to\":\"halted\",\"condition\":\"tripwire\"}]}" \
  | jq -r '.id')
echo "ORCHESTRATION_ID: $ORCHESTRATION_ID"
```

</TabItem>
</Tabs>

---

## Step 8 — Class B with a passing guard: the call just runs

A [run](/docs/modules/orchestrations#examples) with `amount: 150` classifies **B**, passes the guard, and dispatches the tool.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
RUN1=$(naturali-engine start-orchestration-run --orchestration-id "$ORCHESTRATION_ID" \
  --input '{"amount":150}' --wait true)
RUN1_ID=$(printf '%s\n' "$RUN1" | jq -r '.id')
printf '%s\n' "$RUN1" | jq '{status, required_action}'
naturali-engine get-orchestration-run --orchestration-run-id "$RUN1_ID" | jq '{outcome: .state.outcome}'
```

Expected output:

```json
{ "status": "completed", "required_action": null }
{ "outcome": "Budget updated." }
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: run1 } = await adminNaturaliEngine.orchestrations.startOrchestrationRun({
  body: {
    orchestration_id: ORCHESTRATION_ID,
    input: { amount: 150 },
    wait: true,
  },
});
console.log(run1.status); // completed
console.log(run1.state.outcome); // Budget updated.
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
RUN1=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/orchestration-runs" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"orchestration_id\":\"$ORCHESTRATION_ID\",\"input\":{\"amount\":150},\"wait\":true}")
RUN1_ID=$(printf '%s\n' "$RUN1" | jq -r '.id')
printf '%s\n' "$RUN1" | jq '{status, required_action}'
```

</TabItem>
</Tabs>

---

## Step 9 — Class C: the run parks for sign-off

`amount: 900` classifies **C**: the tool is not dispatched, the run parks as `awaiting_input`, and an [approval decision](/docs/modules/deciders#approvals) carries the frozen arguments.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
RUN2=$(naturali-engine start-orchestration-run --orchestration-id "$ORCHESTRATION_ID" \
  --input '{"amount":900}' --wait true)
RUN2_ID=$(printf '%s\n' "$RUN2" | jq -r '.id')
DECISION_ID=$(printf '%s\n' "$RUN2" | jq -r '.required_action.decision_id')
printf '%s\n' "$RUN2" | jq '{status, required_action}'
```

Expected output:

```json
{
  "status": "awaiting_input",
  "required_action": {
    "type": "approval",
    "node_id": "apply",
    "prompt": "Approval required for tool call.",
    "context": { "amount": 900 },
    "decision_id": "dec_...",
    "expires_at": "..."
  }
}
```

The decision records which guardrail and which version sent the call:

```bash
naturali-engine get-decision --decision-id "$DECISION_ID" \
  | jq '{status, source, proposed_action, policy_version}'
```

```json
{
  "status": "pending",
  "source": { "type": "orchestration_run", "id": "orch_run_...", "node": "apply" },
  "proposed_action": { "tool_id": "tool_...", "arguments": { "amount": 900 } },
  "policy_version": "guard_...@1"
}
```

Approve, and the node re-dispatches the tool with the frozen arguments:

```bash
naturali-engine answer-decision --decision-id "$DECISION_ID" \
  --answers '[{"name":"approval","approved":true}]' | jq '{status, answered_by}'
naturali-engine get-orchestration-run --orchestration-run-id "$RUN2_ID" | jq '{status, outcome: .state.outcome}'
```

```json
{ "status": "completed", "outcome": "Budget updated." }
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: run2 } = await adminNaturaliEngine.orchestrations.startOrchestrationRun({
  body: {
    orchestration_id: ORCHESTRATION_ID,
    input: { amount: 900 },
    wait: true,
  },
});
console.log(run2.status); // awaiting_input
const DECISION_ID = run2.required_action.decision_id;

const { data: decision } = await adminNaturaliEngine.deciders.getDecision({
  path: { decision_id: DECISION_ID },
});
console.log(decision.proposed_action, decision.policy_version);

await adminNaturaliEngine.deciders.answerDecision({
  path: { decision_id: DECISION_ID },
  body: { answers: [{ name: 'approval', approved: true }] },
});

const { data: resumed } = await adminNaturaliEngine.orchestrations.getOrchestrationRun({
  path: { orchestration_run_id: run2.id },
});
console.log(resumed.status, resumed.state.outcome); // completed Budget updated.
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
RUN2=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/orchestration-runs" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"orchestration_id\":\"$ORCHESTRATION_ID\",\"input\":{\"amount\":900},\"wait\":true}")
RUN2_ID=$(printf '%s\n' "$RUN2" | jq -r '.id')
DECISION_ID=$(printf '%s\n' "$RUN2" | jq -r '.required_action.decision_id')

curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/decisions/$DECISION_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '{proposed_action, policy_version}'

curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/decisions/$DECISION_ID/answer" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"answers":[{"name":"approval","approved":true}]}' | jq '{status}'

curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/orchestration-runs/$RUN2_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '{status, outcome: .state.outcome}'
```

</TabItem>
</Tabs>

On approval the tool is re-dispatched with the frozen (or edited) arguments; the guardrail is not re-evaluated. On rejection or expiry the tool never runs and only a matching `rejected` / `expired` edge follows.

---

## Step 10 — A failing guard: the tripwire

`amount: 450` classifies **B** but fails the `< 200` guard. By default a failing class-B guard is a [tripwire](/docs/modules/guardrails#tripwires-and-escalate): the action aborts.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
RUN3=$(naturali-engine start-orchestration-run --orchestration-id "$ORCHESTRATION_ID" \
  --input '{"amount":450}' --wait true)
RUN3_ID=$(printf '%s\n' "$RUN3" | jq -r '.id')
naturali-engine get-orchestration-run --orchestration-run-id "$RUN3_ID" \
  | jq '{status, outcome: .state.outcome, refusal: .artifacts.apply}'
```

Expected output (the run succeeds down the `tripwire` edge):

```json
{
  "status": "completed",
  "outcome": "Stopped by a guardrail.",
  "refusal": {
    "status": "tripwire",
    "reason": "A guardrail tripwire fired: a class-B guard failed and the action was aborted."
  }
}
```

A tripwire also files an [exception](/docs/modules/exceptions#severity):

```bash
naturali-engine list-exceptions --project-id "$PROJECT_ID" --kind guardrail_tripwire \
  | jq '.data[0] | {kind, severity, status, title, occurrence_count}'
```

```json
{
  "kind": "guardrail_tripwire",
  "severity": "warning",
  "status": "open",
  "title": "Guardrail tripwire aborted update-budget",
  "occurrence_count": 1
}
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: run3 } = await adminNaturaliEngine.orchestrations.startOrchestrationRun({
  body: {
    orchestration_id: ORCHESTRATION_ID,
    input: { amount: 450 },
    wait: true,
  },
});

const { data: settled } = await adminNaturaliEngine.orchestrations.getOrchestrationRun({
  path: { orchestration_run_id: run3.id },
});
console.log(settled.state.outcome); // Stopped by a guardrail.
console.log(settled.artifacts.apply); // { status: 'tripwire', reason: '...' }

const { data: exceptions } = await adminNaturaliEngine.exceptions.listExceptions({
  params: { query: { project_id: PROJECT_ID, kind: 'guardrail_tripwire' } },
});
console.log(exceptions.data[0].title);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
RUN3=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/orchestration-runs" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"orchestration_id\":\"$ORCHESTRATION_ID\",\"input\":{\"amount\":450},\"wait\":true}")
RUN3_ID=$(printf '%s\n' "$RUN3" | jq -r '.id')

curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/orchestration-runs/$RUN3_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  | jq '{status, outcome: .state.outcome, refusal: .artifacts.apply}'

curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/exceptions?project_id=$PROJECT_ID&kind=guardrail_tripwire" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '.data[0] | {kind, severity, title}'
```

</TabItem>
</Tabs>

:::tip
`"escalate": true` in the document routes a failing guard to an approval decision instead of aborting. It is per-guardrail; a tripwire from another applying guardrail still wins.
:::

---

## Step 11 — Read the governance trail

Every evaluation writes a `guardrail_evaluation` record. Those that changed the outcome (`route_to_approval`, `blocked`, `tripwire`, not plain `execute`) are also mirrored into the [audit log](/docs/modules/audit-log#system-originated-entries) as platform-originated entries.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-audit-entries --project-id "$PROJECT_ID" --action "guardrails:Evaluate" \
  | jq '[.data[] | {resource_srn, class: .detail.class, decision: .detail.decision, decision_id: .detail.decision_id}]'
```

Expected output (the class-C route and the tripwire; the class-B `execute` from Step 8 stays only in the guardrail's own evaluation records):

```json
[
  {
    "resource_srn": "srn:project/proj_.../guardrail/guard_...",
    "class": "B",
    "decision": "tripwire",
    "decision_id": null
  },
  {
    "resource_srn": "srn:project/proj_.../guardrail/guard_...",
    "class": "C",
    "decision": "route_to_approval",
    "decision_id": "dec_..."
  }
]
```

Each entry's `detail` carries `context_snapshot`: only the vars the evaluation referenced, frozen at evaluation-time values.

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: audit } = await adminNaturaliEngine.auditLog.listAuditEntries({
  params: { query: { project_id: PROJECT_ID, action: 'guardrails:Evaluate' } },
});
for (const entry of audit.data) {
  console.log(entry.detail.class, entry.detail.decision, entry.detail.context_snapshot);
}
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/audit-log?project_id=$PROJECT_ID&action=guardrails:Evaluate" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  | jq '[.data[] | {class: .detail.class, decision: .detail.decision}]'
```

</TabItem>
</Tabs>

---

## Step 12 — Raise the floor for the whole project

There is no override resource; [attach a tighter guardrail at the project scope](/docs/modules/guardrails#running-a-tighter-posture-in-one-project). An always-`C` document forces sign-off on every tool call in the project. Composition is stricter-wins, so the `amount: 150` call from Step 8 now parks.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
BASELINE_ID=$(naturali-engine create-guardrail \
  --project-id "$PROJECT_ID" \
  --name "Sign-off Baseline" \
  --document '{"class": "C"}' | jq -r '.id')

naturali-engine update-project --project-id "$PROJECT_ID" \
  --guardrail-ids "$BASELINE_ID" | jq '{guardrail_ids}'

RUN4=$(naturali-engine start-orchestration-run --orchestration-id "$ORCHESTRATION_ID" \
  --input '{"amount":150}' --wait true)
printf '%s\n' "$RUN4" | jq '{status, node_id: .required_action.node_id}'
naturali-engine get-decision --decision-id "$(printf '%s\n' "$RUN4" | jq -r '.required_action.decision_id')" \
  | jq '{policy_version}'
```

Expected output (`policy_version` names the baseline as the governing guardrail):

```json
{ "status": "awaiting_input", "node_id": "apply" }
{ "policy_version": "guard_...@1" }
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: baseline } = await adminNaturaliEngine.guardrails.createGuardrail({
  body: {
    project_id: PROJECT_ID,
    name: 'Sign-off Baseline',
    document: { class: 'C' },
  },
});

await adminNaturaliEngine.projects.updateProject({
  path: { project_id: PROJECT_ID },
  body: { guardrail_ids: [baseline.id] },
});

const { data: run4 } = await adminNaturaliEngine.orchestrations.startOrchestrationRun({
  body: {
    orchestration_id: ORCHESTRATION_ID,
    input: { amount: 150 },
    wait: true,
  },
});
console.log(run4.status); // awaiting_input — the tool-scoped guardrail said execute
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
BASELINE_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/guardrails" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"Sign-off Baseline\",\"document\":{\"class\":\"C\"}}" \
  | jq -r '.id')

curl -s -X PATCH "$NATURALI_ENGINE_BASE_URL/api/v1/projects/$PROJECT_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"guardrail_ids\":[\"$BASELINE_ID\"]}" | jq '{guardrail_ids}'

curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/orchestration-runs" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"orchestration_id\":\"$ORCHESTRATION_ID\",\"input\":{\"amount\":150},\"wait\":true}" \
  | jq '{status}'
```

</TabItem>
</Tabs>

Other projects are untouched. A tenant can raise the floor, never lower it.

---

## Step 13 — Edits are versioned, detach is gated

Every write that changes `document` increments `version` and archives it, so an approval decision's `policy_version` resolves to the exact governing text. A version's `config` holds `{ document }`. Metadata-only edits and unchanged documents archive nothing. See [Versioning](/docs/modules/guardrails#versioning).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine update-guardrail --guardrail-id "$GUARDRAIL_ID" --document '{
"default_class": "C",
"class": { "if": [{ "<": [{ "var": "args.amount" }, 500] }, "B", "C"] },
"guard": { "<": [{ "var": "args.amount" }, 100] }
}' | jq '{version}'

naturali-engine get-guardrail-version --guardrail-id "$GUARDRAIL_ID" --version 1 \
  | jq '{version, guard: .config.document.guard}'
```

Expected output (`version: 2` live; version 1's `< 200` guard still retrievable):

```json
{ "version": 2 }
{ "version": 1, "guard": { "<": [{ "var": "args.amount" }, 200] } }
```

Attachments reference the guardrail's id, not a version, so the edit applies immediately everywhere; [dry-run](#step-5--dry-run-every-decision-before-attaching) edits first when attached at scale.

While the guardrail is attached, `delete-guardrail` returns `409` listing every reference:

```bash
# → expect-fail
naturali-engine delete-guardrail --guardrail-id "$GUARDRAIL_ID"
```

```json
{
  "status": 409,
  "error": {
    "code": "GUARDRAIL_HAS_REFERENCES",
    "message": "Guardrail 'guard_...' is still attached and cannot be deleted. Detach it from every tool, agent, and project first.",
    "meta": { "references": { "tools": ["tool_..."], "agents": [], "projects": [] } }
  }
}
```

Detach first (`guardrails:DetachGuardrail` on top of `tools:UpdateTool`), then delete:

```bash
naturali-engine update-tool --tool-id "$BUDGET_TOOL_ID" --guardrail-ids '[]' | jq '{guardrail_ids}'
naturali-engine delete-guardrail --guardrail-id "$GUARDRAIL_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: updated } = await adminNaturaliEngine.guardrails.updateGuardrail({
  path: { guardrail_id: GUARDRAIL_ID },
  body: {
    document: {
      default_class: 'C',
      class: { if: [{ '<': [{ var: 'args.amount' }, 500] }, 'B', 'C'] },
      guard: { '<': [{ var: 'args.amount' }, 100] },
    },
  },
});
console.log(updated.version); // 2

const { data: v1 } = await adminNaturaliEngine.guardrails.getGuardrailVersion({
  path: { guardrail_id: GUARDRAIL_ID, version: 1 },
});
console.log(v1.config.document.guard); // { '<': [{ var: 'args.amount' }, 200] }

// Deleting while attached fails with 409 GUARDRAIL_HAS_REFERENCES.
await adminNaturaliEngine.tools.updateTool({
  path: { tool_id: BUDGET_TOOL_ID },
  body: { guardrail_ids: [] },
});
await adminNaturaliEngine.guardrails.deleteGuardrail({
  path: { guardrail_id: GUARDRAIL_ID },
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X PATCH "$NATURALI_ENGINE_BASE_URL/api/v1/guardrails/$GUARDRAIL_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"document":{"default_class":"C","class":{"if":[{"<":[{"var":"args.amount"},500]},"B","C"]},"guard":{"<":[{"var":"args.amount"},100]}}}' \
  | jq '{version}'

curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/guardrails/$GUARDRAIL_ID/versions/1" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '{version, guard: .config.document.guard}'

# 409 while still attached
curl -s -X DELETE "$NATURALI_ENGINE_BASE_URL/api/v1/guardrails/$GUARDRAIL_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '.error.code'

curl -s -X PATCH "$NATURALI_ENGINE_BASE_URL/api/v1/tools/$BUDGET_TOOL_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" -d '{"guardrail_ids":[]}' | jq '{guardrail_ids}'

curl -s -X DELETE "$NATURALI_ENGINE_BASE_URL/api/v1/guardrails/$GUARDRAIL_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -o /dev/null -w '%{http_code}\n'
```

</TabItem>
</Tabs>

---

## Next Steps

- [Per-run spend ceilings](/docs/modules/guardrails#per-run-spend-ceilings) — `guardrail_context`, `context_tool_id`, `runtime.orchestrations.tokens.total`.
- [`approval` node](/docs/tutorials/approval-gate) — an explicit human decision point in the graph.
- [Cap Spend Per End User](/docs/tutorials/cap-spend-per-end-user) — aggregate spend caps.
- [Exceptions](/docs/modules/exceptions) — triage what a tripwire files.
