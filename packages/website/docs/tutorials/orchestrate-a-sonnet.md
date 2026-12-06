---
description: "Build a sequential multi-agent pipeline with the Orchestrations module — four agents compose a sonnet stanza by stanza, invoked directly from the graph."
keywords:
  - AI agent orchestration
  - sequential agent pipeline
  - orchestration DAG
  - multi-step AI workflow
sidebar_position: 10
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Orchestrate a Sonnet

A poem pipeline with the [Orchestrations](/docs/modules/orchestrations#examples) module. Unlike [Multi-Agent Sonnet with Nested Agent Calls](/docs/tutorials/multi-agent-orchestration), agents do not call one another: the graph invokes each agent directly, stores outputs in typed state, assembles the poem, and persists it through a builtin tool.

You will:

1. Create a project, an AI provider, and a shared [document](/docs/modules/documents#examples) for the poem.
2. Create one fixed builtin tool that writes the finished poem to that document.
3. Create five specialized [agents](/docs/modules/agents#examples): one for the title and four for the sonnet sections.
4. Define an [orchestration](/docs/modules/orchestrations#examples) whose `agent` nodes call those agents in sequence.
5. Run the orchestration with a theme and inspect both the persisted document and the run state.

## Prerequisites

- naturali engine running locally at `http://localhost:5047` ([Quick Start](/docs/getting-started)).
- [Key Concepts](/docs/getting-started/concepts) if new to naturali engine.
- [CLI](/docs/cli) or [SDK](/docs/sdk) set up.
- [Configuration](/docs/self-hosting/configuration) for production hardening.
- [Ollama](https://ollama.com) running locally with a chat model. For xAI, OpenAI, Anthropic, or Amazon Bedrock, see [Connect Third-Party LLMs](/docs/tutorials/connect-third-party-llms).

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
export NATURALI_ENGINE_URL=http://localhost:5047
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
ADMIN_TOKEN=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/users/login" \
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
PROJECT_ID=$(naturali-engine create-project --name "Orchestrated Sonnet" | jq -r '.id')
echo "PROJECT_ID: $PROJECT_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: project } = await adminNaturaliEngine.projects.createProject({
  body: { name: 'Orchestrated Sonnet' },
});
const PROJECT_ID = project.id;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
PROJECT_ID=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/projects" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Orchestrated Sonnet"}' | jq -r '.id')
echo "PROJECT_ID: $PROJECT_ID"
```

</TabItem>
</Tabs>

---

## Step 3 — Create an AI provider

Create a local [AI provider](/docs/modules/ai-providers#examples) backed by Ollama.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
AI_PROVIDER_ID=$(naturali-engine create-ai-provider \
  --project-id "$PROJECT_ID" \
  --name "Local Ollama" \
  --provider "ollama" \
  --default-model "qwen2.5:0.5b" | jq -r '.id')
echo "AI_PROVIDER_ID: $AI_PROVIDER_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: aiProvider } = await adminNaturaliEngine.aiProviders.createAiProvider({
  body: {
    project_id: PROJECT_ID,
    name: 'Local Ollama',
    provider: 'ollama',
    default_model: 'qwen2.5:0.5b',
  },
});
const AI_PROVIDER_ID = aiProvider.id;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
AI_PROVIDER_ID=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/ai-providers" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"Local Ollama\",\"provider\":\"ollama\",\"default_model\":\"qwen2.5:0.5b\"}" \
  | jq -r '.id')
echo "AI_PROVIDER_ID: $AI_PROVIDER_ID"
```

</TabItem>
</Tabs>

---

## Step 4 — Create the poem document and a fixed write tool

The poem is persisted in a [document](/docs/modules/documents#examples); a fixed [builtin tool](/docs/modules/tools#builtin) updates it from the orchestration.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
POEM_DOC_ID=$(naturali-engine create-document \
  --project-id "$PROJECT_ID" \
  --content "(empty - orchestration will write the poem)" \
  --path "/poems/orchestrated-sonnet.txt" | jq -r '.id')
echo "POEM_DOC_ID: $POEM_DOC_ID"

WRITE_POEM_TOOL_ID=$(naturali-engine create-tool \
  --project-id "$PROJECT_ID" \
  --name "persist-poem" \
  --type "builtin" \
  --description "Write the completed poem to the shared document" \
  --actions '["update-document"]' \
  --preset-parameters '{"document_id": "'"$POEM_DOC_ID"'"}' | jq -r '.id')
echo "WRITE_POEM_TOOL_ID: $WRITE_POEM_TOOL_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: poemDoc } = await adminNaturaliEngine.documents.createDocument({
  body: {
    project_id: PROJECT_ID,
    content: '(empty - orchestration will write the poem)',
    path: '/poems/orchestrated-sonnet.txt',
  },
});
const POEM_DOC_ID = poemDoc.id;

const { data: writePoemTool } = await adminNaturaliEngine.tools.createTool({
  body: {
    project_id: PROJECT_ID,
    name: 'persist-poem',
    type: 'builtin',
    description: 'Write the completed poem to the shared document',
    actions: ['update-document'],
    preset_parameters: { documentId: POEM_DOC_ID },
  },
});
const WRITE_POEM_TOOL_ID = writePoemTool.id;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
POEM_DOC_ID=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/documents" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"content\":\"(empty - orchestration will write the poem)\",\"path\":\"/poems/orchestrated-sonnet.txt\"}" \
  | jq -r '.id')
echo "POEM_DOC_ID: $POEM_DOC_ID"

WRITE_POEM_TOOL_ID=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/tools" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"persist-poem\",\"type\":\"builtin\",\"description\":\"Write the completed poem to the shared document\",\"actions\":[\"update-document\"],\"preset_parameters\":{\"documentId\":\"$POEM_DOC_ID\"}}" \
  | jq -r '.id')
echo "WRITE_POEM_TOOL_ID: $WRITE_POEM_TOOL_ID"
```

</TabItem>
</Tabs>

---

## Step 5 — Create the title and stanza agents

Five [agents](/docs/modules/agents#examples): one returns the title as JSON, four return a stanza or couplet as JSON.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
TITLE_AGENT_ID=$(naturali-engine create-agent \
  --project-id "$PROJECT_ID" \
  --ai-provider-id "$AI_PROVIDER_ID" \
  --name "Sonnet Title Agent" \
  --instructions 'You receive context lines such as theme: "...". Return ONLY compact JSON matching {"title":"..."}. Create a short poetic sonnet title about the theme. No markdown, no code fences.' \
  --max-steps 1 | jq -r '.id')

STANZA1_AGENT_ID=$(naturali-engine create-agent \
  --project-id "$PROJECT_ID" \
  --ai-provider-id "$AI_PROVIDER_ID" \
  --name "Sonnet Stanza 1 Agent" \
  --instructions 'You receive context lines such as theme, title, and previous stanzas. Return ONLY compact JSON matching {"stanza":"..."}. Write the first quatrain of a sonnet using ABAB rhyme. Exactly 4 lines. Do not repeat previous text.' \
  --max-steps 1 | jq -r '.id')

STANZA2_AGENT_ID=$(naturali-engine create-agent \
  --project-id "$PROJECT_ID" \
  --ai-provider-id "$AI_PROVIDER_ID" \
  --name "Sonnet Stanza 2 Agent" \
  --instructions 'You receive context lines such as theme, title, and previous stanzas. Return ONLY compact JSON matching {"stanza":"..."}. Write the second quatrain of a sonnet using CDCD rhyme. Exactly 4 lines. Do not repeat previous text.' \
  --max-steps 1 | jq -r '.id')

STANZA3_AGENT_ID=$(naturali-engine create-agent \
  --project-id "$PROJECT_ID" \
  --ai-provider-id "$AI_PROVIDER_ID" \
  --name "Sonnet Stanza 3 Agent" \
  --instructions 'You receive context lines such as theme, title, and previous stanzas. Return ONLY compact JSON matching {"stanza":"..."}. Write the third quatrain of a sonnet using EFEF rhyme. Exactly 4 lines. Do not repeat previous text.' \
  --max-steps 1 | jq -r '.id')

STANZA4_AGENT_ID=$(naturali-engine create-agent \
  --project-id "$PROJECT_ID" \
  --ai-provider-id "$AI_PROVIDER_ID" \
  --name "Sonnet Couplet Agent" \
  --instructions 'You receive context lines such as theme, title, and previous stanzas. Return ONLY compact JSON matching {"stanza":"..."}. Write the final couplet of a sonnet using GG rhyme. Exactly 2 lines. Do not repeat previous text.' \
  --max-steps 1 | jq -r '.id')

echo "TITLE_AGENT_ID: $TITLE_AGENT_ID"
echo "STANZA1_AGENT_ID: $STANZA1_AGENT_ID"
echo "STANZA2_AGENT_ID: $STANZA2_AGENT_ID"
echo "STANZA3_AGENT_ID: $STANZA3_AGENT_ID"
echo "STANZA4_AGENT_ID: $STANZA4_AGENT_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: titleAgent } = await adminNaturaliEngine.agents.createAgent({
  body: {
    project_id: PROJECT_ID,
    ai_provider_id: AI_PROVIDER_ID,
    name: 'Sonnet Title Agent',
    instructions:
      'You receive context lines such as theme: "...". Return ONLY compact JSON matching {"title":"..."}. Create a short poetic sonnet title about the theme. No markdown, no code fences.',
    max_steps: 1,
  },
});
const TITLE_AGENT_ID = titleAgent.id;

const stanzaAgentConfigs = [
  {
    name: 'Sonnet Stanza 1 Agent',
    instructions:
      'You receive context lines such as theme, title, and previous stanzas. Return ONLY compact JSON matching {"stanza":"..."}. Write the first quatrain of a sonnet using ABAB rhyme. Exactly 4 lines. Do not repeat previous text.',
  },
  {
    name: 'Sonnet Stanza 2 Agent',
    instructions:
      'You receive context lines such as theme, title, and previous stanzas. Return ONLY compact JSON matching {"stanza":"..."}. Write the second quatrain of a sonnet using CDCD rhyme. Exactly 4 lines. Do not repeat previous text.',
  },
  {
    name: 'Sonnet Stanza 3 Agent',
    instructions:
      'You receive context lines such as theme, title, and previous stanzas. Return ONLY compact JSON matching {"stanza":"..."}. Write the third quatrain of a sonnet using EFEF rhyme. Exactly 4 lines. Do not repeat previous text.',
  },
  {
    name: 'Sonnet Couplet Agent',
    instructions:
      'You receive context lines such as theme, title, and previous stanzas. Return ONLY compact JSON matching {"stanza":"..."}. Write the final couplet of a sonnet using GG rhyme. Exactly 2 lines. Do not repeat previous text.',
  },
];

const stanzaAgentIds: string[] = [];
for (const config of stanzaAgentConfigs) {
  const { data: agent } = await adminNaturaliEngine.agents.createAgent({
    body: {
      project_id: PROJECT_ID,
      ai_provider_id: AI_PROVIDER_ID,
      name: config.name,
      instructions: config.instructions,
      max_steps: 1,
    },
  });
  stanzaAgentIds.push(agent.id);
}

const [STANZA1_AGENT_ID, STANZA2_AGENT_ID, STANZA3_AGENT_ID, STANZA4_AGENT_ID] =
  stanzaAgentIds;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
TITLE_AGENT_ID=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/agents" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"ai_provider_id\":\"$AI_PROVIDER_ID\",\"name\":\"Sonnet Title Agent\",\"instructions\":\"You receive context lines such as theme: \\\"...\\\". Return ONLY compact JSON matching {\\\"title\\\":\\\"...\\\"}. Create a short poetic sonnet title about the theme. No markdown, no code fences.\",\"max_steps\":1}" \
  | jq -r '.id')

STANZA1_AGENT_ID=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/agents" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"ai_provider_id\":\"$AI_PROVIDER_ID\",\"name\":\"Sonnet Stanza 1 Agent\",\"instructions\":\"You receive context lines such as theme, title, and previous stanzas. Return ONLY compact JSON matching {\\\"stanza\\\":\\\"...\\\"}. Write the first quatrain of a sonnet using ABAB rhyme. Exactly 4 lines. Do not repeat previous text.\",\"max_steps\":1}" \
  | jq -r '.id')

STANZA2_AGENT_ID=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/agents" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"ai_provider_id\":\"$AI_PROVIDER_ID\",\"name\":\"Sonnet Stanza 2 Agent\",\"instructions\":\"You receive context lines such as theme, title, and previous stanzas. Return ONLY compact JSON matching {\\\"stanza\\\":\\\"...\\\"}. Write the second quatrain of a sonnet using CDCD rhyme. Exactly 4 lines. Do not repeat previous text.\",\"max_steps\":1}" \
  | jq -r '.id')

STANZA3_AGENT_ID=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/agents" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"ai_provider_id\":\"$AI_PROVIDER_ID\",\"name\":\"Sonnet Stanza 3 Agent\",\"instructions\":\"You receive context lines such as theme, title, and previous stanzas. Return ONLY compact JSON matching {\\\"stanza\\\":\\\"...\\\"}. Write the third quatrain of a sonnet using EFEF rhyme. Exactly 4 lines. Do not repeat previous text.\",\"max_steps\":1}" \
  | jq -r '.id')

STANZA4_AGENT_ID=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/agents" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"ai_provider_id\":\"$AI_PROVIDER_ID\",\"name\":\"Sonnet Couplet Agent\",\"instructions\":\"You receive context lines such as theme, title, and previous stanzas. Return ONLY compact JSON matching {\\\"stanza\\\":\\\"...\\\"}. Write the final couplet of a sonnet using GG rhyme. Exactly 2 lines. Do not repeat previous text.\",\"max_steps\":1}" \
  | jq -r '.id')

echo "TITLE_AGENT_ID: $TITLE_AGENT_ID"
echo "STANZA1_AGENT_ID: $STANZA1_AGENT_ID"
echo "STANZA2_AGENT_ID: $STANZA2_AGENT_ID"
echo "STANZA3_AGENT_ID: $STANZA3_AGENT_ID"
echo "STANZA4_AGENT_ID: $STANZA4_AGENT_ID"
```

</TabItem>
</Tabs>

---

## Step 6 — Create the orchestration graph

The [orchestration](/docs/modules/orchestrations#examples) stores each agent result in state, assembles the poem with a `transform` node, writes it with a `tool` node, and exposes it through a terminal `return-poem` node.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
ORCH_NODES='[
  {
    "id": "generate-title",
    "type": "agent",
    "agent_id": "'"$TITLE_AGENT_ID"'",
    "input_mapping": {"theme": {"var": "input.theme"}},
    "output_schema": {"type": "object", "required": ["title"], "properties": {"title": {"type": "string"}}},
    "state_mapping":{"state.title":{"var":"output.object.title"}}
  },
  {
    "id": "generate-stanza-1",
    "type": "agent",
    "agent_id": "'"$STANZA1_AGENT_ID"'",
    "input_mapping": {"theme": {"var": "input.theme"}, "title": {"var": "title"}},
    "output_schema": {"type": "object", "required": ["stanza"], "properties": {"stanza": {"type": "string"}}},
    "state_mapping":{"state.stanza1":{"var":"output.object.stanza"}}
  },
  {
    "id": "generate-stanza-2",
    "type": "agent",
    "agent_id": "'"$STANZA2_AGENT_ID"'",
    "input_mapping": {"theme": {"var": "input.theme"}, "title": {"var": "title"}, "stanza1": {"var": "stanza1"}},
    "output_schema": {"type": "object", "required": ["stanza"], "properties": {"stanza": {"type": "string"}}},
    "state_mapping":{"state.stanza2":{"var":"output.object.stanza"}}
  },
  {
    "id": "generate-stanza-3",
    "type": "agent",
    "agent_id": "'"$STANZA3_AGENT_ID"'",
    "input_mapping": {"theme": {"var": "input.theme"}, "title": {"var": "title"}, "stanza1": {"var": "stanza1"}, "stanza2": {"var": "stanza2"}},
    "output_schema": {"type": "object", "required": ["stanza"], "properties": {"stanza": {"type": "string"}}},
    "state_mapping":{"state.stanza3":{"var":"output.object.stanza"}}
  },
  {
    "id": "generate-stanza-4",
    "type": "agent",
    "agent_id": "'"$STANZA4_AGENT_ID"'",
    "input_mapping": {"theme": {"var": "input.theme"}, "title": {"var": "title"}, "stanza1": {"var": "stanza1"}, "stanza2": {"var": "stanza2"}, "stanza3": {"var": "stanza3"}},
    "output_schema": {"type": "object", "required": ["stanza"], "properties": {"stanza": {"type": "string"}}},
    "state_mapping":{"state.stanza4":{"var":"output.object.stanza"}}
  },
  {
    "id": "assemble-poem",
    "type": "transform",
    "expression": {"cat": [{"var": "title"}, "\n\n", {"var": "stanza1"}, "\n\n", {"var": "stanza2"}, "\n\n", {"var": "stanza3"}, "\n\n", {"var": "stanza4"}]},
    "state_mapping":{"state.poem":{"var":"output.result"}}
  },
  {
    "id": "persist-poem",
    "type": "tool",
    "tool_id": "'"$WRITE_POEM_TOOL_ID"'",
    "operation_id": "update-document",
    "input_mapping": {"content": {"var": "poem"}}
  },
  {
    "id": "return-poem",
    "type": "transform",
    "expression": {"var": "poem"}
  }
]'

ORCH_EDGES='[
  {"from": "generate-title", "to": "generate-stanza-1"},
  {"from": "generate-stanza-1", "to": "generate-stanza-2"},
  {"from": "generate-stanza-2", "to": "generate-stanza-3"},
  {"from": "generate-stanza-3", "to": "generate-stanza-4"},
  {"from": "generate-stanza-4", "to": "assemble-poem"},
  {"from": "assemble-poem", "to": "persist-poem"},
  {"from": "assemble-poem", "to": "return-poem"}
]'

ORCHESTRATION_ID=$(naturali-engine create-orchestration \
  --project-id "$PROJECT_ID" \
  --name "Direct Sonnet Orchestration" \
  --description "Direct agent-node sonnet pipeline" \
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
      name: 'Direct Sonnet Orchestration',
      description: 'Direct agent-node sonnet pipeline',
      nodes: [
        {
          id: 'generate-title',
          type: 'agent',
          agent_id: TITLE_AGENT_ID,
          input_mapping: { theme: { var: 'input.theme' } },
          output_schema: {
            type: 'object',
            required: ['title'],
            properties: { title: { type: 'string' } },
          },
          state_mapping: { 'state.title': { var: 'output.object.title' } },
        },
        {
          id: 'generate-stanza-1',
          type: 'agent',
          agent_id: STANZA1_AGENT_ID,
          input_mapping: { theme: { var: 'input.theme' }, title: { var: 'title' } },
          output_schema: {
            type: 'object',
            required: ['stanza'],
            properties: { stanza: { type: 'string' } },
          },
          state_mapping: { 'state.stanza1': { var: 'output.object.stanza' } },
        },
        {
          id: 'generate-stanza-2',
          type: 'agent',
          agent_id: STANZA2_AGENT_ID,
          input_mapping: {
            theme: { var: 'input.theme' },
            title: { var: 'title' },
            stanza1: { var: 'stanza1' },
          },
          output_schema: {
            type: 'object',
            required: ['stanza'],
            properties: { stanza: { type: 'string' } },
          },
          state_mapping: { 'state.stanza2': { var: 'output.object.stanza' } },
        },
        {
          id: 'generate-stanza-3',
          type: 'agent',
          agent_id: STANZA3_AGENT_ID,
          input_mapping: {
            theme: { var: 'input.theme' },
            title: { var: 'title' },
            stanza1: { var: 'stanza1' },
            stanza2: { var: 'stanza2' },
          },
          output_schema: {
            type: 'object',
            required: ['stanza'],
            properties: { stanza: { type: 'string' } },
          },
          state_mapping: { 'state.stanza3': { var: 'output.object.stanza' } },
        },
        {
          id: 'generate-stanza-4',
          type: 'agent',
          agent_id: STANZA4_AGENT_ID,
          input_mapping: {
            theme: { var: 'input.theme' },
            title: { var: 'title' },
            stanza1: { var: 'stanza1' },
            stanza2: { var: 'stanza2' },
            stanza3: { var: 'stanza3' },
          },
          output_schema: {
            type: 'object',
            required: ['stanza'],
            properties: { stanza: { type: 'string' } },
          },
          state_mapping: { 'state.stanza4': { var: 'output.object.stanza' } },
        },
        {
          id: 'assemble-poem',
          type: 'transform',
          expression: {
            cat: [
              { var: 'title' },
              '\n\n',
              { var: 'stanza1' },
              '\n\n',
              { var: 'stanza2' },
              '\n\n',
              { var: 'stanza3' },
              '\n\n',
              { var: 'stanza4' },
            ],
          },
          state_mapping: { 'state.poem': { var: 'output.result' } },
        },
        {
          id: 'persist-poem',
          type: 'tool',
          tool_id: WRITE_POEM_TOOL_ID,
          operation_id: 'update-document',
          input_mapping: { content: { var: 'poem' } },
        },
        {
          id: 'return-poem',
          type: 'transform',
          expression: { var: 'poem' },
        },
      ],
      edges: [
        { from: 'generate-title', to: 'generate-stanza-1' },
        { from: 'generate-stanza-1', to: 'generate-stanza-2' },
        { from: 'generate-stanza-2', to: 'generate-stanza-3' },
        { from: 'generate-stanza-3', to: 'generate-stanza-4' },
        { from: 'generate-stanza-4', to: 'assemble-poem' },
        { from: 'assemble-poem', to: 'persist-poem' },
        { from: 'assemble-poem', to: 'return-poem' },
      ],
    },
  });
const ORCHESTRATION_ID = orchestration.id;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
CREATE_ORCHESTRATION_RESP=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/orchestrations" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"Direct Sonnet Orchestration\",\"description\":\"Direct agent-node sonnet pipeline\",\"nodes\":[{\"id\":\"generate-title\",\"type\":\"agent\",\"agent_id\":\"$TITLE_AGENT_ID\",\"input_mapping\":{\"theme\":{\"var\": \"input.theme\"}},\"output_schema\":{\"type\":\"object\",\"required\":[\"title\"],\"properties\":{\"title\":{\"type\":\"string\"}}},\"state_mapping\":{\"state.title\":{\"var\":\"output.object.title\"}}},{\"id\":\"generate-stanza-1\",\"type\":\"agent\",\"agent_id\":\"$STANZA1_AGENT_ID\",\"input_mapping\":{\"theme\":{\"var\": \"input.theme\"},\"title\":{\"var\": \"title\"}},\"output_schema\":{\"type\":\"object\",\"required\":[\"stanza\"],\"properties\":{\"stanza\":{\"type\":\"string\"}}},\"state_mapping\":{\"state.stanza1\":{\"var\":\"output.object.stanza\"}}},{\"id\":\"generate-stanza-2\",\"type\":\"agent\",\"agent_id\":\"$STANZA2_AGENT_ID\",\"input_mapping\":{\"theme\":{\"var\": \"input.theme\"},\"title\":{\"var\": \"title\"},\"stanza1\":{\"var\": \"stanza1\"}},\"output_schema\":{\"type\":\"object\",\"required\":[\"stanza\"],\"properties\":{\"stanza\":{\"type\":\"string\"}}},\"state_mapping\":{\"state.stanza2\":{\"var\":\"output.object.stanza\"}}},{\"id\":\"generate-stanza-3\",\"type\":\"agent\",\"agent_id\":\"$STANZA3_AGENT_ID\",\"input_mapping\":{\"theme\":{\"var\": \"input.theme\"},\"title\":{\"var\": \"title\"},\"stanza1\":{\"var\": \"stanza1\"},\"stanza2\":{\"var\": \"stanza2\"}},\"output_schema\":{\"type\":\"object\",\"required\":[\"stanza\"],\"properties\":{\"stanza\":{\"type\":\"string\"}}},\"state_mapping\":{\"state.stanza3\":{\"var\":\"output.object.stanza\"}}},{\"id\":\"generate-stanza-4\",\"type\":\"agent\",\"agent_id\":\"$STANZA4_AGENT_ID\",\"input_mapping\":{\"theme\":{\"var\": \"input.theme\"},\"title\":{\"var\": \"title\"},\"stanza1\":{\"var\": \"stanza1\"},\"stanza2\":{\"var\": \"stanza2\"},\"stanza3\":{\"var\": \"stanza3\"}},\"output_schema\":{\"type\":\"object\",\"required\":[\"stanza\"],\"properties\":{\"stanza\":{\"type\":\"string\"}}},\"state_mapping\":{\"state.stanza4\":{\"var\":\"output.object.stanza\"}}},{\"id\":\"assemble-poem\",\"type\":\"transform\",\"expression\":{\"cat\":[{\"var\":\"title\"},\"\\n\\n\",{\"var\":\"stanza1\"},\"\\n\\n\",{\"var\":\"stanza2\"},\"\\n\\n\",{\"var\":\"stanza3\"},\"\\n\\n\",{\"var\":\"stanza4\"}]},\"state_mapping\":{\"state.poem\":{\"var\":\"output.result\"}}},{\"id\":\"persist-poem\",\"type\":\"tool\",\"tool_id\":\"$WRITE_POEM_TOOL_ID\",\"operation_id\":\"update-document\",\"input_mapping\":{\"content\":{\"var\": \"poem\"}}},{\"id\":\"return-poem\",\"type\":\"transform\",\"expression\":{\"var\":\"poem\"}}],\"edges\":[{\"from\":\"generate-title\",\"to\":\"generate-stanza-1\"},{\"from\":\"generate-stanza-1\",\"to\":\"generate-stanza-2\"},{\"from\":\"generate-stanza-2\",\"to\":\"generate-stanza-3\"},{\"from\":\"generate-stanza-3\",\"to\":\"generate-stanza-4\"},{\"from\":\"generate-stanza-4\",\"to\":\"assemble-poem\"},{\"from\":\"assemble-poem\",\"to\":\"persist-poem\"},{\"from\":\"assemble-poem\",\"to\":\"return-poem\"}]}" )

ORCHESTRATION_ID=$(printf '%s\n' "$CREATE_ORCHESTRATION_RESP" | jq -r '.id')
echo "ORCHESTRATION_ID: $ORCHESTRATION_ID"
```

</TabItem>
</Tabs>

---

## Step 7 — Start a run

Run the [orchestration](/docs/modules/orchestrations#examples) with a theme. The output includes both terminal nodes: the document update and the poem text.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
RUN=$(naturali-engine start-orchestration-run \
  --orchestration-id "$ORCHESTRATION_ID" \
  --input '{"theme":"artificial intelligence"}')

printf '%s\n' "$RUN" | jq '{status, trace_id, output}'
RUN_ID=$(printf '%s\n' "$RUN" | jq -r '.id')

echo "\nFinal poem returned by the orchestration:\n"
printf '%s\n' "$RUN" | jq -r '.output["return-poem"].result'
echo "\nRUN_ID: $RUN_ID"
```

Expected status output:

```json
{
  "status": "completed",
  "trace_id": "trace_example",
  "output": {
    "persist-poem": {
      "id": "doc_example"
    },
    "return-poem": {
      "result": "... poem text ..."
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
    input: { theme: 'artificial intelligence' },
  },
});

console.log('Status:', run.status);
console.log('Trace ID:', run.trace_id);
console.log('Final poem:\n', run.output?.['return-poem']?.result);
const RUN_ID = run.id;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
RUN=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/orchestration-runs" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"orchestration_id\":\"$ORCHESTRATION_ID\",\"input\":{\"theme\":\"artificial intelligence\"}}")

printf '%s\n' "$RUN" | jq '{status, trace_id, output}'
RUN_ID=$(printf '%s\n' "$RUN" | jq -r '.id')
printf '%s\n' "$RUN" | jq -r '.output["return-poem"].result'
echo "RUN_ID: $RUN_ID"
```

</TabItem>
</Tabs>

---

## Step 8 — Read the persisted poem document

The [document](/docs/modules/documents#examples) holds the poem written by the `persist-poem` tool node.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine get-document --document-id "$POEM_DOC_ID" | jq -r '.content'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: poem } = await adminNaturaliEngine.documents.getDocument({
  path: { document_id: POEM_DOC_ID },
});
console.log(poem.content);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s "$NATURALI_ENGINE_URL/api/v1/documents/$POEM_DOC_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq -r '.content'
```

</TabItem>
</Tabs>

---

## Step 9 — Inspect the run state

`get-orchestration-run` exposes the accumulated [orchestration](/docs/modules/orchestrations#examples) state, every intermediate field included, unlike the nested-agent tutorial.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine get-orchestration-run \
  --orchestration-run-id "$RUN_ID" | jq '{status, state, output}'
```

Key fields:

- `state.title`
- `state.stanza1` through `state.stanza4`
- `state.poem`
- `output["return-poem"].result`

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: runState } = await adminNaturaliEngine.orchestrations.getOrchestrationRun({
  path: { orchestration_run_id: RUN_ID },
});
console.log(JSON.stringify(runState.state, null, 2));
console.log(runState.output?.['return-poem']?.result);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s "$NATURALI_ENGINE_URL/api/v1/orchestration-runs/$RUN_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '{status, state, output}'
```

</TabItem>
</Tabs>

---

## How It Works

- `agent` nodes call the five agents; `state_mapping` writes each result into state (`state.title`, `state.stanza1`, …).
- `transform` assembles the poem with JSON Logic; `tool` persists it with a fixed `documentId`; `return-poem` exposes it in the run output.
- Routing, sequencing and state live in the [Orchestrations](/docs/modules/orchestrations#examples) engine, not in an orchestrator agent as in [Multi-Agent Sonnet with Nested Agent Calls](/docs/tutorials/multi-agent-orchestration).
