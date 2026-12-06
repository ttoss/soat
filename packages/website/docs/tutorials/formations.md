---
description: "Deploy a multi-agent orchestration pipeline with a single Agent Formation template instead of many ordered API calls."
keywords:
  - infrastructure as code
  - declarative agent deployment
  - agent formation
  - multi-agent template
  - stack deployment
sidebar_position: 16
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Deploy a Multi-Agent App with Agent Formation

Deploy the pipeline from [Multi-Agent Sonnet with Nested Agent Calls](/docs/tutorials/multi-agent-orchestration) (an orchestrator delegating stanzas to four sub-agents) with a single [Agent Formation](/docs/modules/formations#key-concepts) template: write a template for all 14 resources, validate and preview it, deploy, run the orchestrator, update, and delete.

## Prerequisites

- naturali engine running locally at `http://localhost:5047` ([Quick Start](/docs/getting-started)); [Key Concepts](/docs/getting-started/concepts); [Configuration](/docs/self-hosting/configuration).
- [Multi-Agent Sonnet with Nested Agent Calls](/docs/tutorials/multi-agent-orchestration) for the same pipeline built step by step.
- [CLI](/docs/cli) or [SDK](/docs/sdk).
- [Ollama](https://ollama.com) with `qwen2.5:0.5b` pulled (`ollama pull qwen2.5:0.5b`).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
export NATURALI_ENGINE_BASE_URL=http://localhost:5047
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { createConfig, NaturaliEngineClient } from '@naturali/engine-sdk';

const config = createConfig({
  baseUrl: 'http://localhost:5047',
  auth: '',
});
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
const { data: session } = await adminNaturaliEngine.users.loginUser({
  body: { username: 'admin', password: 'Admin1234!' },
});
const ADMIN_TOKEN = session.token;
const authConfig = createConfig({
  baseUrl: 'http://localhost:5047',
  auth: ADMIN_TOKEN,
});
const authClient = new NaturaliEngineClient(authConfig);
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
PROJECT_ID=$(naturali-engine create-project --name 'Sonnet Workshop' | jq -r '.id')
echo "PROJECT_ID: $PROJECT_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: project } = await authClient.projects.createProject({
  body: { name: 'Sonnet Workshop' },
});
const PROJECT_ID = project.id;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
PROJECT_ID=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/projects" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Sonnet Workshop"}' | jq -r '.id')
echo "PROJECT_ID: $PROJECT_ID"
```

</TabItem>
</Tabs>

---

## Step 3 — Write the formation template

A [formation template](/docs/modules/formations#key-concepts) is a JSON object with a `resources` map and an optional `outputs` map. This one declares 14 resources: an Ollama provider, a shared poem document, read/write tools, four stanza agents, five orchestrator tools, and the orchestrator. `{ "ref": "logicalId" }` expressions resolve in dependency order, wiring `tool_bindings[].tool_id`, `ai_provider_id`, and nested `preset_parameters.agentId`. For xAI, OpenAI, Anthropic, or Amazon Bedrock instead of Ollama, see [Connect Third-Party LLMs](/docs/tutorials/connect-third-party-llms).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
cat > formation.json << 'EOF'
{
  "resources": {
    "provider": {
      "type": "ai_provider",
      "properties": {
        "name": "Sonnet Ollama",
        "provider": "ollama",
        "default_model": "qwen2.5:0.5b"
      }
    },
    "poemDoc": {
      "type": "document",
      "properties": {
        "content": "(empty - will be overwritten by stanza agents)",
        "path": "/poems/sonnet.txt"
      }
    },
    "poemReadTool": {
      "type": "tool",
      "properties": {
        "name": "poem-read",
        "type": "builtin",
        "description": "Read the shared poem document",
        "actions": ["get-document"],
        "preset_parameters": { "document_id": { "ref": "poemDoc" } }
      }
    },
    "poemWriteTool": {
      "type": "tool",
      "properties": {
        "name": "poem-write",
        "type": "builtin",
        "description": "Update the shared poem document",
        "actions": ["update-document"],
        "preset_parameters": { "document_id": { "ref": "poemDoc" } }
      }
    },
    "stanza1Agent": {
      "type": "agent",
      "properties": {
        "name": "Stanza 1 - First Quatrain",
        "ai_provider_id": { "ref": "provider" },
        "instructions": "You are deterministic stanza worker 1. Do exactly two tool calls: first poem-read, then poem-write. Never ask follow-up questions. Write the poem title on the first line, add a blank line, then write the FIRST quatrain (4 lines) using ABAB. In poem-write, set content to the full poem-so-far including your stanza.",
        "tool_bindings": [{ "tool_id": { "ref": "poemReadTool" } }, { "tool_id": { "ref": "poemWriteTool" } }],
        "step_rules": [
          { "step": 1, "tool_choice": { "type": "tool", "tool_name": "poem-read_get-document" } },
          { "step": 2, "tool_choice": { "type": "tool", "tool_name": "poem-write_update-document" } }
        ],
        "stop_conditions": [{ "type": "has_tool_call", "tool_name": "poem-write_update-document" }],
        "max_steps": 5
      }
    },
    "stanza2Agent": {
      "type": "agent",
      "properties": {
        "name": "Stanza 2 - Second Quatrain",
        "ai_provider_id": { "ref": "provider" },
        "instructions": "You are deterministic stanza worker 2. Do exactly two tool calls: first poem-read, then poem-write. Never ask follow-up questions. Write the SECOND quatrain (4 lines) using CDCD. In poem-write, set content to the full poem-so-far including your stanza.",
        "tool_bindings": [{ "tool_id": { "ref": "poemReadTool" } }, { "tool_id": { "ref": "poemWriteTool" } }],
        "step_rules": [
          { "step": 1, "tool_choice": { "type": "tool", "tool_name": "poem-read_get-document" } },
          { "step": 2, "tool_choice": { "type": "tool", "tool_name": "poem-write_update-document" } }
        ],
        "stop_conditions": [{ "type": "has_tool_call", "tool_name": "poem-write_update-document" }],
        "max_steps": 5
      }
    },
    "stanza3Agent": {
      "type": "agent",
      "properties": {
        "name": "Stanza 3 - Third Quatrain",
        "ai_provider_id": { "ref": "provider" },
        "instructions": "You are deterministic stanza worker 3. Do exactly two tool calls: first poem-read, then poem-write. Never ask follow-up questions. Write the THIRD quatrain (4 lines) using EFEF. In poem-write, set content to the full poem-so-far including your stanza.",
        "tool_bindings": [{ "tool_id": { "ref": "poemReadTool" } }, { "tool_id": { "ref": "poemWriteTool" } }],
        "step_rules": [
          { "step": 1, "tool_choice": { "type": "tool", "tool_name": "poem-read_get-document" } },
          { "step": 2, "tool_choice": { "type": "tool", "tool_name": "poem-write_update-document" } }
        ],
        "stop_conditions": [{ "type": "has_tool_call", "tool_name": "poem-write_update-document" }],
        "max_steps": 5
      }
    },
    "stanza4Agent": {
      "type": "agent",
      "properties": {
        "name": "Stanza 4 - Final Couplet",
        "ai_provider_id": { "ref": "provider" },
        "instructions": "You are deterministic stanza worker 4. Do exactly two tool calls: first poem-read, then poem-write. Never ask follow-up questions. Write the FINAL couplet (2 lines) using GG. In poem-write, set content to the full poem-so-far including your couplet.",
        "tool_bindings": [{ "tool_id": { "ref": "poemReadTool" } }, { "tool_id": { "ref": "poemWriteTool" } }],
        "step_rules": [
          { "step": 1, "tool_choice": { "type": "tool", "tool_name": "poem-read_get-document" } },
          { "step": 2, "tool_choice": { "type": "tool", "tool_name": "poem-write_update-document" } }
        ],
        "stop_conditions": [{ "type": "has_tool_call", "tool_name": "poem-write_update-document" }],
        "max_steps": 5
      }
    },
    "callStanza1Tool": {
      "type": "tool",
      "properties": {
        "name": "call-stanza-1",
        "type": "builtin",
        "description": "Call stanza 1 agent",
        "actions": ["create-agent-generation"],
        "preset_parameters": {
          "agent_id": { "ref": "stanza1Agent" },
          "messages": [{ "role": "user", "content": "Theme: artificial intelligence. Write stanza 1 with title + first quatrain." }]
        }
      }
    },
    "callStanza2Tool": {
      "type": "tool",
      "properties": {
        "name": "call-stanza-2",
        "type": "builtin",
        "description": "Call stanza 2 agent",
        "actions": ["create-agent-generation"],
        "preset_parameters": {
          "agent_id": { "ref": "stanza2Agent" },
          "messages": [{ "role": "user", "content": "Theme: artificial intelligence. Write stanza 2 (second quatrain)." }]
        }
      }
    },
    "callStanza3Tool": {
      "type": "tool",
      "properties": {
        "name": "call-stanza-3",
        "type": "builtin",
        "description": "Call stanza 3 agent",
        "actions": ["create-agent-generation"],
        "preset_parameters": {
          "agent_id": { "ref": "stanza3Agent" },
          "messages": [{ "role": "user", "content": "Theme: artificial intelligence. Write stanza 3 (third quatrain)." }]
        }
      }
    },
    "callStanza4Tool": {
      "type": "tool",
      "properties": {
        "name": "call-stanza-4",
        "type": "builtin",
        "description": "Call stanza 4 agent",
        "actions": ["create-agent-generation"],
        "preset_parameters": {
          "agent_id": { "ref": "stanza4Agent" },
          "messages": [{ "role": "user", "content": "Theme: artificial intelligence. Write stanza 4 (final couplet)." }]
        }
      }
    },
    "readFinalPoemTool": {
      "type": "tool",
      "properties": {
        "name": "read-final-poem",
        "type": "builtin",
        "description": "Read the final poem from the shared document",
        "actions": ["get-document"],
        "preset_parameters": { "document_id": { "ref": "poemDoc" } }
      }
    },
    "orchestrator": {
      "type": "agent",
      "properties": {
        "name": "Sonnet Orchestrator",
        "ai_provider_id": { "ref": "provider" },
        "instructions": "Call tools in this exact order: call-stanza-1, call-stanza-2, call-stanza-3, call-stanza-4, then read-final-poem. Do not ask follow-up questions. Return ONLY the poem text.",
        "tool_bindings": [
          { "tool_id": { "ref": "callStanza1Tool" } },
          { "tool_id": { "ref": "callStanza2Tool" } },
          { "tool_id": { "ref": "callStanza3Tool" } },
          { "tool_id": { "ref": "callStanza4Tool" } },
          { "tool_id": { "ref": "readFinalPoemTool" } }
        ],
        "step_rules": [
          { "step": 1, "tool_choice": { "type": "tool", "tool_name": "call-stanza-1_create-agent-generation" } },
          { "step": 2, "tool_choice": { "type": "tool", "tool_name": "call-stanza-2_create-agent-generation" } },
          { "step": 3, "tool_choice": { "type": "tool", "tool_name": "call-stanza-3_create-agent-generation" } },
          { "step": 4, "tool_choice": { "type": "tool", "tool_name": "call-stanza-4_create-agent-generation" } },
          { "step": 5, "tool_choice": { "type": "tool", "tool_name": "read-final-poem_get-document" } }
        ],
        "max_steps": 6
      }
    }
  },
  "outputs": {
    "orchestrator_id": { "ref": "orchestrator" },
    "poem_doc_id": { "ref": "poemDoc" }
  }
}
EOF
TEMPLATE=$(cat formation.json)
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const template = {
  resources: {
    provider: {
      type: 'ai_provider',
      properties: {
        name: 'Sonnet Ollama',
        provider: 'ollama',
        default_model: 'qwen2.5:0.5b',
      },
    },
    poemDoc: {
      type: 'document',
      properties: {
        content: '(empty - will be overwritten by stanza agents)',
        path: '/poems/sonnet.txt',
      },
    },
    poemReadTool: {
      type: 'tool',
      properties: {
        name: 'poem-read',
        type: 'builtin',
        description: 'Read the shared poem document',
        actions: ['get-document'],
        preset_parameters: { documentId: { ref: 'poemDoc' } },
      },
    },
    poemWriteTool: {
      type: 'tool',
      properties: {
        name: 'poem-write',
        type: 'builtin',
        description: 'Update the shared poem document',
        actions: ['update-document'],
        preset_parameters: { documentId: { ref: 'poemDoc' } },
      },
    },
    stanza1Agent: {
      type: 'agent',
      properties: {
        name: 'Stanza 1 - First Quatrain',
        ai_provider_id: { ref: 'provider' },
        instructions:
          'You are deterministic stanza worker 1. Do exactly two tool calls: first poem-read, then poem-write. Never ask follow-up questions. Write the poem title on the first line, add a blank line, then write the FIRST quatrain (4 lines) using ABAB. In poem-write, set content to the full poem-so-far including your stanza.',
        tool_bindings: [{ tool_id: { ref: 'poemReadTool' } }, { tool_id: { ref: 'poemWriteTool' } }],
        step_rules: [
          {
            step: 1,
            tool_choice: { type: 'tool', tool_name: 'poem-read_get-document' },
          },
          {
            step: 2,
            tool_choice: {
              type: 'tool',
              tool_name: 'poem-write_update-document',
            },
          },
        ],
        stop_conditions: [
          { type: 'has_tool_call', tool_name: 'poem-write_update-document' },
        ],
        max_steps: 5,
      },
    },
    stanza2Agent: {
      type: 'agent',
      properties: {
        name: 'Stanza 2 - Second Quatrain',
        ai_provider_id: { ref: 'provider' },
        instructions:
          'You are deterministic stanza worker 2. Do exactly two tool calls: first poem-read, then poem-write. Never ask follow-up questions. Write the SECOND quatrain (4 lines) using CDCD. In poem-write, set content to the full poem-so-far including your stanza.',
        tool_bindings: [{ tool_id: { ref: 'poemReadTool' } }, { tool_id: { ref: 'poemWriteTool' } }],
        step_rules: [
          {
            step: 1,
            tool_choice: { type: 'tool', tool_name: 'poem-read_get-document' },
          },
          {
            step: 2,
            tool_choice: {
              type: 'tool',
              tool_name: 'poem-write_update-document',
            },
          },
        ],
        stop_conditions: [
          { type: 'has_tool_call', tool_name: 'poem-write_update-document' },
        ],
        max_steps: 5,
      },
    },
    stanza3Agent: {
      type: 'agent',
      properties: {
        name: 'Stanza 3 - Third Quatrain',
        ai_provider_id: { ref: 'provider' },
        instructions:
          'You are deterministic stanza worker 3. Do exactly two tool calls: first poem-read, then poem-write. Never ask follow-up questions. Write the THIRD quatrain (4 lines) using EFEF. In poem-write, set content to the full poem-so-far including your stanza.',
        tool_bindings: [{ tool_id: { ref: 'poemReadTool' } }, { tool_id: { ref: 'poemWriteTool' } }],
        step_rules: [
          {
            step: 1,
            tool_choice: { type: 'tool', tool_name: 'poem-read_get-document' },
          },
          {
            step: 2,
            tool_choice: {
              type: 'tool',
              tool_name: 'poem-write_update-document',
            },
          },
        ],
        stop_conditions: [
          { type: 'has_tool_call', tool_name: 'poem-write_update-document' },
        ],
        max_steps: 5,
      },
    },
    stanza4Agent: {
      type: 'agent',
      properties: {
        name: 'Stanza 4 - Final Couplet',
        ai_provider_id: { ref: 'provider' },
        instructions:
          'You are deterministic stanza worker 4. Do exactly two tool calls: first poem-read, then poem-write. Never ask follow-up questions. Write the FINAL couplet (2 lines) using GG. In poem-write, set content to the full poem-so-far including your couplet.',
        tool_bindings: [{ tool_id: { ref: 'poemReadTool' } }, { tool_id: { ref: 'poemWriteTool' } }],
        step_rules: [
          {
            step: 1,
            tool_choice: { type: 'tool', tool_name: 'poem-read_get-document' },
          },
          {
            step: 2,
            tool_choice: {
              type: 'tool',
              tool_name: 'poem-write_update-document',
            },
          },
        ],
        stop_conditions: [
          { type: 'has_tool_call', tool_name: 'poem-write_update-document' },
        ],
        max_steps: 5,
      },
    },
    callStanza1Tool: {
      type: 'tool',
      properties: {
        name: 'call-stanza-1',
        type: 'builtin',
        description: 'Call stanza 1 agent',
        actions: ['create-agent-generation'],
        preset_parameters: {
          agentId: { ref: 'stanza1Agent' },
          messages: [
            {
              role: 'user',
              content:
                'Theme: artificial intelligence. Write stanza 1 with title + first quatrain.',
            },
          ],
        },
      },
    },
    callStanza2Tool: {
      type: 'tool',
      properties: {
        name: 'call-stanza-2',
        type: 'builtin',
        description: 'Call stanza 2 agent',
        actions: ['create-agent-generation'],
        preset_parameters: {
          agentId: { ref: 'stanza2Agent' },
          messages: [
            {
              role: 'user',
              content:
                'Theme: artificial intelligence. Write stanza 2 (second quatrain).',
            },
          ],
        },
      },
    },
    callStanza3Tool: {
      type: 'tool',
      properties: {
        name: 'call-stanza-3',
        type: 'builtin',
        description: 'Call stanza 3 agent',
        actions: ['create-agent-generation'],
        preset_parameters: {
          agentId: { ref: 'stanza3Agent' },
          messages: [
            {
              role: 'user',
              content:
                'Theme: artificial intelligence. Write stanza 3 (third quatrain).',
            },
          ],
        },
      },
    },
    callStanza4Tool: {
      type: 'tool',
      properties: {
        name: 'call-stanza-4',
        type: 'builtin',
        description: 'Call stanza 4 agent',
        actions: ['create-agent-generation'],
        preset_parameters: {
          agentId: { ref: 'stanza4Agent' },
          messages: [
            {
              role: 'user',
              content:
                'Theme: artificial intelligence. Write stanza 4 (final couplet).',
            },
          ],
        },
      },
    },
    readFinalPoemTool: {
      type: 'tool',
      properties: {
        name: 'read-final-poem',
        type: 'builtin',
        description: 'Read the final poem from the shared document',
        actions: ['get-document'],
        preset_parameters: { documentId: { ref: 'poemDoc' } },
      },
    },
    orchestrator: {
      type: 'agent',
      properties: {
        name: 'Sonnet Orchestrator',
        ai_provider_id: { ref: 'provider' },
        instructions:
          'Call tools in this exact order: call-stanza-1, call-stanza-2, call-stanza-3, call-stanza-4, then read-final-poem. Do not ask follow-up questions. Return ONLY the poem text.',
        tool_bindings: [
          { tool_id: { ref: 'callStanza1Tool' } },
          { tool_id: { ref: 'callStanza2Tool' } },
          { tool_id: { ref: 'callStanza3Tool' } },
          { tool_id: { ref: 'callStanza4Tool' } },
          { tool_id: { ref: 'readFinalPoemTool' } }
        ],
        step_rules: [
          {
            step: 1,
            tool_choice: {
              type: 'tool',
              tool_name: 'call-stanza-1_create-agent-generation',
            },
          },
          {
            step: 2,
            tool_choice: {
              type: 'tool',
              tool_name: 'call-stanza-2_create-agent-generation',
            },
          },
          {
            step: 3,
            tool_choice: {
              type: 'tool',
              tool_name: 'call-stanza-3_create-agent-generation',
            },
          },
          {
            step: 4,
            tool_choice: {
              type: 'tool',
              tool_name: 'call-stanza-4_create-agent-generation',
            },
          },
          {
            step: 5,
            tool_choice: {
              type: 'tool',
              tool_name: 'read-final-poem_get-document',
            },
          },
        ],
        max_steps: 6,
      },
    },
  },
  outputs: {
    orchestrator_id: { ref: 'orchestrator' },
    poem_doc_id: { ref: 'poemDoc' },
  },
};
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
cat > formation.json << 'EOF'
{
  "resources": {
    "provider": {
      "type": "ai_provider",
      "properties": {
        "name": "Sonnet Ollama",
        "provider": "ollama",
        "default_model": "qwen2.5:0.5b"
      }
    },
    "poemDoc": {
      "type": "document",
      "properties": {
        "content": "(empty - will be overwritten by stanza agents)",
        "path": "/poems/sonnet.txt"
      }
    },
    "poemReadTool": {
      "type": "tool",
      "properties": {
        "name": "poem-read",
        "type": "builtin",
        "description": "Read the shared poem document",
        "actions": ["get-document"],
        "preset_parameters": { "document_id": { "ref": "poemDoc" } }
      }
    },
    "poemWriteTool": {
      "type": "tool",
      "properties": {
        "name": "poem-write",
        "type": "builtin",
        "description": "Update the shared poem document",
        "actions": ["update-document"],
        "preset_parameters": { "document_id": { "ref": "poemDoc" } }
      }
    },
    "stanza1Agent": {
      "type": "agent",
      "properties": {
        "name": "Stanza 1 - First Quatrain",
        "ai_provider_id": { "ref": "provider" },
        "instructions": "You are deterministic stanza worker 1. Do exactly two tool calls: first poem-read, then poem-write. Never ask follow-up questions. Write the poem title on the first line, add a blank line, then write the FIRST quatrain (4 lines) using ABAB. In poem-write, set content to the full poem-so-far including your stanza.",
        "tool_bindings": [{ "tool_id": { "ref": "poemReadTool" } }, { "tool_id": { "ref": "poemWriteTool" } }],
        "step_rules": [
          { "step": 1, "tool_choice": { "type": "tool", "tool_name": "poem-read_get-document" } },
          { "step": 2, "tool_choice": { "type": "tool", "tool_name": "poem-write_update-document" } }
        ],
        "stop_conditions": [{ "type": "has_tool_call", "tool_name": "poem-write_update-document" }],
        "max_steps": 5
      }
    },
    "stanza2Agent": {
      "type": "agent",
      "properties": {
        "name": "Stanza 2 - Second Quatrain",
        "ai_provider_id": { "ref": "provider" },
        "instructions": "You are deterministic stanza worker 2. Do exactly two tool calls: first poem-read, then poem-write. Never ask follow-up questions. Write the SECOND quatrain (4 lines) using CDCD. In poem-write, set content to the full poem-so-far including your stanza.",
        "tool_bindings": [{ "tool_id": { "ref": "poemReadTool" } }, { "tool_id": { "ref": "poemWriteTool" } }],
        "step_rules": [
          { "step": 1, "tool_choice": { "type": "tool", "tool_name": "poem-read_get-document" } },
          { "step": 2, "tool_choice": { "type": "tool", "tool_name": "poem-write_update-document" } }
        ],
        "stop_conditions": [{ "type": "has_tool_call", "tool_name": "poem-write_update-document" }],
        "max_steps": 5
      }
    },
    "stanza3Agent": {
      "type": "agent",
      "properties": {
        "name": "Stanza 3 - Third Quatrain",
        "ai_provider_id": { "ref": "provider" },
        "instructions": "You are deterministic stanza worker 3. Do exactly two tool calls: first poem-read, then poem-write. Never ask follow-up questions. Write the THIRD quatrain (4 lines) using EFEF. In poem-write, set content to the full poem-so-far including your stanza.",
        "tool_bindings": [{ "tool_id": { "ref": "poemReadTool" } }, { "tool_id": { "ref": "poemWriteTool" } }],
        "step_rules": [
          { "step": 1, "tool_choice": { "type": "tool", "tool_name": "poem-read_get-document" } },
          { "step": 2, "tool_choice": { "type": "tool", "tool_name": "poem-write_update-document" } }
        ],
        "stop_conditions": [{ "type": "has_tool_call", "tool_name": "poem-write_update-document" }],
        "max_steps": 5
      }
    },
    "stanza4Agent": {
      "type": "agent",
      "properties": {
        "name": "Stanza 4 - Final Couplet",
        "ai_provider_id": { "ref": "provider" },
        "instructions": "You are deterministic stanza worker 4. Do exactly two tool calls: first poem-read, then poem-write. Never ask follow-up questions. Write the FINAL couplet (2 lines) using GG. In poem-write, set content to the full poem-so-far including your couplet.",
        "tool_bindings": [{ "tool_id": { "ref": "poemReadTool" } }, { "tool_id": { "ref": "poemWriteTool" } }],
        "step_rules": [
          { "step": 1, "tool_choice": { "type": "tool", "tool_name": "poem-read_get-document" } },
          { "step": 2, "tool_choice": { "type": "tool", "tool_name": "poem-write_update-document" } }
        ],
        "stop_conditions": [{ "type": "has_tool_call", "tool_name": "poem-write_update-document" }],
        "max_steps": 5
      }
    },
    "callStanza1Tool": {
      "type": "tool",
      "properties": {
        "name": "call-stanza-1",
        "type": "builtin",
        "description": "Call stanza 1 agent",
        "actions": ["create-agent-generation"],
        "preset_parameters": {
          "agent_id": { "ref": "stanza1Agent" },
          "messages": [{ "role": "user", "content": "Theme: artificial intelligence. Write stanza 1 with title + first quatrain." }]
        }
      }
    },
    "callStanza2Tool": {
      "type": "tool",
      "properties": {
        "name": "call-stanza-2",
        "type": "builtin",
        "description": "Call stanza 2 agent",
        "actions": ["create-agent-generation"],
        "preset_parameters": {
          "agent_id": { "ref": "stanza2Agent" },
          "messages": [{ "role": "user", "content": "Theme: artificial intelligence. Write stanza 2 (second quatrain)." }]
        }
      }
    },
    "callStanza3Tool": {
      "type": "tool",
      "properties": {
        "name": "call-stanza-3",
        "type": "builtin",
        "description": "Call stanza 3 agent",
        "actions": ["create-agent-generation"],
        "preset_parameters": {
          "agent_id": { "ref": "stanza3Agent" },
          "messages": [{ "role": "user", "content": "Theme: artificial intelligence. Write stanza 3 (third quatrain)." }]
        }
      }
    },
    "callStanza4Tool": {
      "type": "tool",
      "properties": {
        "name": "call-stanza-4",
        "type": "builtin",
        "description": "Call stanza 4 agent",
        "actions": ["create-agent-generation"],
        "preset_parameters": {
          "agent_id": { "ref": "stanza4Agent" },
          "messages": [{ "role": "user", "content": "Theme: artificial intelligence. Write stanza 4 (final couplet)." }]
        }
      }
    },
    "readFinalPoemTool": {
      "type": "tool",
      "properties": {
        "name": "read-final-poem",
        "type": "builtin",
        "description": "Read the final poem from the shared document",
        "actions": ["get-document"],
        "preset_parameters": { "document_id": { "ref": "poemDoc" } }
      }
    },
    "orchestrator": {
      "type": "agent",
      "properties": {
        "name": "Sonnet Orchestrator",
        "ai_provider_id": { "ref": "provider" },
        "instructions": "Call tools in this exact order: call-stanza-1, call-stanza-2, call-stanza-3, call-stanza-4, then read-final-poem. Do not ask follow-up questions. Return ONLY the poem text.",
        "tool_bindings": [
          { "tool_id": { "ref": "callStanza1Tool" } },
          { "tool_id": { "ref": "callStanza2Tool" } },
          { "tool_id": { "ref": "callStanza3Tool" } },
          { "tool_id": { "ref": "callStanza4Tool" } },
          { "tool_id": { "ref": "readFinalPoemTool" } }
        ],
        "step_rules": [
          { "step": 1, "tool_choice": { "type": "tool", "tool_name": "call-stanza-1_create-agent-generation" } },
          { "step": 2, "tool_choice": { "type": "tool", "tool_name": "call-stanza-2_create-agent-generation" } },
          { "step": 3, "tool_choice": { "type": "tool", "tool_name": "call-stanza-3_create-agent-generation" } },
          { "step": 4, "tool_choice": { "type": "tool", "tool_name": "call-stanza-4_create-agent-generation" } },
          { "step": 5, "tool_choice": { "type": "tool", "tool_name": "read-final-poem_get-document" } }
        ],
        "max_steps": 6
      }
    }
  },
  "outputs": {
    "orchestrator_id": { "ref": "orchestrator" },
    "poem_doc_id": { "ref": "poemDoc" }
  }
}
EOF
TEMPLATE=$(cat formation.json)
```

</TabItem>
</Tabs>

---

## Step 4 — Validate the template

Validation rules: [Formations](/docs/modules/formations#key-concepts).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine validate-formation --template "$TEMPLATE"
```

Expected output:

```json
{ "valid": true }
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: validation } = await authClient.formations.validateFormation({
  body: { template },
});
console.log('Valid:', validation.valid);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/formations/validate" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"template\": $TEMPLATE}" | jq '.'
```

</TabItem>
</Tabs>

---

## Step 5 — Preview the deployment plan

The plan lists every resource the deploy will create ([Formations](/docs/modules/formations#key-concepts)).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine plan-formation --project_id "$PROJECT_ID" --template "$TEMPLATE" | jq '.'
```

Expected output — 14 resources all marked as `create`:

```json
[
  { "action": "create", "logical_id": "provider", "type": "ai_provider" },
  { "action": "create", "logical_id": "poemDoc", "type": "document" },
  { "action": "create", "logical_id": "poemReadTool", "type": "tool" },
  { "action": "create", "logical_id": "poemWriteTool", "type": "tool" },
  { "action": "create", "logical_id": "stanza1Agent", "type": "agent" },
  { "action": "create", "logical_id": "stanza2Agent", "type": "agent" },
  { "action": "create", "logical_id": "stanza3Agent", "type": "agent" },
  { "action": "create", "logical_id": "stanza4Agent", "type": "agent" },
  { "action": "create", "logical_id": "callStanza1Tool", "type": "tool" },
  { "action": "create", "logical_id": "callStanza2Tool", "type": "tool" },
  { "action": "create", "logical_id": "callStanza3Tool", "type": "tool" },
  { "action": "create", "logical_id": "callStanza4Tool", "type": "tool" },
  {
    "action": "create",
    "logical_id": "readFinalPoemTool",
    "type": "tool"
  },
  { "action": "create", "logical_id": "orchestrator", "type": "agent" }
]
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: plan } = await authClient.formations.planFormation({
  body: { project_id: PROJECT_ID, template },
});
for (const change of plan) {
  console.log(
    `${change.action.padEnd(8)} ${change.logical_id} (${change.type})`
  );
}
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/formations/plan" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"project_id\": \"$PROJECT_ID\", \"template\": $TEMPLATE}" | jq '.'
```

</TabItem>
</Tabs>

---

## Step 6 — Deploy the formation

All 14 resources are provisioned in dependency order; `outputs` surfaces the orchestrator and poem document IDs ([Formations](/docs/modules/formations#key-concepts)).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
FORMATION=$(naturali-engine create-formation \
  --project_id "$PROJECT_ID" \
  --name "sonnet-workshop" \
  --template "$TEMPLATE")

FORMATION_ID=$(printf '%s' "$FORMATION" | jq -r '.id')
ORCHESTRATOR_ID=$(printf '%s' "$FORMATION" | jq -r '.outputs.orchestrator_id')
POEM_DOC_ID=$(printf '%s' "$FORMATION" | jq -r '.outputs.poem_doc_id')

echo "FORMATION_ID:    $FORMATION_ID"
echo "ORCHESTRATOR_ID: $ORCHESTRATOR_ID"
echo "POEM_DOC_ID:     $POEM_DOC_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: formation } = await authClient.formations.createFormation({
  body: {
    project_id: PROJECT_ID,
    name: 'sonnet-workshop',
    template,
  },
});
const FORMATION_ID = formation.id;
const ORCHESTRATOR_ID = formation.outputs?.orchestrator_id as string;
const POEM_DOC_ID = formation.outputs?.poem_doc_id as string;

console.log('Formation:', FORMATION_ID);
console.log('Orchestrator:', ORCHESTRATOR_ID);
console.log('Poem doc:', POEM_DOC_ID);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
FORMATION=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/formations" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"project_id\": \"$PROJECT_ID\", \"name\": \"sonnet-workshop\", \"template\": $TEMPLATE}")

FORMATION_ID=$(printf '%s' "$FORMATION" | jq -r '.id')
ORCHESTRATOR_ID=$(printf '%s' "$FORMATION" | jq -r '.outputs.orchestrator_id')
POEM_DOC_ID=$(printf '%s' "$FORMATION" | jq -r '.outputs.poem_doc_id')

echo "FORMATION_ID:    $FORMATION_ID"
echo "ORCHESTRATOR_ID: $ORCHESTRATOR_ID"
echo "POEM_DOC_ID:     $POEM_DOC_ID"
```

</TabItem>
</Tabs>

The formation's `resources` map, keyed by logical ID, holds each physical resource ID:

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine get-formation --formation_id "$FORMATION_ID" | jq '{id, name, status, outputs}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: f } = await authClient.formations.getFormation({
  path: { formation_id: FORMATION_ID },
});
console.log(
  JSON.stringify(
    { id: f.id, name: f.name, status: f.status, outputs: f.outputs },
    null,
    2
  )
);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s "$NATURALI_ENGINE_URL/api/v1/formations/$FORMATION_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '{id, name, status, outputs}'
```

</TabItem>
</Tabs>

---

## Step 7 — Run the orchestrator

The orchestrator calls each stanza agent in order via its fixed tools ([Agents — Generation](/docs/modules/agents#generation)).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
RESULT=$(naturali-engine create-agent-generation --wait true \
  --agent-id "$ORCHESTRATOR_ID" \
  --messages '[{"role":"user","content":"Write a sonnet about the theme: artificial intelligence"}]')

printf '%s\n' "$RESULT" | jq '{status, trace_id}'
TRACE_ID=$(printf '%s\n' "$RESULT" | jq -r '.trace_id')
```

Expected output:

```json
{
  "status": "completed",
  "trace_id": "trace_xxxxxxxxxxxx"
}
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: generation } = await authClient.agents.createAgentGeneration({
  path: { agent_id: ORCHESTRATOR_ID },
  query: { wait: true },
  body: {
    messages: [
      {
        role: 'user',
        content: 'Write a sonnet about the theme: artificial intelligence',
      },
    ],
  },
});
const TRACE_ID = generation.trace_id;
console.log('Status:', generation.status);
console.log('Trace:', TRACE_ID);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
RESULT=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/agents/$ORCHESTRATOR_ID/generate?wait=true" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"Write a sonnet about the theme: artificial intelligence"}]}')

printf '%s\n' "$RESULT" | jq '{status, trace_id}'
TRACE_ID=$(printf '%s\n' "$RESULT" | jq -r '.trace_id')
```

</TabItem>
</Tabs>

---

## Step 8 — Read the poem document

The stanza agents accumulated the sonnet in the shared [document](/docs/modules/documents#examples).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine get-document --document-id "$POEM_DOC_ID" | jq -r '.content'
```

Expected output — a complete Shakespearean sonnet:

```
Silicon Dreams

In circuits bright where human thought takes form,
A mind emerges from the data's flow,
It learns through storms and weathers every storm,
And seeds of knowledge in its memory grow.

With second quatrain lines that build and rise,
Each layer deep connects what came before,
It reads the world through countless digital eyes,
And writes new knowledge, always seeking more.

Now in the third quatrain, patterns found
In vast arrays of numbers, text and light,
The third quatrain concludes with solid ground,
Where artificial minds approach their height.

And in this final couplet two lines close,
Where silicon and thought in union flows.
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: doc } = await authClient.documents.getDocument({
  path: { document_id: POEM_DOC_ID },
});
console.log(doc.content);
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

## Step 9 — Inspect the trace tree

`/tree` returns the execution tree rooted at the orchestrator trace; each node is a [trace](/docs/modules/traces#examples) whose `children` are the traces spawned by sub-agent tool calls.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine get-trace-tree --trace-id "$TRACE_ID" | jq '{id, step_count, children_count: (.children | length)}'
```

Expected output — the orchestrator at the root with 4 stanza workers as children:

```json
{
  "id": "trace_xxxxxxxxxxxx",
  "step_count": 5,
  "children_count": 4
}
```

Every agent that ran, as a flat list:

```bash
naturali-engine list-traces --project-id "$PROJECT_ID" | jq '.data[] | {id, agent_id, step_count, parent_trace_id}'
```

The orchestrator trace has `parent_trace_id: null`; each stanza worker trace references the orchestrator's trace ID as its parent.

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: tree } = await authClient.traces.getTraceTree({
  path: { trace_id: TRACE_ID },
});
console.log('Orchestrator steps:', tree.step_count);
console.log('Nested agent traces:', tree.children?.length ?? 0);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s "$NATURALI_ENGINE_URL/api/v1/traces/$TRACE_ID/tree" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '{id, step_count, children_count: (.children | length)}'
```

</TabItem>
</Tabs>

---

## Step 10 — Update the formation

A modified template is diffed against current state and only the required changes apply; here, the orchestrator's instructions ([Formations](/docs/modules/formations#key-concepts)).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
UPDATED_TEMPLATE=$(printf '%s' "$TEMPLATE" | jq \
  '.resources.orchestrator.properties.instructions = "Call tools in this exact order: call-stanza-1, call-stanza-2, call-stanza-3, call-stanza-4, then read-final-poem. Do not ask follow-up questions. Return ONLY the poem text. Focus on vivid imagery."')

naturali-engine update-formation \
  --formation_id "$FORMATION_ID" \
  --template "$UPDATED_TEMPLATE" | jq '{id, status}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const updatedTemplate = JSON.parse(JSON.stringify(template));
updatedTemplate.resources.orchestrator.properties.instructions =
  'Call tools in this exact order: call-stanza-1, call-stanza-2, call-stanza-3, call-stanza-4, then read-final-poem. Do not ask follow-up questions. Return ONLY the poem text. Focus on vivid imagery.';

const { data: updated } = await authClient.formations.updateFormation({
  path: { formation_id: FORMATION_ID },
  body: { template: updatedTemplate },
});
console.log('Status:', updated.status);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
UPDATED_TEMPLATE=$(printf '%s' "$TEMPLATE" | jq \
  '.resources.orchestrator.properties.instructions = "Call tools in this exact order: call-stanza-1, call-stanza-2, call-stanza-3, call-stanza-4, then read-final-poem. Do not ask follow-up questions. Return ONLY the poem text. Focus on vivid imagery."')

curl -s -X PUT "$NATURALI_ENGINE_URL/api/v1/formations/$FORMATION_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"template\": $UPDATED_TEMPLATE}" | jq '{id, status}'
```

</TabItem>
</Tabs>

---

## Step 11 — View operation events

Each deployment and update appends events recording which resources were created, updated, or deleted, in order ([Formations](/docs/modules/formations#key-concepts)).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-formation-events --formation_id "$FORMATION_ID" | jq '.data[] | {operation_type, status}'
```

Expected output — one entry per deployment operation:

```json
{ "operation_type": "create", "status": "completed" }
{ "operation_type": "update", "status": "completed" }
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: events } = await authClient.formations.listFormationEvents({
  path: { formation_id: FORMATION_ID },
});
for (const op of events ?? []) {
  console.log(`${op.operation_type} — ${op.status}`);
}
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s "$NATURALI_ENGINE_URL/api/v1/formations/$FORMATION_ID/events" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '.[] | {operation_type, status}'
```

</TabItem>
</Tabs>

---

## Step 12 — Delete the formation

Deletion removes managed resources in reverse dependency order but never deletes resources the platform guards. The four agents now have generation history, so the delete fails with `409 FORMATION_DELETE_FAILED`, names every blocker in `error.meta.failures`, and leaves the formation in `delete_failed` ([Formations — Resource Lifecycle](/docs/modules/formations#resource-lifecycle)).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
# → expect-fail
naturali-engine delete-formation --formation_id "$FORMATION_ID"

# The stack is left in delete_failed, with everything up to the agents removed.
naturali-engine get-formation --formation_id "$FORMATION_ID" | jq '{id, status}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
try {
  await authClient.formations.deleteFormation({
    path: { formation_id: FORMATION_ID },
  });
} catch (error) {
  // 409 FORMATION_DELETE_FAILED — every blocker is named in meta.failures.
  console.log('blocked by:', error);
}

const { data: remaining } = await authClient.formations.getFormation({
  path: { formation_id: FORMATION_ID },
});
console.log('Formation status:', remaining?.status); // 'delete_failed'
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X DELETE "$NATURALI_ENGINE_URL/api/v1/formations/$FORMATION_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '.error.meta.failures'

curl -s "$NATURALI_ENGINE_URL/api/v1/formations/$FORMATION_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '{id, status}'
```

</TabItem>
</Tabs>

Resolve the blockers and delete again: for an agent, discard its history explicitly with
`naturali-engine delete-agent --agent-id "$AGENT_ID" --force true`. Declare `deletion_policy: retain`
if the stack should leave the agent standing.

---

## Next Steps

- [Formations](/docs/modules/formations#key-concepts) — dependency resolution, updates, and teardown details
- [Multi-Agent Sonnet with Nested Agent Calls](/docs/tutorials/multi-agent-orchestration) — the same pipeline built step by step
