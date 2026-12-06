---
description: "Build and deploy a coordinated agent squad — researcher, writer, reviewer, and human approval — as a single Formation stack."
keywords:
  - agent squad
  - AI agent team
  - infrastructure as code
  - formation template
  - multi-agent deployment
sidebar_position: 14
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Create an Agent Squad

An **agent squad** is a team of agents plus the flow that coordinates them, deployed as one [Formation](/docs/modules/formations) stack (see the [Agent Squad example](/docs/modules/orchestrations#agent-squad)). This tutorial builds a marketing content squad: a researcher gathers facts, a writer and a reviewer work in parallel, a human approves, then it "publishes". You declare it in one template, deploy it, run it through approval, add a member, and tear it down.

## Prerequisites

- naturali engine running locally. Follow the [Quick Start](/docs/getting-started) guide to bring the stack up with Docker Compose.
- New to naturali engine? Read [Key Concepts](/docs/getting-started/concepts) to understand projects, agents, and orchestrations before diving in.
- CLI installed and configured, or SDK set up. See [CLI](/docs/cli) or [SDK](/docs/sdk).
- For production hardening (secrets, env vars), see [Configuration](/docs/self-hosting/configuration).
- [Ollama](https://ollama.com) running locally with `qwen2.5:0.5b` pulled (`ollama pull qwen2.5:0.5b`).
- Server is at `http://localhost:5047`.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
export NATURALI_ENGINE_BASE_URL=http://localhost:5047
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { createConfig, NaturaliEngineClient } from '@naturali/engine-sdk';

const config = createConfig({ baseUrl: 'http://localhost:5047', auth: '' });
const adminNaturaliEngine = new NaturaliEngineClient(config);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
export NATURALI_ENGINE_URL=http://localhost:5047
```

</TabItem>
</Tabs>

---

## Step 1 — Log in as admin

Admin is the built-in superuser. See [Users](/docs/modules/users#examples).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
ADMIN_TOKEN=$(naturali-engine login-user --username admin --password Admin1234! | jq -r '.token')
export NATURALI_ENGINE_TOKEN=$ADMIN_TOKEN
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: session } = await adminNaturaliEngine.users.loginUser({
  body: { username: 'admin', password: 'Admin1234!' },
});
const authClient = new NaturaliEngineClient(
  createConfig({ baseUrl: 'http://localhost:5047', auth: session.token })
);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
ADMIN_TOKEN=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/users/login" \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"Admin1234!"}' | jq -r '.token')
```

</TabItem>
</Tabs>

---

## Step 2 — Create a project

All resources are scoped to a [project](/docs/modules/projects#examples).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
PROJECT_ID=$(naturali-engine create-project --name 'Content Squad' | jq -r '.id')
echo "PROJECT_ID: $PROJECT_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: project } = await authClient.projects.createProject({
  body: { name: 'Content Squad' },
});
const PROJECT_ID = project.id;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
PROJECT_ID=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/projects" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Content Squad"}' | jq -r '.id')
echo "PROJECT_ID: $PROJECT_ID"
```

</TabItem>
</Tabs>

---

## Step 3 — Design the squad

The squad has three [agents](/docs/modules/agents) plus a human checkpoint, wired together by one [orchestration](/docs/modules/orchestrations):

| Node        | Type    | Role                                                                          |
| ----------- | ------- | ------------------------------------------------------------------------------ |
| `research`  | agent   | Gathers 3 short bullet facts about the topic                                   |
| `write`     | agent   | Drafts a two-sentence marketing blurb from the research (runs in parallel with `review`) |
| `review`    | agent   | Writes one sentence of style guidance from the same research (runs in parallel with `write`) |
| `approve`   | human   | Pauses the run so a person can approve the draft before it "publishes"          |
| `publish`   | transform | Combines the approved draft into the final artifact                          |

`research` fans out to `write` and `review`, which fan back in at `approve` through an [activation group](/docs/modules/orchestrations#activation-groups-fan-in): `approve` activates once both finish. An orchestration is a formation resource type, so agents and orchestration deploy together in the next step.

---

## Step 4 — Write the formation template

A [formation template](/docs/modules/formations#formation-template) is a JSON object with a `resources` map and an `outputs` map. `ContentSquad`'s nodes reference `Researcher`, `Writer`, and `Reviewer` with `{ "ref": "LogicalId" }`; naturali engine resolves each to its physical `agent_...` ID in dependency order. See [Ref Expressions](/docs/modules/formations#ref-expressions).

This tutorial uses a local Ollama provider. To connect xAI, OpenAI, Anthropic, or Amazon Bedrock instead, see [Connect Third-Party LLMs](/docs/tutorials/connect-third-party-llms).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
cat > squad.json << 'EOF'
{
  "resources": {
    "Provider": {
      "type": "ai_provider",
      "properties": {
        "name": "Squad Ollama",
        "provider": "ollama",
        "default_model": "qwen2.5:0.5b"
      }
    },
    "Researcher": {
      "type": "agent",
      "properties": {
        "name": "Researcher",
        "ai_provider_id": { "ref": "Provider" },
        "instructions": "You are a research assistant. Given a topic, reply with exactly 3 short bullet facts. Never ask follow-up questions.",
        "max_steps": 3
      }
    },
    "Writer": {
      "type": "agent",
      "properties": {
        "name": "Writer",
        "ai_provider_id": { "ref": "Provider" },
        "instructions": "You are a marketing writer. Given research notes, write a two-sentence marketing blurb. Never ask follow-up questions.",
        "max_steps": 3
      }
    },
    "Reviewer": {
      "type": "agent",
      "properties": {
        "name": "Reviewer",
        "ai_provider_id": { "ref": "Provider" },
        "instructions": "You are an editor. Given research notes, write one sentence of style guidance for the writer. Never ask follow-up questions.",
        "max_steps": 3
      }
    },
    "ContentSquad": {
      "type": "orchestration",
      "properties": {
        "name": "marketing-content-squad",
        "input_schema": {
          "type": "object",
          "properties": { "topic": { "type": "string" } },
          "required": ["topic"]
        },
        "nodes": [
          {
            "id": "research",
            "type": "agent",
            "agent_id": { "ref": "Researcher" },
            "input_mapping": { "prompt": { "var": "input.topic" } },
            "state_mapping":{"state.research":{"var":"output.content"}}
          },
          {
            "id": "write",
            "type": "agent",
            "agent_id": { "ref": "Writer" },
            "input_mapping": { "prompt": { "var": "research" } },
            "state_mapping":{"state.draft":{"var":"output.content"}}
          },
          {
            "id": "review",
            "type": "agent",
            "agent_id": { "ref": "Reviewer" },
            "input_mapping": { "prompt": { "var": "research" } },
            "state_mapping":{"state.notes":{"var":"output.content"}}
          },
          {
            "id": "approve",
            "type": "human",
            "prompt": "Approve the draft for publishing?",
            "options": ["approve", "reject"],
            "input_mapping": { "draft": { "var": "draft" }, "notes": { "var": "notes" } },
            "state_mapping":{"state.approved":{"var":"output.approved"}}
          },
          {
            "id": "publish",
            "type": "transform",
            "expression": { "cat": ["Published: ", { "var": "draft" }] },
            "state_mapping":{"state.published":{"var":"output.result"}}
          }
        ],
        "edges": [
          { "from": "research", "to": "write" },
          { "from": "research", "to": "review" },
          { "from": "write", "to": "approve", "activation_group": "join", "activation_condition": "all" },
          { "from": "review", "to": "approve", "activation_group": "join", "activation_condition": "all" },
          { "from": "approve", "to": "publish" }
        ]
      }
    }
  },
  "outputs": {
    "squad_id": { "ref": "ContentSquad" }
  }
}
EOF
TEMPLATE=$(cat squad.json)
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const template = {
  resources: {
    Provider: {
      type: 'ai_provider',
      properties: { name: 'Squad Ollama', provider: 'ollama', default_model: 'qwen2.5:0.5b' },
    },
    Researcher: {
      type: 'agent',
      properties: {
        name: 'Researcher',
        ai_provider_id: { ref: 'Provider' },
        instructions:
          'You are a research assistant. Given a topic, reply with exactly 3 short bullet facts. Never ask follow-up questions.',
        max_steps: 3,
      },
    },
    Writer: {
      type: 'agent',
      properties: {
        name: 'Writer',
        ai_provider_id: { ref: 'Provider' },
        instructions:
          'You are a marketing writer. Given research notes, write a two-sentence marketing blurb. Never ask follow-up questions.',
        max_steps: 3,
      },
    },
    Reviewer: {
      type: 'agent',
      properties: {
        name: 'Reviewer',
        ai_provider_id: { ref: 'Provider' },
        instructions:
          'You are an editor. Given research notes, write one sentence of style guidance for the writer. Never ask follow-up questions.',
        max_steps: 3,
      },
    },
    ContentSquad: {
      type: 'orchestration',
      properties: {
        name: 'marketing-content-squad',
        input_schema: {
          type: 'object',
          properties: { topic: { type: 'string' } },
          required: ['topic'],
        },
        nodes: [
          {
            id: 'research',
            type: 'agent',
            agent_id: { ref: 'Researcher' },
            input_mapping: { prompt: { var: 'input.topic' } },
            state_mapping: { 'state.research': { var: 'output.content' } },
          },
          {
            id: 'write',
            type: 'agent',
            agent_id: { ref: 'Writer' },
            input_mapping: { prompt: { var: 'research' } },
            state_mapping: { 'state.draft': { var: 'output.content' } },
          },
          {
            id: 'review',
            type: 'agent',
            agent_id: { ref: 'Reviewer' },
            input_mapping: { prompt: { var: 'research' } },
            state_mapping: { 'state.notes': { var: 'output.content' } },
          },
          {
            id: 'approve',
            type: 'human',
            prompt: 'Approve the draft for publishing?',
            options: ['approve', 'reject'],
            input_mapping: { draft: { var: 'draft' }, notes: { var: 'notes' } },
            state_mapping: { 'state.approved': { var: 'output.approved' } },
          },
          {
            id: 'publish',
            type: 'transform',
            expression: { cat: ['Published: ', { var: 'draft' }] },
            state_mapping: { 'state.published': { var: 'output.result' } },
          },
        ],
        edges: [
          { from: 'research', to: 'write' },
          { from: 'research', to: 'review' },
          { from: 'write', to: 'approve', activation_group: 'join', activation_condition: 'all' },
          { from: 'review', to: 'approve', activation_group: 'join', activation_condition: 'all' },
          { from: 'approve', to: 'publish' },
        ],
      },
    },
  },
  outputs: { squad_id: { ref: 'ContentSquad' } },
};
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
cat > squad.json << 'EOF'
{
  "resources": {
    "Provider": {
      "type": "ai_provider",
      "properties": { "name": "Squad Ollama", "provider": "ollama", "default_model": "qwen2.5:0.5b" }
    },
    "Researcher": {
      "type": "agent",
      "properties": {
        "name": "Researcher",
        "ai_provider_id": { "ref": "Provider" },
        "instructions": "You are a research assistant. Given a topic, reply with exactly 3 short bullet facts. Never ask follow-up questions.",
        "max_steps": 3
      }
    },
    "Writer": {
      "type": "agent",
      "properties": {
        "name": "Writer",
        "ai_provider_id": { "ref": "Provider" },
        "instructions": "You are a marketing writer. Given research notes, write a two-sentence marketing blurb. Never ask follow-up questions.",
        "max_steps": 3
      }
    },
    "Reviewer": {
      "type": "agent",
      "properties": {
        "name": "Reviewer",
        "ai_provider_id": { "ref": "Provider" },
        "instructions": "You are an editor. Given research notes, write one sentence of style guidance for the writer. Never ask follow-up questions.",
        "max_steps": 3
      }
    },
    "ContentSquad": {
      "type": "orchestration",
      "properties": {
        "name": "marketing-content-squad",
        "input_schema": {
          "type": "object",
          "properties": { "topic": { "type": "string" } },
          "required": ["topic"]
        },
        "nodes": [
          {
            "id": "research",
            "type": "agent",
            "agent_id": { "ref": "Researcher" },
            "input_mapping": { "prompt": { "var": "input.topic" } },
            "state_mapping":{"state.research":{"var":"output.content"}}
          },
          {
            "id": "write",
            "type": "agent",
            "agent_id": { "ref": "Writer" },
            "input_mapping": { "prompt": { "var": "research" } },
            "state_mapping":{"state.draft":{"var":"output.content"}}
          },
          {
            "id": "review",
            "type": "agent",
            "agent_id": { "ref": "Reviewer" },
            "input_mapping": { "prompt": { "var": "research" } },
            "state_mapping":{"state.notes":{"var":"output.content"}}
          },
          {
            "id": "approve",
            "type": "human",
            "prompt": "Approve the draft for publishing?",
            "options": ["approve", "reject"],
            "input_mapping": { "draft": { "var": "draft" }, "notes": { "var": "notes" } },
            "state_mapping":{"state.approved":{"var":"output.approved"}}
          },
          {
            "id": "publish",
            "type": "transform",
            "expression": { "cat": ["Published: ", { "var": "draft" }] },
            "state_mapping":{"state.published":{"var":"output.result"}}
          }
        ],
        "edges": [
          { "from": "research", "to": "write" },
          { "from": "research", "to": "review" },
          { "from": "write", "to": "approve", "activation_group": "join", "activation_condition": "all" },
          { "from": "review", "to": "approve", "activation_group": "join", "activation_condition": "all" },
          { "from": "approve", "to": "publish" }
        ]
      }
    }
  },
  "outputs": {
    "squad_id": { "ref": "ContentSquad" }
  }
}
EOF
TEMPLATE=$(cat squad.json)
```

</TabItem>
</Tabs>

---

## Step 5 — Validate and preview the template

Validate the template's structure, then preview what will be created. See [Formations — Key Concepts](/docs/modules/formations#key-concepts).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine validate-formation --template "$TEMPLATE"
```

Expected output:

```json
{ "valid": true }
```

```bash
naturali-engine plan-formation --project-id "$PROJECT_ID" --template "$TEMPLATE" | jq '.'
```

Expected output — 5 resources all marked as `create`:

```json
[
  { "action": "create", "logical_id": "Provider", "type": "ai_provider" },
  { "action": "create", "logical_id": "Researcher", "type": "agent" },
  { "action": "create", "logical_id": "Writer", "type": "agent" },
  { "action": "create", "logical_id": "Reviewer", "type": "agent" },
  { "action": "create", "logical_id": "ContentSquad", "type": "orchestration" }
]
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: validation } = await authClient.formations.validateFormation({
  body: { template },
});
console.log('Valid:', validation.valid);

const { data: plan } = await authClient.formations.planFormation({
  body: { project_id: PROJECT_ID, template },
});
for (const change of plan) {
  console.log(`${change.action.padEnd(8)} ${change.logical_id} (${change.type})`);
}
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/formations/validate" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"template\": $TEMPLATE}" | jq '.'

curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/formations/plan" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"project_id\": \"$PROJECT_ID\", \"template\": $TEMPLATE}" | jq '.'
```

</TabItem>
</Tabs>

---

## Step 6 — Deploy the squad

naturali engine provisions the provider, the three agents, and the orchestration in dependency order, resolving every `ref`. See [Formations — Examples](/docs/modules/formations#examples).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
FORMATION=$(naturali-engine create-formation \
  --project-id "$PROJECT_ID" \
  --name "content-squad" \
  --template "$TEMPLATE")

FORMATION_ID=$(printf '%s' "$FORMATION" | jq -r '.id')
SQUAD_ID=$(printf '%s' "$FORMATION" | jq -r '.outputs.squad_id')

echo "FORMATION_ID: $FORMATION_ID"
echo "SQUAD_ID:     $SQUAD_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: formation } = await authClient.formations.createFormation({
  body: { project_id: PROJECT_ID, name: 'content-squad', template },
});
const FORMATION_ID = formation.id;
const SQUAD_ID = formation.outputs?.squad_id as string;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
FORMATION=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/formations" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"project_id\": \"$PROJECT_ID\", \"name\": \"content-squad\", \"template\": $TEMPLATE}")

FORMATION_ID=$(printf '%s' "$FORMATION" | jq -r '.id')
SQUAD_ID=$(printf '%s' "$FORMATION" | jq -r '.outputs.squad_id')
```

</TabItem>
</Tabs>

---

## Step 7 — Run the squad

Start a run against the `squad_id` output, passing `{ "topic": "..." }` as [`input`](/docs/modules/orchestrations#state-and-mappings). `research` runs first, then `write` and `review` run in parallel, then the run pauses at the `approve` [human node](/docs/modules/orchestrations#human-nodes).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
RUN=$(naturali-engine start-orchestration-run \
  --orchestration-id "$SQUAD_ID" \
  --input '{"topic": "the launch of a new project management app"}' \
  --wait)

RUN_ID=$(printf '%s' "$RUN" | jq -r '.id')
printf '%s\n' "$RUN" | jq '{status, required_action}'
```

Expected output — the run pauses at `approve`:

```json
{
  "status": "awaiting_input",
  "required_action": {
    "type": "human_input",
    "node_id": "approve",
    "prompt": "Approve the draft for publishing?",
    "options": ["approve", "reject"],
    "context": { "draft": "...", "notes": "..." }
  }
}
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: run } = await authClient.orchestrations.startOrchestrationRun({
  body: {
    orchestration_id: SQUAD_ID,
    input: { topic: 'the launch of a new project management app' },
    wait: true,
  },
});
const RUN_ID = run.id;
console.log('Status:', run.status);
console.log('Required action:', run.required_action);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
RUN=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/orchestration-runs" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"orchestration_id": "'"$SQUAD_ID"'", "input": {"topic": "the launch of a new project management app"}, "wait": true}')

RUN_ID=$(printf '%s' "$RUN" | jq -r '.id')
printf '%s\n' "$RUN" | jq '{status, required_action}'
```

</TabItem>
</Tabs>

---

## Step 8 — Resume the human approval node

Submit the human reviewer's decision with [`submit-human-input`](/docs/modules/orchestrations#human-nodes), naming the paused `node_id`. The run resumes and runs `publish`.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
RESULT=$(naturali-engine submit-human-input \
  --orchestration-run-id "$RUN_ID" \
  --node-id "approve" \
  --output '{"approved": true}')

printf '%s\n' "$RESULT" | jq '{status, state}'
```

Expected output:

```json
{
  "status": "completed",
  "state": {
    "research": "...",
    "draft": "...",
    "notes": "...",
    "approved": true,
    "published": "Published: ..."
  }
}
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: resumed } = await authClient.orchestrations.submitHumanInput({
  path: { orchestration_run_id: RUN_ID },
  body: { node_id: 'approve', output: { approved: true } },
});
console.log('Status:', resumed.status);
console.log('Published:', resumed.state.published);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/orchestration-runs/$RUN_ID/human-input" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"node_id": "approve", "output": {"approved": true}}' | jq '{status, state}'
```

</TabItem>
</Tabs>

Inspect the [per-node executions](/docs/modules/orchestrations#node-executions) to see who did what:

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-orchestration-run-node-executions --orchestration-run-id "$RUN_ID" | jq '.data[] | {node_id, node_type, status}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: executions } =
  await authClient.orchestrations.listOrchestrationRunNodeExecutions({
    path: { orchestration_run_id: RUN_ID },
  });
for (const exec of executions.data) {
  console.log(exec.node_id, exec.node_type, exec.status);
}
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s "$NATURALI_ENGINE_URL/api/v1/orchestration-runs/$RUN_ID/node-executions" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '.data[] | {node_id, node_type, status}'
```

</TabItem>
</Tabs>

---

## Step 9 — Add a squad member and redeploy

Add a `Proofreader` agent running in parallel with `write` and `review`, feeding the same `approve` fan-in. Update `resources` and the `approve` node's edges, then redeploy; naturali engine diffs the template against the stack and applies only the changes. See [Formations — Update a formation](/docs/modules/formations#update-a-formation).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
UPDATED_TEMPLATE=$(printf '%s' "$TEMPLATE" | jq '
  .resources.Proofreader = {
    "type": "agent",
    "properties": {
      "name": "Proofreader",
      "ai_provider_id": { "ref": "Provider" },
      "instructions": "You are a proofreader. Given research notes, list any factual claims that need a citation. Never ask follow-up questions.",
      "max_steps": 3
    }
  } |
  .resources.ContentSquad.properties.nodes += [{
    "id": "proofread",
    "type": "agent",
    "agent_id": { "ref": "Proofreader" },
    "input_mapping": { "prompt": { "var": "research" } },
    "state_mapping":{"state.citationNotes":{"var":"output.content"}}
  }] |
  .resources.ContentSquad.properties.edges += [
    { "from": "research", "to": "proofread" },
    { "from": "proofread", "to": "approve", "activation_group": "join", "activation_condition": "all" }
  ]
')

naturali-engine plan-formation --formation-id "$FORMATION_ID" --template "$UPDATED_TEMPLATE" | jq '.'

naturali-engine update-formation \
  --formation-id "$FORMATION_ID" \
  --template "$UPDATED_TEMPLATE" | jq '{id, status}'
```

Expected plan — one new resource, one updated resource:

```json
[
  { "action": "create", "logical_id": "Proofreader", "type": "agent" },
  { "action": "update", "logical_id": "ContentSquad", "type": "orchestration" }
]
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const updatedTemplate = JSON.parse(JSON.stringify(template));
updatedTemplate.resources.Proofreader = {
  type: 'agent',
  properties: {
    name: 'Proofreader',
    ai_provider_id: { ref: 'Provider' },
    instructions:
      'You are a proofreader. Given research notes, list any factual claims that need a citation. Never ask follow-up questions.',
    max_steps: 3,
  },
};
updatedTemplate.resources.ContentSquad.properties.nodes.push({
  id: 'proofread',
  type: 'agent',
  agent_id: { ref: 'Proofreader' },
  input_mapping: { prompt: { var: 'research' } },
  state_mapping: { 'state.citationNotes': { var: 'output.content' } },
});
updatedTemplate.resources.ContentSquad.properties.edges.push(
  { from: 'research', to: 'proofread' },
  { from: 'proofread', to: 'approve', activation_group: 'join', activation_condition: 'all' }
);

const { data: updated } = await authClient.formations.updateFormation({
  path: { formation_id: FORMATION_ID },
  body: { template: updatedTemplate },
});
console.log('Status:', updated.status);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
UPDATED_TEMPLATE=$(printf '%s' "$TEMPLATE" | jq '
  .resources.Proofreader = {
    "type": "agent",
    "properties": {
      "name": "Proofreader",
      "ai_provider_id": { "ref": "Provider" },
      "instructions": "You are a proofreader. Given research notes, list any factual claims that need a citation. Never ask follow-up questions.",
      "max_steps": 3
    }
  } |
  .resources.ContentSquad.properties.nodes += [{
    "id": "proofread",
    "type": "agent",
    "agent_id": { "ref": "Proofreader" },
    "input_mapping": { "prompt": { "var": "research" } },
    "state_mapping":{"state.citationNotes":{"var":"output.content"}}
  }] |
  .resources.ContentSquad.properties.edges += [
    { "from": "research", "to": "proofread" },
    { "from": "proofread", "to": "approve", "activation_group": "join", "activation_condition": "all" }
  ]
')

curl -s -X PUT "$NATURALI_ENGINE_URL/api/v1/formations/$FORMATION_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"template\": $UPDATED_TEMPLATE}" | jq '{id, status}'
```

</TabItem>
</Tabs>

---

## Step 10 — Tear down

Deleting a formation removes managed resources in reverse dependency order, except resources the platform guards. Each agent now has generation history, so the delete fails `409 FORMATION_DELETE_FAILED` with the blocking agents in `error.meta.failures` and the stack stays `delete_failed`. See [Formations — Resource Lifecycle](/docs/modules/formations#resource-lifecycle).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
# → expect-fail
naturali-engine delete-formation --formation-id "$FORMATION_ID"

naturali-engine get-formation --formation-id "$FORMATION_ID" | jq '{id, status}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
try {
  await authClient.formations.deleteFormation({
    path: { formation_id: FORMATION_ID },
  });
} catch (error) {
  // 409 FORMATION_DELETE_FAILED — meta.failures names each blocking agent.
  console.log('blocked by:', error);
}
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X DELETE "$NATURALI_ENGINE_URL/api/v1/formations/$FORMATION_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '.error.meta.failures'
```

</TabItem>
</Tabs>

To finish, discard each agent's history explicitly
(`naturali-engine delete-agent --agent-id "$AGENT_ID" --force true`) and delete the formation
again, or declare the agents with `deletion_policy: retain`.

---

## Next steps

- [Formations](/docs/modules/formations)
- [Orchestrations](/docs/modules/orchestrations)
